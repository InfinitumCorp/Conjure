// Conjure ontology: one place that says what the business objects are, how they connect,
// and how each governed metric is computed (Databricks Unity Ontology / Palantir style).
//
// - Object types: primary key, typed properties, version history, tags, deprecation.
// - Link types: directional source -> target with a cardinality, enforced on every write.
// - Metrics: one declarative, named computation each (count/sum/avg/min/max/percentile/ratio),
//   so an agent asks for "generation_success_rate" instead of inventing its own formula.
// - Objects and links are stored here and validated on write; the whole thing round-trips
//   through JSON (toJSON/fromJSON, save/load with an atomic write).
import fs from "node:fs/promises";
import { writeAtomic } from "../atomic-write.js";

export const PROPERTY_TYPES = Object.freeze(["string", "integer", "number", "boolean", "date", "enum", "json"]);
export const CARDINALITIES = Object.freeze(["one-to-one", "one-to-many", "many-to-one", "many-to-many"]);
export const AGGREGATES = Object.freeze(["count", "sum", "avg", "min", "max", "percentile", "ratio"]);
export const FORMAT = "conjure-ontology/1";

const TYPE_NAME = /^[A-Z][A-Za-z0-9]{0,63}$/;
const FIELD_NAME = /^[a-z][A-Za-z0-9_]{0,63}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype", "hasOwnProperty", "toString", "valueOf"]);
const OPS = new Set(["eq", "ne", "gt", "gte", "lt", "lte", "in", "nin", "contains", "exists"]);
const MAX_KEY = 256;

export class OntologyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "OntologyError";
    this.code = code;
  }
}
const fail = (code, message) => { throw new OntologyError(code, message); };

const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const clone = (v) => (v === undefined ? undefined : structuredClone(v));

function checkName(kind, name, pattern) {
  if (typeof name !== "string" || !pattern.test(name) || RESERVED.has(name)) {
    fail("invalid_name", `${kind} name ${JSON.stringify(name)} is not allowed (${pattern})`);
  }
}

function checkTags(tags, where) {
  if (tags === undefined) return [];
  if (!Array.isArray(tags) || tags.some((t) => typeof t !== "string" || !t || t.length > 64)) {
    fail("invalid_tags", `${where}: tags must be a list of short strings`);
  }
  return [...new Set(tags)].sort();
}

function normalizeProperty(typeName, name, spec) {
  checkName("Property", name, FIELD_NAME);
  if (typeof spec === "string") spec = { type: spec };
  if (!isPlain(spec)) fail("invalid_property", `${typeName}.${name}: property must be a type name or an object`);
  const allowed = new Set(["type", "required", "values", "description", "deprecated", "nullable"]);
  for (const k of Object.keys(spec)) if (!allowed.has(k)) fail("invalid_property", `${typeName}.${name}: unknown key "${k}"`);
  if (!PROPERTY_TYPES.includes(spec.type)) fail("invalid_property", `${typeName}.${name}: type must be one of ${PROPERTY_TYPES.join(", ")}`);
  const out = { type: spec.type, required: spec.required === true };
  if (spec.type === "enum") {
    if (!Array.isArray(spec.values) || !spec.values.length || spec.values.some((v) => typeof v !== "string")) {
      fail("invalid_property", `${typeName}.${name}: enum needs a non-empty list of string values`);
    }
    out.values = [...new Set(spec.values)];
  } else if (spec.values !== undefined) {
    fail("invalid_property", `${typeName}.${name}: only enum properties take values`);
  }
  if (spec.nullable === true) out.nullable = true;
  if (spec.description !== undefined) out.description = String(spec.description);
  if (spec.deprecated) out.deprecated = typeof spec.deprecated === "string" ? spec.deprecated : true;
  return out;
}

function normalizeObjectType(def) {
  if (!isPlain(def)) fail("invalid_object_type", "object type must be an object");
  checkName("Object type", def.name, TYPE_NAME);
  if (!isPlain(def.properties) || !Object.keys(def.properties).length) fail("invalid_object_type", `${def.name}: properties are required`);
  const properties = {};
  for (const [k, v] of Object.entries(def.properties)) properties[k] = normalizeProperty(def.name, k, v);
  const pk = def.primaryKey;
  if (typeof pk !== "string" || !own(properties, pk)) fail("invalid_object_type", `${def.name}: primaryKey must name one of its properties`);
  if (!["string", "integer"].includes(properties[pk].type)) fail("invalid_object_type", `${def.name}: primaryKey must be a string or integer property`);
  properties[pk].required = true;
  delete properties[pk].nullable;
  const out = {
    name: def.name,
    primaryKey: pk,
    properties,
    description: def.description === undefined ? "" : String(def.description),
    tags: checkTags(def.tags, def.name),
  };
  if (def.deprecated) out.deprecated = typeof def.deprecated === "string" ? def.deprecated : "deprecated";
  return out;
}

/** What changed between two versions of an object type; `breaking` if stored data could stop validating. */
function diffObjectType(prev, next) {
  const added = [], removed = [], changed = [];
  for (const k of Object.keys(next.properties)) {
    if (!own(prev.properties, k)) added.push(k);
    else if (JSON.stringify(prev.properties[k]) !== JSON.stringify(next.properties[k])) changed.push(k);
  }
  for (const k of Object.keys(prev.properties)) if (!own(next.properties, k)) removed.push(k);
  let breaking = removed.length > 0 || prev.primaryKey !== next.primaryKey;
  for (const k of changed) {
    const a = prev.properties[k], b = next.properties[k];
    if (a.type !== b.type) breaking = true;
    if (!a.required && b.required) breaking = true;
    if (a.nullable && !b.nullable) breaking = true;
    if (a.type === "enum" && b.type === "enum" && a.values.some((v) => !b.values.includes(v))) breaking = true;
  }
  for (const k of added) if (next.properties[k].required) breaking = true;
  const meta = prev.description !== next.description || JSON.stringify(prev.tags) !== JSON.stringify(next.tags) || prev.deprecated !== next.deprecated;
  return { added, removed, changed, breaking, meta };
}

function normalizeLinkType(def, objectTypes) {
  if (!isPlain(def)) fail("invalid_link_type", "link type must be an object");
  checkName("Link type", def.name, FIELD_NAME);
  for (const end of ["source", "target"]) {
    if (!objectTypes.has(def[end])) fail("invalid_link_type", `${def.name}: ${end} type "${def[end]}" is not registered`);
  }
  if (!CARDINALITIES.includes(def.cardinality)) fail("invalid_link_type", `${def.name}: cardinality must be one of ${CARDINALITIES.join(", ")}`);
  const out = {
    name: def.name,
    source: def.source,
    target: def.target,
    cardinality: def.cardinality,
    description: def.description === undefined ? "" : String(def.description),
    tags: checkTags(def.tags, def.name),
  };
  if (def.inverseName !== undefined) {
    checkName("Inverse link", def.inverseName, FIELD_NAME);
    out.inverseName = def.inverseName;
  }
  return out;
}

function checkWhere(where, type, ctx) {
  if (where === undefined) return undefined;
  if (!isPlain(where)) fail("invalid_filter", `${ctx}: filter must be an object`);
  const out = {};
  for (const [field, cond] of Object.entries(where)) {
    if (!own(type.properties, field)) fail("invalid_filter", `${ctx}: ${type.name} has no property "${field}"`);
    if (isPlain(cond)) {
      for (const op of Object.keys(cond)) if (!OPS.has(op)) fail("invalid_filter", `${ctx}: unknown operator "${op}"`);
      for (const op of ["in", "nin"]) if (own(cond, op) && !Array.isArray(cond[op])) fail("invalid_filter", `${ctx}: "${op}" needs a list`);
    }
    out[field] = clone(cond);
  }
  return out;
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** True when an object's properties satisfy a filter such as { status: "succeeded", latencyMs: { lt: 500 } }. */
export function matchWhere(props, where) {
  if (!where) return true;
  for (const [field, cond] of Object.entries(where)) {
    const v = own(props, field) ? props[field] : undefined;
    if (!isPlain(cond)) {
      if (v !== cond) return false;
      continue;
    }
    for (const [op, arg] of Object.entries(cond)) {
      const ok =
        op === "eq" ? v === arg :
        op === "ne" ? v !== arg :
        op === "gt" ? v != null && cmp(v, arg) > 0 :
        op === "gte" ? v != null && cmp(v, arg) >= 0 :
        op === "lt" ? v != null && cmp(v, arg) < 0 :
        op === "lte" ? v != null && cmp(v, arg) <= 0 :
        op === "in" ? arg.includes(v) :
        op === "nin" ? !arg.includes(v) :
        op === "contains" ? (typeof v === "string" ? v.includes(String(arg)) : Array.isArray(v) && v.includes(arg)) :
        op === "exists" ? (v !== undefined && v !== null) === Boolean(arg) :
        false;
      if (!ok) return false;
    }
  }
  return true;
}

function normalizeMetric(def, objectTypes) {
  if (!isPlain(def)) fail("invalid_metric", "metric must be an object");
  checkName("Metric", def.name, FIELD_NAME);
  const type = objectTypes.get(def.objectType);
  if (!type) fail("invalid_metric", `${def.name}: object type "${def.objectType}" is not registered`);
  if (!AGGREGATES.includes(def.aggregate)) fail("invalid_metric", `${def.name}: aggregate must be one of ${AGGREGATES.join(", ")}`);
  const out = {
    name: def.name,
    objectType: def.objectType,
    aggregate: def.aggregate,
    description: def.description === undefined ? "" : String(def.description),
    unit: def.unit === undefined ? "" : String(def.unit),
    tags: checkTags(def.tags, def.name),
  };
  const ctx = `metric ${def.name}`;
  if (["sum", "avg", "min", "max", "percentile"].includes(def.aggregate)) {
    const p = type.properties[def.property];
    if (!p) fail("invalid_metric", `${ctx}: ${type.name} has no property "${def.property}"`);
    if (!["integer", "number"].includes(p.type)) fail("invalid_metric", `${ctx}: "${def.property}" is not numeric`);
    out.property = def.property;
  } else if (def.property !== undefined) {
    fail("invalid_metric", `${ctx}: ${def.aggregate} takes no property`);
  }
  if (def.aggregate === "percentile") {
    if (typeof def.percentile !== "number" || !(def.percentile > 0 && def.percentile <= 100)) fail("invalid_metric", `${ctx}: percentile must be in (0, 100]`);
    out.percentile = def.percentile;
  }
  out.where = checkWhere(def.where, type, ctx);
  if (def.aggregate === "ratio") {
    if (!isPlain(def.numerator)) fail("invalid_metric", `${ctx}: ratio needs a numerator filter`);
    out.numerator = checkWhere(def.numerator, type, ctx);
  } else if (def.numerator !== undefined) {
    fail("invalid_metric", `${ctx}: only ratio takes a numerator`);
  }
  if (out.where === undefined) delete out.where;
  return out;
}

function coerceValue(type, field, spec, value) {
  const where = `${type.name}.${field}`;
  if (value === null) {
    if (spec.nullable) return null;
    fail("invalid_value", `${where} cannot be null`);
  }
  switch (spec.type) {
    case "string":
      if (typeof value !== "string") fail("invalid_value", `${where} must be a string`);
      return value;
    case "integer":
      if (!Number.isSafeInteger(value)) fail("invalid_value", `${where} must be an integer`);
      return value;
    case "number":
      if (typeof value !== "number" || !Number.isFinite(value)) fail("invalid_value", `${where} must be a finite number`);
      return value;
    case "boolean":
      if (typeof value !== "boolean") fail("invalid_value", `${where} must be true or false`);
      return value;
    case "date": {
      const d = typeof value === "number" || typeof value === "string" ? new Date(value) : value instanceof Date ? value : null;
      if (!d || Number.isNaN(d.getTime())) fail("invalid_value", `${where} must be a date`);
      return d.toISOString();
    }
    case "enum":
      if (!spec.values.includes(value)) fail("invalid_value", `${where} must be one of ${spec.values.join(", ")}`);
      return value;
    case "json":
      try {
        return JSON.parse(JSON.stringify(value));
      } catch {
        return fail("invalid_value", `${where} must be JSON`);
      }
    default:
      return fail("invalid_value", `${where}: unknown type`);
  }
}

const linkKey = (s, t) => `${s}\u0000${t}`;

export class Ontology {
  constructor({ now = () => new Date() } = {}) {
    this.now = now;
    this.objectTypes = new Map(); // name -> { ...def, version, createdAt, updatedAt, history }
    this.linkTypes = new Map(); // name -> def
    this.metrics = new Map(); // name -> def
    this.objects = new Map(); // type -> Map(pk -> props)
    this.links = new Map(); // linkType -> Map(linkKey -> { source, target, createdAt })
    this.revision = 0; // bumped on every object/link write so query indexes know when to rebuild
  }

  #stamp() {
    return this.now().toISOString();
  }

  // ---- object types ----

  registerObjectType(def) {
    const t = normalizeObjectType(def);
    if (this.objectTypes.has(t.name)) fail("duplicate", `object type ${t.name} already exists; use updateObjectType`);
    const at = this.#stamp();
    const rec = { ...t, version: 1, createdAt: at, updatedAt: at, history: [{ version: 1, at, change: "created" }] };
    this.objectTypes.set(t.name, rec);
    this.objects.set(t.name, new Map());
    return clone(rec);
  }

  /** Replace a type's schema. Bumps its version and records what changed; breaking changes need allowBreaking and must still fit stored objects. */
  updateObjectType(def, { allowBreaking = false } = {}) {
    const prev = this.#type(def?.name);
    const next = normalizeObjectType(def);
    const d = diffObjectType(prev, next);
    if (!d.added.length && !d.removed.length && !d.changed.length && !d.meta) return clone(prev);
    if (d.breaking && allowBreaking !== true) {
      fail("breaking_change", `${next.name}: breaking schema change (removed ${d.removed.join(",") || "-"}, changed ${d.changed.join(",") || "-"}); pass allowBreaking`);
    }
    if (prev.primaryKey !== next.primaryKey) fail("breaking_change", `${next.name}: the primary key cannot change`);
    // Metrics on this type must still make sense (property present and numeric).
    for (const m of this.metrics.values()) {
      if (m.objectType === next.name) normalizeMetric(m, new Map([...this.objectTypes, [next.name, next]]));
    }
    // Every stored object must still validate under the new schema.
    const store = this.objects.get(next.name);
    const migrated = new Map();
    for (const [pk, props] of store) {
      const kept = {};
      for (const k of Object.keys(props)) if (own(next.properties, k)) kept[k] = props[k];
      migrated.set(pk, this.#validate(next, kept));
    }
    const at = this.#stamp();
    const version = prev.version + 1;
    const change = { version, at, added: d.added, removed: d.removed, changed: d.changed, breaking: d.breaking };
    const rec = { ...next, version, createdAt: prev.createdAt, updatedAt: at, history: [...prev.history, change] };
    this.objectTypes.set(next.name, rec);
    this.objects.set(next.name, migrated);
    this.revision++;
    return clone(rec);
  }

  deprecateObjectType(name, reason = "deprecated") {
    const t = this.#type(name);
    return this.updateObjectType({ ...t, deprecated: String(reason) });
  }

  getObjectType(name) {
    return clone(this.objectTypes.get(name));
  }

  listObjectTypes() {
    return [...this.objectTypes.values()].map(clone);
  }

  #type(name) {
    const t = typeof name === "string" ? this.objectTypes.get(name) : undefined;
    if (!t) fail("not_found", `object type ${JSON.stringify(name)} is not registered`);
    return t;
  }

  // ---- link types ----

  registerLinkType(def) {
    const l = normalizeLinkType(def, this.objectTypes);
    if (this.linkTypes.has(l.name)) fail("duplicate", `link type ${l.name} already exists`);
    for (const other of this.linkTypes.values()) {
      if (l.inverseName && (other.name === l.inverseName || other.inverseName === l.inverseName)) fail("duplicate", `inverse name ${l.inverseName} is taken`);
      if (other.inverseName === l.name) fail("duplicate", `link name ${l.name} is taken as an inverse`);
    }
    const rec = { ...l, createdAt: this.#stamp() };
    this.linkTypes.set(l.name, rec);
    this.links.set(l.name, new Map());
    return clone(rec);
  }

  getLinkType(name) {
    return clone(this.linkTypes.get(name));
  }

  listLinkTypes() {
    return [...this.linkTypes.values()].map(clone);
  }

  #linkType(name) {
    const l = typeof name === "string" ? this.linkTypes.get(name) : undefined;
    if (!l) fail("not_found", `link type ${JSON.stringify(name)} is not registered`);
    return l;
  }

  // ---- metrics ----

  registerMetric(def) {
    const m = normalizeMetric(def, this.objectTypes);
    if (this.metrics.has(m.name)) fail("duplicate", `metric ${m.name} already has a definition`);
    const rec = { ...m, createdAt: this.#stamp() };
    this.metrics.set(m.name, rec);
    return clone(rec);
  }

  getMetric(name) {
    return clone(this.metrics.get(name));
  }

  listMetrics() {
    return [...this.metrics.values()].map(clone);
  }

  /**
   * Compute a governed metric. `where` narrows the population further; `groupBy` splits it by
   * property values. Returns { metric, value, n } or { metric, groups: [{ key, value, n }] }.
   */
  evaluateMetric(name, { where, groupBy } = {}) {
    const m = this.metrics.get(name);
    if (!m) fail("not_found", `metric ${JSON.stringify(name)} is not defined`);
    const type = this.#type(m.objectType);
    const extra = checkWhere(where, type, `metric ${name}`);
    const by = groupBy === undefined ? [] : Array.isArray(groupBy) ? groupBy : [groupBy];
    for (const g of by) if (typeof g !== "string" || !own(type.properties, g)) fail("invalid_filter", `metric ${name}: cannot group by "${g}"`);
    const rows = [...this.objects.get(type.name).values()].filter((p) => matchWhere(p, m.where) && matchWhere(p, extra));
    if (!by.length) return { metric: name, unit: m.unit, ...computeAggregate(m, rows) };
    const groups = new Map();
    for (const r of rows) {
      const key = by.map((g) => (own(r, g) ? r[g] : null));
      const k = JSON.stringify(key);
      if (!groups.has(k)) groups.set(k, { key: Object.fromEntries(by.map((g, i) => [g, key[i]])), rows: [] });
      groups.get(k).rows.push(r);
    }
    const out = [...groups.entries()].sort(([a], [b]) => cmp(a, b)).map(([, g]) => ({ key: g.key, ...computeAggregate(m, g.rows) }));
    return { metric: name, unit: m.unit, groupBy: by, groups: out };
  }

  // ---- objects ----

  #validate(type, props) {
    if (!isPlain(props)) fail("invalid_value", `${type.name}: properties must be an object`);
    const out = {};
    for (const [k, v] of Object.entries(props)) {
      if (!own(type.properties, k)) fail("unknown_property", `${type.name} has no property "${k}"`);
      if (v === undefined) continue;
      out[k] = coerceValue(type, k, type.properties[k], v);
    }
    for (const [k, spec] of Object.entries(type.properties)) {
      if (spec.required && !own(out, k)) fail("missing_property", `${type.name}.${k} is required`);
    }
    const pk = out[type.primaryKey];
    if (typeof pk === "string" && (!pk || pk.length > MAX_KEY)) fail("invalid_value", `${type.name}.${type.primaryKey} must be 1-${MAX_KEY} characters`);
    return out;
  }

  /** Validate and store an object (insert or replace by primary key). */
  putObject(typeName, props) {
    const type = this.#type(typeName);
    if (type.deprecated) fail("deprecated", `${type.name} is deprecated: ${type.deprecated}`);
    const clean = this.#validate(type, props);
    this.objects.get(type.name).set(String(clean[type.primaryKey]), clean);
    this.revision++;
    return clone(clean);
  }

  /** Merge a partial change into an existing object and revalidate it. */
  patchObject(typeName, pk, changes) {
    const current = this.getObject(typeName, pk);
    if (!current) fail("not_found", `${typeName} ${JSON.stringify(pk)} does not exist`);
    const type = this.#type(typeName);
    if (isPlain(changes) && own(changes, type.primaryKey) && String(changes[type.primaryKey]) !== String(pk)) {
      fail("invalid_value", `${typeName}: the primary key cannot change`);
    }
    return this.putObject(typeName, { ...current, ...changes });
  }

  getObject(typeName, pk) {
    this.#type(typeName);
    return clone(this.objects.get(typeName).get(String(pk)));
  }

  hasObject(typeName, pk) {
    return this.objects.has(typeName) && this.objects.get(typeName).has(String(pk));
  }

  /** Remove an object and every link that touches it. */
  deleteObject(typeName, pk) {
    this.#type(typeName);
    const key = String(pk);
    const removed = this.objects.get(typeName).delete(key);
    if (removed) {
      this.revision++;
      for (const [name, lt] of this.linkTypes) {
        const store = this.links.get(name);
        for (const [k, e] of store) {
          if ((lt.source === typeName && e.source === key) || (lt.target === typeName && e.target === key)) store.delete(k);
        }
      }
    }
    return removed;
  }

  listObjects(typeName, { where, limit } = {}) {
    const type = this.#type(typeName);
    const w = checkWhere(where, type, `list ${typeName}`);
    const out = [];
    const max = Number.isSafeInteger(limit) && limit > 0 ? limit : Infinity;
    for (const p of this.objects.get(typeName).values()) {
      if (matchWhere(p, w)) out.push(clone(p));
      if (out.length >= max) break;
    }
    return out;
  }

  // ---- links ----

  /** Connect two existing objects; refuses links that would break the link type's cardinality. */
  link(linkName, sourcePk, targetPk) {
    const lt = this.#linkType(linkName);
    const s = String(sourcePk), t = String(targetPk);
    if (!this.hasObject(lt.source, s)) fail("not_found", `${linkName}: source ${lt.source} ${JSON.stringify(s)} does not exist`);
    if (!this.hasObject(lt.target, t)) fail("not_found", `${linkName}: target ${lt.target} ${JSON.stringify(t)} does not exist`);
    const store = this.links.get(lt.name);
    const k = linkKey(s, t);
    if (store.has(k)) return clone(store.get(k));
    const oneTarget = lt.cardinality === "one-to-one" || lt.cardinality === "many-to-one";
    const oneSource = lt.cardinality === "one-to-one" || lt.cardinality === "one-to-many";
    for (const e of store.values()) {
      if (oneTarget && e.source === s) fail("cardinality", `${linkName} (${lt.cardinality}): ${lt.source} ${s} already links to ${lt.target} ${e.target}`);
      if (oneSource && e.target === t) fail("cardinality", `${linkName} (${lt.cardinality}): ${lt.target} ${t} already has ${lt.source} ${e.source}`);
    }
    const edge = { source: s, target: t, createdAt: this.#stamp() };
    store.set(k, edge);
    this.revision++;
    return clone(edge);
  }

  unlink(linkName, sourcePk, targetPk) {
    this.#linkType(linkName);
    const removed = this.links.get(linkName).delete(linkKey(String(sourcePk), String(targetPk)));
    if (removed) this.revision++;
    return removed;
  }

  /**
   * Objects reached from one object over one link type. `direction` is "out" (source -> target),
   * "in" (target -> source) or "auto" (whichever end the object's type sits on).
   */
  linked(linkName, typeName, pk, { direction = "auto" } = {}) {
    const lt = this.#linkType(linkName);
    this.#type(typeName);
    let dir = direction;
    if (dir === "auto") dir = lt.source === typeName ? "out" : lt.target === typeName ? "in" : null;
    if (dir === "out" && lt.source !== typeName) dir = null;
    if (dir === "in" && lt.target !== typeName) dir = null;
    if (!dir) fail("invalid_link", `${linkName} does not connect ${typeName}`);
    const key = String(pk);
    const otherType = dir === "out" ? lt.target : lt.source;
    const out = [];
    for (const e of this.links.get(lt.name).values()) {
      const hit = dir === "out" ? e.source === key : e.target === key;
      if (!hit) continue;
      const obj = this.getObject(otherType, dir === "out" ? e.target : e.source);
      if (obj) out.push({ type: otherType, object: obj });
    }
    return out;
  }

  listLinks(linkName) {
    this.#linkType(linkName);
    return [...this.links.get(linkName).values()].map(clone);
  }

  // ---- persistence ----

  toJSON() {
    return {
      format: FORMAT,
      objectTypes: [...this.objectTypes.values()].map(clone),
      linkTypes: [...this.linkTypes.values()].map(clone),
      metrics: [...this.metrics.values()].map(clone),
      objects: Object.fromEntries([...this.objects].map(([t, m]) => [t, [...m.values()].map(clone)])),
      links: Object.fromEntries([...this.links].map(([l, m]) => [l, [...m.values()].map(clone)])),
    };
  }

  /** Rebuild an ontology from toJSON() output, revalidating every definition, object and link. */
  static fromJSON(data, options) {
    if (!isPlain(data) || data.format !== FORMAT) fail("invalid_snapshot", `not a ${FORMAT} snapshot`);
    const o = new Ontology(options);
    for (const t of data.objectTypes ?? []) {
      const rec = normalizeObjectType(t);
      if (o.objectTypes.has(rec.name)) fail("duplicate", `object type ${rec.name} appears twice`);
      const version = Number.isSafeInteger(t.version) && t.version > 0 ? t.version : 1;
      const history = Array.isArray(t.history) ? clone(t.history) : [];
      o.objectTypes.set(rec.name, { ...rec, version, createdAt: String(t.createdAt ?? ""), updatedAt: String(t.updatedAt ?? ""), history });
      o.objects.set(rec.name, new Map());
    }
    for (const l of data.linkTypes ?? []) {
      const rec = normalizeLinkType(l, o.objectTypes);
      if (o.linkTypes.has(rec.name)) fail("duplicate", `link type ${rec.name} appears twice`);
      o.linkTypes.set(rec.name, { ...rec, createdAt: String(l.createdAt ?? "") });
      o.links.set(rec.name, new Map());
    }
    for (const m of data.metrics ?? []) {
      const rec = normalizeMetric(m, o.objectTypes);
      if (o.metrics.has(rec.name)) fail("duplicate", `metric ${rec.name} appears twice`);
      o.metrics.set(rec.name, { ...rec, createdAt: String(m.createdAt ?? "") });
    }
    const objects = isPlain(data.objects) ? data.objects : {};
    for (const [typeName, list] of Object.entries(objects)) {
      const type = o.#type(typeName);
      if (!Array.isArray(list)) fail("invalid_snapshot", `objects.${typeName} must be a list`);
      for (const p of list) {
        const clean = o.#validate(type, p);
        o.objects.get(typeName).set(String(clean[type.primaryKey]), clean);
      }
    }
    const links = isPlain(data.links) ? data.links : {};
    for (const [linkName, list] of Object.entries(links)) {
      o.#linkType(linkName);
      if (!Array.isArray(list)) fail("invalid_snapshot", `links.${linkName} must be a list`);
      for (const e of list) {
        if (!isPlain(e)) fail("invalid_snapshot", `links.${linkName} has a bad entry`);
        const edge = o.link(linkName, e.source, e.target);
        if (typeof e.createdAt === "string") o.links.get(linkName).get(linkKey(edge.source, edge.target)).createdAt = e.createdAt;
      }
    }
    return o;
  }

  async save(file) {
    await writeAtomic(file, JSON.stringify(this.toJSON(), null, 2) + "\n", { mode: 0o600 });
  }

  static async load(file, options) {
    return Ontology.fromJSON(JSON.parse(await fs.readFile(file, "utf8")), options);
  }
}

/** Apply a metric definition's aggregate to rows it already selected. Used by the query engine. */
export function computeAggregate(m, rows) {
  const n = rows.length;
  switch (m.aggregate) {
    case "count":
      return { value: n, n };
    case "ratio": {
      if (!n) return { value: null, n };
      const hits = rows.filter((r) => matchWhere(r, m.numerator)).length;
      return { value: hits / n, n, numerator: hits };
    }
    default: {
      const vals = rows.map((r) => r[m.property]).filter((v) => typeof v === "number" && Number.isFinite(v));
      if (!vals.length) return { value: m.aggregate === "sum" ? 0 : null, n: 0 };
      if (m.aggregate === "sum") return { value: vals.reduce((a, b) => a + b, 0), n: vals.length };
      if (m.aggregate === "avg") return { value: vals.reduce((a, b) => a + b, 0) / vals.length, n: vals.length };
      if (m.aggregate === "min") return { value: Math.min(...vals), n: vals.length };
      if (m.aggregate === "max") return { value: Math.max(...vals), n: vals.length };
      // percentile: nearest-rank, so the answer is always a value that was actually observed.
      const sorted = [...vals].sort((a, b) => a - b);
      const rank = Math.max(1, Math.ceil((m.percentile / 100) * sorted.length));
      return { value: sorted[rank - 1], n: vals.length };
    }
  }
}
