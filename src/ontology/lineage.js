// Lineage and provenance for the Conjure ontology.
//
// A directed acyclic graph of where data comes from and who depends on it:
//   source -> transformation -> object type / field -> metric -> consumer (route, agent, report)
// Nodes are typed (kind) and carry audit timestamps; edges carry an optional note and timestamps.
// Field-level (column-level) lineage uses `field:<Type>.<property>` nodes, so "which metrics and
// agents break if Generation.status changes?" is one impactOf() call.
//
// syncFromOntology() derives the governed part of the graph (object types, their fields, link
// types, metrics and the fields each metric reads) straight from the registry, so it cannot drift
// from the definitions. Hand-added sources, transformations and consumers sit around it.
import fs from "node:fs/promises";
import { writeAtomic } from "../atomic-write.js";
import { OntologyError } from "./registry.js";

export const LINEAGE_FORMAT = "conjure-lineage/1";
export const NODE_KINDS = Object.freeze(["source", "transformation", "object", "field", "link", "metric", "consumer"]);

const ID = /^(source|transformation|object|field|link|metric|consumer):[A-Za-z0-9_.\-/]{1,200}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
const fail = (code, message) => { throw new OntologyError(code, message); };
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const edgeKey = (from, to) => `${from}\u0000${to}`;

export const nodeId = {
  object: (type) => `object:${type}`,
  field: (type, prop) => `field:${type}.${prop}`,
  link: (name) => `link:${name}`,
  metric: (name) => `metric:${name}`,
};

function checkId(id) {
  if (typeof id !== "string" || !ID.test(id)) fail("invalid_node", `lineage node id ${JSON.stringify(id)} must look like "<kind>:<name>" with kind one of ${NODE_KINDS.join(", ")}`);
  const name = id.slice(id.indexOf(":") + 1);
  if (name.split(/[./]/).some((part) => RESERVED.has(part))) fail("invalid_node", `lineage node id ${JSON.stringify(id)} uses a reserved name`);
  return id;
}

function whereKeys(where) {
  return isPlain(where) ? Object.keys(where) : [];
}

export class Lineage {
  constructor({ now = () => new Date() } = {}) {
    this.now = now;
    this.nodes = new Map(); // id -> { id, kind, name, description, owner, tags, governed, createdAt, updatedAt, lastRunAt }
    this.edges = new Map(); // edgeKey -> { from, to, note, governed, createdAt, updatedAt }
    this.out = new Map(); // id -> Set(to)
    this.in = new Map(); // id -> Set(from)
  }

  #stamp() {
    return this.now().toISOString();
  }

  /** Add or refresh a node. The kind comes from the id prefix; re-adding keeps createdAt. */
  addNode(def) {
    if (typeof def === "string") def = { id: def };
    if (!isPlain(def)) fail("invalid_node", "lineage node must be an id or an object");
    const id = checkId(def.id);
    const kind = id.slice(0, id.indexOf(":"));
    if (def.kind !== undefined && def.kind !== kind) fail("invalid_node", `${id}: kind ${JSON.stringify(def.kind)} does not match the id`);
    if (def.tags !== undefined && (!Array.isArray(def.tags) || def.tags.some((t) => typeof t !== "string" || !t || t.length > 64))) {
      fail("invalid_node", `${id}: tags must be a list of short strings`);
    }
    const at = this.#stamp();
    const prev = this.nodes.get(id);
    const rec = {
      id,
      kind,
      name: def.name === undefined ? (prev?.name ?? id.slice(kind.length + 1)) : String(def.name),
      description: def.description === undefined ? (prev?.description ?? "") : String(def.description),
      owner: def.owner === undefined ? (prev?.owner ?? "") : String(def.owner),
      tags: def.tags === undefined ? (prev?.tags ?? []) : [...new Set(def.tags)].sort(),
      governed: def.governed === undefined ? (prev?.governed ?? false) : def.governed === true,
      createdAt: prev?.createdAt ?? at,
      updatedAt: at,
      lastRunAt: prev?.lastRunAt ?? null,
    };
    this.nodes.set(id, rec);
    if (!this.out.has(id)) this.out.set(id, new Set());
    if (!this.in.has(id)) this.in.set(id, new Set());
    return clone(rec);
  }

  getNode(id) {
    return clone(this.nodes.get(id));
  }

  listNodes({ kind } = {}) {
    return [...this.nodes.values()].filter((n) => kind === undefined || n.kind === kind).map(clone);
  }

  #node(id) {
    const n = typeof id === "string" ? this.nodes.get(id) : undefined;
    if (!n) fail("not_found", `lineage node ${JSON.stringify(id)} does not exist`);
    return n;
  }

  /** Remove a node and every edge touching it. */
  removeNode(id) {
    if (!this.nodes.has(id)) return false;
    for (const to of [...this.out.get(id)]) this.removeEdge(id, to);
    for (const from of [...this.in.get(id)]) this.removeEdge(from, id);
    this.nodes.delete(id);
    this.out.delete(id);
    this.in.delete(id);
    return true;
  }

  /** `from` feeds `to`. Refuses self-loops and anything that would create a cycle. */
  addEdge(from, to, { note, governed = false } = {}) {
    this.#node(from);
    this.#node(to);
    if (from === to) fail("cycle", `${from} cannot feed itself`);
    const k = edgeKey(from, to);
    const at = this.#stamp();
    const prev = this.edges.get(k);
    if (!prev && this.#reaches(to, from)) fail("cycle", `${from} -> ${to} would make a cycle (${to} already feeds ${from})`);
    const rec = {
      from,
      to,
      note: note === undefined ? (prev?.note ?? "") : String(note),
      governed: prev ? prev.governed || governed === true : governed === true,
      createdAt: prev?.createdAt ?? at,
      updatedAt: at,
    };
    this.edges.set(k, rec);
    this.out.get(from).add(to);
    this.in.get(to).add(from);
    return clone(rec);
  }

  removeEdge(from, to) {
    const removed = this.edges.delete(edgeKey(from, to));
    if (removed) {
      this.out.get(from)?.delete(to);
      this.in.get(to)?.delete(from);
    }
    return removed;
  }

  listEdges() {
    return [...this.edges.values()].map(clone);
  }

  #reaches(start, goal) {
    const seen = new Set([start]);
    const stack = [start];
    while (stack.length) {
      const id = stack.pop();
      if (id === goal) return true;
      for (const next of this.out.get(id) ?? []) if (!seen.has(next)) { seen.add(next); stack.push(next); }
    }
    return false;
  }

  /** Record that a transformation (or source refresh) ran; an audit timestamp on the node. */
  recordRun(id, at) {
    const n = this.#node(id);
    const when = at === undefined ? this.#stamp() : new Date(at);
    if (typeof when !== "string" && Number.isNaN(when.getTime())) fail("invalid_value", `${id}: bad run time`);
    n.lastRunAt = typeof when === "string" ? when : when.toISOString();
    n.updatedAt = this.#stamp();
    return clone(n);
  }

  /**
   * Breadth-first walk from `id`. direction "down" follows what depends on it; "up" follows what it
   * depends on. Each hit carries its shortest depth and one shortest path from the start.
   */
  walk(id, { direction = "down", maxDepth = Infinity, kinds } = {}) {
    this.#node(id);
    if (direction !== "down" && direction !== "up") fail("invalid_value", `direction must be "down" or "up"`);
    if (maxDepth !== Infinity && maxDepth !== undefined && !(Number.isSafeInteger(maxDepth) && maxDepth >= 0)) {
      fail("invalid_value", "maxDepth must be a non-negative integer");
    }
    const depthCap = maxDepth ?? Infinity;
    const keep = kinds === undefined ? null : new Set(Array.isArray(kinds) ? kinds : [kinds]);
    if (keep) for (const k of keep) if (!NODE_KINDS.includes(k)) fail("invalid_value", `unknown node kind ${JSON.stringify(k)}`);
    const adj = direction === "down" ? this.out : this.in;
    const paths = new Map([[id, [id]]]);
    const queue = [id];
    const hits = [];
    while (queue.length) {
      const cur = queue.shift();
      const path = paths.get(cur);
      if (path.length - 1 >= depthCap) continue;
      for (const next of [...(adj.get(cur) ?? [])].sort()) {
        if (paths.has(next)) continue;
        const p = [...path, next];
        paths.set(next, p);
        queue.push(next);
        const n = this.nodes.get(next);
        if (!keep || keep.has(n.kind)) hits.push({ id: next, kind: n.kind, name: n.name, depth: p.length - 1, path: p });
      }
    }
    return hits;
  }

  downstream(id, options = {}) {
    return this.walk(id, { ...options, direction: "down" });
  }

  upstream(id, options = {}) {
    return this.walk(id, { ...options, direction: "up" });
  }

  /**
   * Impact analysis: everything downstream of a node, split into direct dependents and the rest,
   * and grouped by kind so a caller can see at a glance which metrics and consumers are affected.
   */
  impactOf(id, { maxDepth } = {}) {
    const root = clone(this.#node(id));
    const all = this.downstream(id, { maxDepth });
    const byKind = Object.fromEntries(NODE_KINDS.map((k) => [k, []]));
    for (const h of all) byKind[h.kind].push(h.id);
    return {
      root,
      direct: all.filter((h) => h.depth === 1).map((h) => h.id),
      affected: all,
      byKind,
      consumers: byKind.consumer,
      metrics: byKind.metric,
      total: all.length,
    };
  }

  /** Shorthand for field/column-level impact: impactOfField("Generation", "status"). */
  impactOfField(type, prop, options) {
    return this.impactOf(nodeId.field(type, prop), options);
  }

  /**
   * Derive the governed graph from an ontology registry:
   *   object:T -> field:T.p for every property
   *   object:S -> link:L and object:T -> link:L for every link type
   *   object:T -> metric:M (the metric's population) and field:T.p -> metric:M for each field it reads
   * Governed nodes and edges that no longer match a definition are removed; hand-added ones stay.
   */
  syncFromOntology(ontology) {
    const wantNodes = new Map();
    const wantEdges = new Set();
    const node = (id, extra) => wantNodes.set(id, { id, governed: true, ...extra });
    const edge = (a, b) => wantEdges.add(edgeKey(a, b));
    for (const t of ontology.listObjectTypes()) {
      const o = nodeId.object(t.name);
      node(o, { description: t.description ?? "", tags: t.tags ?? [] });
      for (const [p, spec] of Object.entries(t.properties)) {
        const f = nodeId.field(t.name, p);
        node(f, { description: spec.description ?? "" });
        edge(o, f);
      }
    }
    for (const l of ontology.listLinkTypes()) {
      const id = nodeId.link(l.name);
      node(id, { description: l.description ?? "" });
      edge(nodeId.object(l.source), id);
      if (l.target !== l.source) edge(nodeId.object(l.target), id);
    }
    for (const m of ontology.listMetrics()) {
      const id = nodeId.metric(m.name);
      node(id, { description: m.description ?? "", tags: m.tags ?? [] });
      edge(nodeId.object(m.objectType), id);
      const reads = new Set([...(m.property ? [m.property] : []), ...whereKeys(m.where), ...whereKeys(m.numerator)]);
      for (const p of reads) edge(nodeId.field(m.objectType, p), id);
    }
    // Drop stale governed edges and nodes first, so removed definitions do not block new edges.
    for (const [k, e] of [...this.edges]) if (e.governed && !wantEdges.has(k)) this.removeEdge(e.from, e.to);
    for (const n of [...this.nodes.values()]) if (n.governed && !wantNodes.has(n.id)) this.removeNode(n.id);
    for (const def of wantNodes.values()) this.addNode(def);
    for (const k of wantEdges) {
      const [a, b] = k.split("\u0000");
      this.addEdge(a, b, { governed: true });
    }
    return { nodes: wantNodes.size, edges: wantEdges.size };
  }

  toJSON() {
    return { format: LINEAGE_FORMAT, nodes: [...this.nodes.values()].map(clone), edges: [...this.edges.values()].map(clone) };
  }

  /** Rebuild from toJSON() output; every id is rechecked and edges are re-added, so a cycle in a snapshot is refused. */
  static fromJSON(data, options) {
    if (!isPlain(data) || data.format !== LINEAGE_FORMAT) fail("invalid_snapshot", `not a ${LINEAGE_FORMAT} snapshot`);
    const g = new Lineage(options);
    for (const n of Array.isArray(data.nodes) ? data.nodes : []) {
      if (!isPlain(n)) fail("invalid_snapshot", "bad lineage node");
      if (g.nodes.has(n.id)) fail("duplicate", `lineage node ${n.id} appears twice`);
      const rec = g.addNode({ id: n.id, name: n.name, description: n.description, owner: n.owner, tags: n.tags, governed: n.governed });
      const live = g.nodes.get(rec.id);
      if (typeof n.createdAt === "string") live.createdAt = n.createdAt;
      if (typeof n.updatedAt === "string") live.updatedAt = n.updatedAt;
      if (typeof n.lastRunAt === "string") live.lastRunAt = n.lastRunAt;
    }
    for (const e of Array.isArray(data.edges) ? data.edges : []) {
      if (!isPlain(e)) fail("invalid_snapshot", "bad lineage edge");
      g.addEdge(e.from, e.to, { note: e.note, governed: e.governed === true });
      const live = g.edges.get(edgeKey(e.from, e.to));
      if (typeof e.createdAt === "string") live.createdAt = e.createdAt;
      if (typeof e.updatedAt === "string") live.updatedAt = e.updatedAt;
    }
    return g;
  }

  async save(file) {
    await writeAtomic(file, JSON.stringify(this.toJSON(), null, 2) + "\n", { mode: 0o600 });
  }

  static async load(file, options) {
    return Lineage.fromJSON(JSON.parse(await fs.readFile(file, "utf8")), options);
  }
}
