// Conjure ontology query engine: filtered search, link traversal (neighbours, multi-hop walks with
// depth limits, paths between two objects) and governed metric aggregation, including group-by over
// a linked object ("success rate per model tier").
//
// Reads come straight from the Ontology's stores (which persist via Ontology.save/load). A link
// adjacency index is built lazily and rebuilt only when ontology.revision has moved.
//
// When a principal is given, every answer goes through the PolicySet: rows the caller may not see
// are dropped (and a walk never passes through them), hidden columns are removed, and filtering,
// sorting or grouping on a hidden column is refused, so a filter cannot be used to probe a value the
// caller is not allowed to read.
import { OntologyError, matchWhere, computeAggregate } from "./registry.js";
import { checkPrincipal } from "./actions.js";

export const MAX_DEPTH = 6;
export const MAX_NODES = 10_000;
export const MAX_PATHS = 100;
export const MAX_LIMIT = 1_000;

const fail = (code, message) => { throw new OntologyError(code, message); };
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const DIRECTIONS = new Set(["out", "in", "both"]);
const nodeKey = (type, pk) => `${type}\u0000${pk}`;

function intOpt(value, { name, def, min, max }) {
  if (value === undefined) return def;
  if (!Number.isSafeInteger(value) || value < min || value > max) fail("invalid_query", `${name} must be an integer from ${min} to ${max}`);
  return value;
}

function nameList(value, name, known) {
  if (value === undefined) return null;
  const list = Array.isArray(value) ? value : [value];
  for (const v of list) if (typeof v !== "string" || !known(v)) fail("invalid_query", `${name}: unknown ${JSON.stringify(v)}`);
  return new Set(list);
}

/** Field names a filter refers to (top level only; operators sit underneath). */
const whereFields = (where) => (isPlain(where) ? Object.keys(where) : []);

function compareValues(a, b) {
  const an = a === undefined || a === null, bn = b === undefined || b === null;
  if (an || bn) return an === bn ? 0 : an ? 1 : -1; // nulls last
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

export class QueryEngine {
  #index = null;
  #indexRevision = -1;

  constructor({ ontology, policies = null } = {}) {
    if (!ontology || typeof ontology.listObjects !== "function") fail("invalid_query", "QueryEngine needs an ontology");
    this.ontology = ontology;
    this.policies = policies;
  }

  // ---- policy helpers ----

  #principal(p) {
    if (p === undefined) return null;
    checkPrincipal(p);
    if (!this.policies) fail("invalid_query", "a principal was given but the engine has no policies");
    return p;
  }

  #visible(principal, type, row) {
    return !principal || this.policies.canSeeRow(principal, type, row);
  }

  #present(principal, type, row) {
    return principal ? this.policies.redact(principal, type, row) : row;
  }

  #requireReadable(principal, type, fields, ctx) {
    if (!principal) return;
    for (const f of fields) {
      if (!this.policies.canReadColumn(principal, type, f)) fail("forbidden", `${ctx}: role ${principal.role} may not read ${type}.${f}`);
    }
  }

  #requireType(type) {
    if (!this.ontology.getObjectType(type)) fail("not_found", `object type ${JSON.stringify(type)} is not registered`);
    return this.ontology.getObjectType(type);
  }

  // ---- index ----

  /** type -> pk -> [{ link, direction, type, pk }]; rebuilt only after the ontology changes. */
  #adjacency() {
    if (this.#index && this.#indexRevision === this.ontology.revision) return this.#index;
    const idx = new Map();
    const add = (type, pk, entry) => {
      const k = nodeKey(type, pk);
      if (!idx.has(k)) idx.set(k, []);
      idx.get(k).push(entry);
    };
    for (const lt of this.ontology.listLinkTypes()) {
      for (const e of this.ontology.listLinks(lt.name)) {
        add(lt.source, e.source, { link: lt.name, direction: "out", type: lt.target, pk: e.target });
        add(lt.target, e.target, { link: lt.name, direction: "in", type: lt.source, pk: e.source });
      }
    }
    for (const list of idx.values()) list.sort((a, b) => compareValues(a.link, b.link) || compareValues(a.direction, b.direction) || compareValues(a.pk, b.pk));
    this.#index = idx;
    this.#indexRevision = this.ontology.revision;
    return idx;
  }

  /** Index statistics, mostly for tests and the status endpoint. */
  indexStats() {
    const idx = this.#adjacency();
    let edges = 0;
    for (const l of idx.values()) edges += l.length;
    return { revision: this.#indexRevision, nodes: idx.size, edges: edges / 2 };
  }

  #edges(type, pk, { links, direction }) {
    return (this.#adjacency().get(nodeKey(type, String(pk))) ?? []).filter(
      (e) => (!links || links.has(e.link)) && (direction === "both" || e.direction === direction),
    );
  }

  #linkOpts(opts) {
    const links = nameList(opts.links, "links", (n) => Boolean(this.ontology.getLinkType(n)));
    const direction = opts.direction === undefined ? "both" : opts.direction;
    if (!DIRECTIONS.has(direction)) fail("invalid_query", `direction must be out, in or both`);
    return { links, direction };
  }

  // ---- search ----

  /**
   * Filtered search over one object type.
   * opts: { where, text, sort, order: "asc"|"desc", limit, offset, principal }
   * `text` is a case-insensitive substring match over the string properties the caller may read.
   * Returns { type, total, offset, objects }.
   */
  search(type, opts = {}) {
    const t = this.#requireType(type);
    const principal = this.#principal(opts.principal);
    const limit = intOpt(opts.limit, { name: "limit", def: 100, min: 1, max: MAX_LIMIT });
    const offset = intOpt(opts.offset, { name: "offset", def: 0, min: 0, max: Number.MAX_SAFE_INTEGER });
    const order = opts.order === undefined ? "asc" : opts.order;
    if (order !== "asc" && order !== "desc") fail("invalid_query", "order must be asc or desc");
    if (opts.sort !== undefined && (typeof opts.sort !== "string" || !own(t.properties, opts.sort))) fail("invalid_query", `${type} has no property ${JSON.stringify(opts.sort)} to sort by`);
    if (opts.text !== undefined && (typeof opts.text !== "string" || opts.text.length > 256)) fail("invalid_query", "text must be a string of at most 256 characters");
    this.#requireReadable(principal, type, [...whereFields(opts.where), ...(opts.sort ? [opts.sort] : [])], `search ${type}`);

    let rows = this.ontology.listObjects(type, { where: opts.where }).filter((r) => this.#visible(principal, type, r));
    if (opts.text) {
      const needle = opts.text.toLowerCase();
      const fields = Object.keys(t.properties).filter(
        (f) => (t.properties[f].type === "string" || t.properties[f].type === "enum") && (!principal || this.policies.canReadColumn(principal, type, f)),
      );
      rows = rows.filter((r) => fields.some((f) => typeof r[f] === "string" && r[f].toLowerCase().includes(needle)));
    }
    const pk = t.primaryKey;
    const sortBy = opts.sort ?? pk;
    rows.sort((a, b) => {
      const c = compareValues(a[sortBy], b[sortBy]);
      const d = c === 0 ? compareValues(String(a[pk]), String(b[pk])) : c;
      return order === "desc" && c !== 0 ? -d : d;
    });
    return { type, total: rows.length, offset, objects: rows.slice(offset, offset + limit).map((r) => this.#present(principal, type, r)) };
  }

  // ---- traversal ----

  /**
   * Objects one hop away. opts: { links, direction: "out"|"in"|"both", principal }.
   * Returns [{ link, direction, type, object }], skipping rows the caller cannot see.
   */
  neighbours(type, pk, opts = {}) {
    this.#requireType(type);
    const principal = this.#principal(opts.principal);
    const lo = this.#linkOpts(opts);
    const start = this.ontology.getObject(type, pk);
    if (!start || !this.#visible(principal, type, start)) fail("not_found", `${type} ${JSON.stringify(String(pk))} does not exist`);
    const out = [];
    for (const e of this.#edges(type, pk, lo)) {
      const obj = this.ontology.getObject(e.type, e.pk);
      if (!obj || !this.#visible(principal, e.type, obj)) continue;
      out.push({ link: e.link, direction: e.direction, type: e.type, object: this.#present(principal, e.type, obj) });
    }
    return out;
  }

  /**
   * Breadth-first walk from one object. Every object reachable within maxDepth hops is returned once,
   * at its shortest depth, with the hop that first reached it.
   * opts: { maxDepth (1..6, default 2), links, direction, types (only return these), limit, principal }
   * Returns { start, nodes: [{ type, pk, depth, via: { link, direction, fromType, fromPk }, object }], truncated }.
   */
  traverse(type, pk, opts = {}) {
    this.#requireType(type);
    const principal = this.#principal(opts.principal);
    const lo = this.#linkOpts(opts);
    const maxDepth = intOpt(opts.maxDepth, { name: "maxDepth", def: 2, min: 1, max: MAX_DEPTH });
    const limit = intOpt(opts.limit, { name: "limit", def: MAX_LIMIT, min: 1, max: MAX_NODES });
    const types = nameList(opts.types, "types", (n) => Boolean(this.ontology.getObjectType(n)));
    const start = this.ontology.getObject(type, pk);
    if (!start || !this.#visible(principal, type, start)) fail("not_found", `${type} ${JSON.stringify(String(pk))} does not exist`);

    const seen = new Set([nodeKey(type, String(pk))]);
    const nodes = [];
    let frontier = [{ type, pk: String(pk) }];
    let truncated = false;
    let visited = 0;
    for (let depth = 1; depth <= maxDepth && frontier.length && !truncated; depth++) {
      const next = [];
      for (const from of frontier) {
        for (const e of this.#edges(from.type, from.pk, lo)) {
          const k = nodeKey(e.type, e.pk);
          if (seen.has(k)) continue;
          const obj = this.ontology.getObject(e.type, e.pk);
          // A hidden object is neither returned nor walked through.
          if (!obj || !this.#visible(principal, e.type, obj)) continue;
          seen.add(k);
          if (++visited > MAX_NODES) { truncated = true; break; }
          next.push({ type: e.type, pk: e.pk });
          if (types && !types.has(e.type)) continue;
          if (nodes.length >= limit) { truncated = true; break; }
          nodes.push({
            type: e.type,
            pk: e.pk,
            depth,
            via: { link: e.link, direction: e.direction, fromType: from.type, fromPk: from.pk },
            object: this.#present(principal, e.type, obj),
          });
        }
        if (truncated) break;
      }
      frontier = next;
    }
    return { start: { type, pk: String(pk) }, maxDepth, nodes, truncated };
  }

  /**
   * Simple paths (no object visited twice) between two objects, shortest first.
   * opts: { maxDepth (1..6, default 4), maxPaths (1..100, default 10), links, direction, principal }
   * Returns [{ length, steps: [{ link, direction, from: {type, pk}, to: {type, pk} }] }].
   */
  paths(from, to, opts = {}) {
    for (const [n, ref] of [["from", from], ["to", to]]) {
      if (!isPlain(ref) || typeof ref.type !== "string" || ref.pk === undefined) fail("invalid_query", `${n} must be { type, pk }`);
      this.#requireType(ref.type);
    }
    const principal = this.#principal(opts.principal);
    const lo = this.#linkOpts(opts);
    const maxDepth = intOpt(opts.maxDepth, { name: "maxDepth", def: 4, min: 1, max: MAX_DEPTH });
    const maxPaths = intOpt(opts.maxPaths, { name: "maxPaths", def: 10, min: 1, max: MAX_PATHS });
    const ok = (t, pk) => {
      const o = this.ontology.getObject(t, pk);
      return Boolean(o) && this.#visible(principal, t, o);
    };
    if (!ok(from.type, from.pk)) fail("not_found", `${from.type} ${JSON.stringify(String(from.pk))} does not exist`);
    if (!ok(to.type, to.pk)) fail("not_found", `${to.type} ${JSON.stringify(String(to.pk))} does not exist`);

    const goal = nodeKey(to.type, String(to.pk));
    const found = [];
    let budget = MAX_NODES;
    // Iterative deepening so results come out shortest first and stop early at maxPaths.
    for (let d = 1; d <= maxDepth && found.length < maxPaths && budget > 0; d++) {
      const onPath = new Set([nodeKey(from.type, String(from.pk))]);
      const steps = [];
      const dfs = (type, pk) => {
        if (found.length >= maxPaths || budget <= 0) return;
        for (const e of this.#edges(type, pk, lo)) {
          if (--budget <= 0) return;
          const k = nodeKey(e.type, e.pk);
          if (onPath.has(k) || !ok(e.type, e.pk)) continue;
          steps.push({ link: e.link, direction: e.direction, from: { type, pk }, to: { type: e.type, pk: e.pk } });
          if (steps.length === d) {
            if (k === goal) found.push({ length: d, steps: structuredClone(steps) });
          } else if (k !== goal) {
            onPath.add(k);
            dfs(e.type, e.pk);
            onPath.delete(k);
          }
          steps.pop();
          if (found.length >= maxPaths) return;
        }
      };
      dfs(from.type, String(from.pk));
    }
    return found;
  }

  // ---- aggregation ----

  /**
   * Evaluate a governed metric over the rows the caller may see.
   * opts: { where, groupBy: prop | [props], groupByLink: { link, property? }, principal }
   * groupByLink groups each row by the object it is linked to (its primary key, or `property` of it),
   * e.g. { link: "usesModel", property: "tier" }. Rows with no linked object fall in a null group.
   */
  aggregate(metricName, opts = {}) {
    const m = this.ontology.getMetric(metricName);
    if (!m) fail("not_found", `metric ${JSON.stringify(metricName)} is not defined`);
    const principal = this.#principal(opts.principal);
    const type = this.ontology.getObjectType(m.objectType);
    const by = opts.groupBy === undefined ? [] : Array.isArray(opts.groupBy) ? opts.groupBy : [opts.groupBy];
    for (const g of by) if (typeof g !== "string" || !own(type.properties, g)) fail("invalid_query", `metric ${metricName}: cannot group by ${JSON.stringify(g)}`);

    let viaLink = null;
    if (opts.groupByLink !== undefined) {
      const gl = opts.groupByLink;
      if (!isPlain(gl) || typeof gl.link !== "string") fail("invalid_query", "groupByLink must be { link, property? }");
      const lt = this.ontology.getLinkType(gl.link);
      if (!lt || (lt.source !== m.objectType && lt.target !== m.objectType)) fail("invalid_query", `link ${JSON.stringify(gl.link)} does not touch ${m.objectType}`);
      const otherType = lt.source === m.objectType ? lt.target : lt.source;
      const other = this.ontology.getObjectType(otherType);
      const property = gl.property === undefined ? other.primaryKey : gl.property;
      if (typeof property !== "string" || !own(other.properties, property)) fail("invalid_query", `${otherType} has no property ${JSON.stringify(property)}`);
      this.#requireReadable(principal, otherType, [property], `metric ${metricName}`);
      viaLink = { link: lt.name, direction: lt.source === m.objectType ? "out" : "in", otherType, property };
    }

    const referenced = [...(m.property ? [m.property] : []), ...whereFields(m.where), ...whereFields(m.numerator), ...whereFields(opts.where), ...by];
    this.#requireReadable(principal, m.objectType, referenced, `metric ${metricName}`);

    const rows = this.ontology
      .listObjects(m.objectType, { where: opts.where })
      .filter((r) => matchWhere(r, m.where) && this.#visible(principal, m.objectType, r));

    const base = { metric: m.name, unit: m.unit, objectType: m.objectType, aggregate: m.aggregate };
    if (!by.length && !viaLink) return { ...base, ...computeAggregate(m, rows) };

    const pk = type.primaryKey;
    const groups = new Map();
    const put = (key, row) => {
      const k = JSON.stringify(key);
      if (!groups.has(k)) groups.set(k, { key, rows: [] });
      groups.get(k).rows.push(row);
    };
    for (const r of rows) {
      const key = Object.fromEntries(by.map((g) => [g, own(r, g) ? r[g] : null]));
      if (!viaLink) { put(key, r); continue; }
      const values = new Set();
      for (const e of this.#edges(m.objectType, r[pk], { links: new Set([viaLink.link]), direction: viaLink.direction })) {
        const o = this.ontology.getObject(e.type, e.pk);
        // A linked object the caller cannot see does not lend its value to the grouping.
        if (o && this.#visible(principal, e.type, o)) values.add(own(o, viaLink.property) ? o[viaLink.property] : null);
      }
      if (!values.size) values.add(null);
      for (const v of values) put({ ...key, [`${viaLink.link}.${viaLink.property}`]: v }, r);
    }
    const out = [...groups.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, g]) => ({ key: g.key, ...computeAggregate(m, g.rows) }));
    return { ...base, groupBy: by, ...(viaLink ? { groupByLink: { link: viaLink.link, property: viaLink.property } } : {}), groups: out };
  }

  // ---- agent surface ----

  /** MCP-style read tool descriptors for this engine. */
  toolDescriptors() {
    const types = this.ontology.listObjectTypes().map((t) => t.name);
    const links = this.ontology.listLinkTypes().map((l) => l.name);
    const metrics = this.ontology.listMetrics().map((m) => m.name);
    const ref = { type: "object", required: ["type", "pk"], properties: { type: { type: "string", enum: types }, pk: { type: "string" } }, additionalProperties: false };
    const linkList = { type: "array", items: { type: "string", enum: links } };
    const direction = { type: "string", enum: ["out", "in", "both"] };
    return [
      {
        name: "ontology.search",
        description: "Search objects of one type with a property filter, optional text match, sort and paging.",
        inputSchema: { type: "object", required: ["type"], additionalProperties: false, properties: {
          type: { type: "string", enum: types }, where: { type: "object" }, text: { type: "string", maxLength: 256 },
          sort: { type: "string" }, order: { type: "string", enum: ["asc", "desc"] },
          limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT }, offset: { type: "integer", minimum: 0 },
        } },
      },
      {
        name: "ontology.neighbours",
        description: "Objects directly linked to one object.",
        inputSchema: { type: "object", required: ["type", "pk"], additionalProperties: false, properties: { type: { type: "string", enum: types }, pk: { type: "string" }, links: linkList, direction } },
      },
      {
        name: "ontology.traverse",
        description: `Every object reachable from one object within maxDepth hops (at most ${MAX_DEPTH}).`,
        inputSchema: { type: "object", required: ["type", "pk"], additionalProperties: false, properties: {
          type: { type: "string", enum: types }, pk: { type: "string" }, links: linkList, direction,
          types: { type: "array", items: { type: "string", enum: types } },
          maxDepth: { type: "integer", minimum: 1, maximum: MAX_DEPTH }, limit: { type: "integer", minimum: 1, maximum: MAX_NODES },
        } },
      },
      {
        name: "ontology.paths",
        description: "Shortest simple paths between two objects over links.",
        inputSchema: { type: "object", required: ["from", "to"], additionalProperties: false, properties: {
          from: ref, to: ref, links: linkList, direction,
          maxDepth: { type: "integer", minimum: 1, maximum: MAX_DEPTH }, maxPaths: { type: "integer", minimum: 1, maximum: MAX_PATHS },
        } },
      },
      {
        name: "ontology.metric",
        description: "Compute a governed metric (one canonical formula each), optionally filtered and grouped by properties or by a linked object.",
        inputSchema: { type: "object", required: ["metric"], additionalProperties: false, properties: {
          metric: { type: "string", enum: metrics }, where: { type: "object" },
          groupBy: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
          groupByLink: { type: "object", required: ["link"], properties: { link: { type: "string", enum: links }, property: { type: "string" } }, additionalProperties: false },
        } },
      },
    ];
  }

  /** Run one of toolDescriptors() by name for a principal. */
  callTool(name, input = {}, principal) {
    if (!isPlain(input)) fail("invalid_query", "tool input must be an object");
    // The caller is whoever the transport authenticated, never something named in the input.
    if (own(input, "principal")) fail("invalid_query", "principal cannot be passed in tool input");
    const p = principal === undefined ? {} : { principal };
    switch (name) {
      case "ontology.search": {
        const { type, ...rest } = input;
        return this.search(type, { ...rest, ...p });
      }
      case "ontology.neighbours": {
        const { type, pk, ...rest } = input;
        return this.neighbours(type, pk, { ...rest, ...p });
      }
      case "ontology.traverse": {
        const { type, pk, ...rest } = input;
        return this.traverse(type, pk, { ...rest, ...p });
      }
      case "ontology.paths": {
        const { from, to, ...rest } = input;
        return this.paths(from, to, { ...rest, ...p });
      }
      case "ontology.metric": {
        const { metric, ...rest } = input;
        return this.aggregate(metric, { ...rest, ...p });
      }
      default:
        return fail("not_found", `unknown tool ${JSON.stringify(name)}`);
    }
  }
}
