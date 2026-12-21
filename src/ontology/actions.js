// Governed actions for the Conjure ontology.
//
// An Action Type is a declared, typed change to objects of one Object Type ("archive this asset",
// "regenerate this run"). Running one goes through the same gate every time:
//   1. the action exists and the principal is allowed to run it (role list + ABAC deny rules)
//   2. the target object exists and the principal may see its row (row policy)
//   3. parameters are checked against the declared types
//   4. preconditions on the target hold
//   5. a plan (list of put/patch/link operations) is built; it must not touch columns the
//      principal may not write (column policy)
//   6. dry run: the plan is returned and nothing changes. Otherwise the plan is applied all or
//      nothing (a failed write restores the objects and links as they were)
// Every attempt, including denied, rejected and dry runs, appends one entry to an append-only,
// SHA-256 hash-chained audit log. Entries are frozen, and verify() / load() detect any edit,
// reorder or removal.
//
// PolicySet also gives the read side: rows a principal may not see are dropped and columns they
// may not read are removed, so an agent asking the ontology only gets what its caller could.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { writeAtomic } from "../atomic-write.js";
import { OntologyError, matchWhere } from "./registry.js";

export const AUDIT_FORMAT = "conjure-audit/1";
export const PARAM_TYPES = Object.freeze(["string", "integer", "number", "boolean", "date", "enum"]);
export const OUTCOMES = Object.freeze(["committed", "dry_run", "denied", "rejected", "failed"]);
const GENESIS = "0".repeat(64);
const DENIED = new Set(["forbidden", "unauthenticated"]);
const NAME = /^[a-z][a-z0-9_]{0,63}$/; // action names
const PARAM = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const RESERVED = new Set(["__proto__", "constructor", "prototype"]);

const fail = (code, message) => { throw new OntologyError(code, message); };
const isPlain = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const clone = (v) => (v === undefined ? undefined : structuredClone(v));

function deepFreeze(v) {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

/** JSON with object keys sorted, so the same entry always hashes the same. */
export function canonicalJSON(v) {
  if (v === undefined) return "null";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJSON).join(",")}]`;
  return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonicalJSON(v[k])}`).join(",")}}`;
}

const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

// ---- principals ----

/** A caller: { id, role, blocked?, attributes? }. Anything else is refused rather than guessed. */
export function checkPrincipal(p) {
  if (!isPlain(p) || typeof p.id !== "string" || !p.id || p.id.length > 256 || typeof p.role !== "string" || !p.role) {
    fail("unauthenticated", "a principal with a string id and role is required");
  }
  if (p.attributes !== undefined && !isPlain(p.attributes)) fail("unauthenticated", "principal.attributes must be an object");
  if (p.blocked !== undefined && typeof p.blocked !== "boolean") fail("unauthenticated", "principal.blocked must be true or false");
  return p;
}

function principalValue(p, path) {
  if (path === "id" || path === "role") return p[path];
  if (path.startsWith("attributes.")) {
    const k = path.slice("attributes.".length);
    return p.attributes && own(p.attributes, k) ? p.attributes[k] : undefined;
  }
  return undefined;
}

/**
 * Replace "$principal.id", "$principal.role" and "$principal.attributes.x" in a filter with the
 * caller's values. Returns null if any reference does not resolve, so the rule fails closed.
 */
function bindWhere(where, principal) {
  if (!where) return where;
  let missing = false;
  const sub = (v) => {
    if (typeof v === "string" && v.startsWith("$principal.")) {
      const r = principalValue(principal, v.slice("$principal.".length));
      if (r === undefined || r === null) missing = true;
      return r;
    }
    if (Array.isArray(v)) return v.map(sub);
    if (isPlain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x)]));
    return v;
  };
  const out = sub(where);
  return missing ? null : out;
}

const roleOk = (roles, role) => roles === "*" || roles.includes(role);

function checkRoles(roles, ctx) {
  if (roles === undefined || roles === "*") return "*";
  if (!Array.isArray(roles) || !roles.length || roles.some((r) => typeof r !== "string" || !r)) fail("invalid_policy", `${ctx}: roles must be "*" or a non-empty list of role names`);
  return [...new Set(roles)].sort();
}

// ---- policies ----

/**
 * Row and column policies.
 *  rows:    { name, objectType, effect: "allow" | "deny", roles, where? }
 *           Once a type has any row rule, a row is visible only if an allow rule matches and no
 *           deny rule does. Types without rules are open to every authenticated principal.
 *  columns: { objectType, property, read?: roles, write?: roles }  (missing list = everyone)
 */
export class PolicySet {
  constructor({ rows = [], columns = [] } = {}) {
    this.rows = [];
    this.columns = [];
    for (const r of rows) this.addRowRule(r);
    for (const c of columns) this.addColumnRule(c);
  }

  addRowRule(rule) {
    if (!isPlain(rule) || typeof rule.objectType !== "string") fail("invalid_policy", "row rule needs an objectType");
    const effect = rule.effect === undefined ? "allow" : rule.effect;
    if (effect !== "allow" && effect !== "deny") fail("invalid_policy", `row rule effect must be allow or deny`);
    if (rule.where !== undefined && !isPlain(rule.where)) fail("invalid_policy", "row rule where must be an object");
    const rec = { name: String(rule.name ?? `${effect}:${rule.objectType}`), objectType: rule.objectType, effect, roles: checkRoles(rule.roles, `row rule ${rule.name ?? rule.objectType}`), where: clone(rule.where) };
    this.rows.push(deepFreeze(rec));
    return clone(rec);
  }

  addColumnRule(rule) {
    if (!isPlain(rule) || typeof rule.objectType !== "string" || typeof rule.property !== "string") fail("invalid_policy", "column rule needs objectType and property");
    const rec = { objectType: rule.objectType, property: rule.property, read: checkRoles(rule.read, `${rule.objectType}.${rule.property} read`), write: checkRoles(rule.write, `${rule.objectType}.${rule.property} write`) };
    this.columns.push(deepFreeze(rec));
    return clone(rec);
  }

  /** May this principal see this row? */
  canSeeRow(principal, objectType, row) {
    checkPrincipal(principal);
    if (principal.blocked === true) return false;
    const rules = this.rows.filter((r) => r.objectType === objectType);
    if (!rules.length) return true;
    const hits = (r) => {
      if (!roleOk(r.roles, principal.role)) return false;
      if (r.where === undefined) return true;
      const w = bindWhere(r.where, principal);
      return w !== null && matchWhere(row, w);
    };
    if (rules.some((r) => r.effect === "deny" && hits(r))) return false;
    return rules.some((r) => r.effect === "allow" && hits(r));
  }

  canReadColumn(principal, objectType, property) {
    return this.columns.every((c) => c.objectType !== objectType || c.property !== property || roleOk(c.read, principal.role));
  }

  canWriteColumn(principal, objectType, property) {
    return this.columns.every((c) => c.objectType !== objectType || c.property !== property || (roleOk(c.write, principal.role) && roleOk(c.read, principal.role)));
  }

  /** The row with the columns this principal may not read removed. */
  redact(principal, objectType, row) {
    const out = {};
    for (const [k, v] of Object.entries(row)) if (this.canReadColumn(principal, objectType, k)) out[k] = clone(v);
    return out;
  }

  /** Visible rows, redacted. */
  filter(principal, objectType, rows) {
    return rows.filter((r) => this.canSeeRow(principal, objectType, r)).map((r) => this.redact(principal, objectType, r));
  }

  toJSON() {
    return { rows: this.rows.map(clone), columns: this.columns.map(clone) };
  }

  static fromJSON(data) {
    return new PolicySet(isPlain(data) ? { rows: data.rows ?? [], columns: data.columns ?? [] } : {});
  }
}

// ---- audit log ----

/** Append-only, hash-chained audit log. Each entry's hash covers its content and the previous hash. */
export class AuditLog {
  #entries = [];

  constructor({ now = () => new Date() } = {}) {
    this.now = now;
  }

  get length() {
    return this.#entries.length;
  }

  get head() {
    return this.#entries.length ? this.#entries[this.#entries.length - 1].hash : GENESIS;
  }

  append(record) {
    if (!isPlain(record)) fail("invalid_audit", "audit record must be an object");
    const body = { ...clone(record), seq: this.#entries.length + 1, at: record.at ?? this.now().toISOString(), prevHash: this.head };
    delete body.hash;
    const entry = deepFreeze({ ...body, hash: sha256(canonicalJSON(body)) });
    this.#entries.push(entry);
    return entry;
  }

  /** Copies of the entries; the log itself cannot be changed through them. */
  entries({ action, actor, outcome, target } = {}) {
    return this.#entries
      .filter((e) => (action === undefined || e.action === action) && (actor === undefined || e.actor === actor) && (outcome === undefined || e.outcome === outcome) && (target === undefined || e.target === target))
      .map(clone);
  }

  /** Check every hash and link. Returns { ok: true } or { ok: false, brokenAt: seq, reason }. */
  static verifyEntries(list) {
    let prev = GENESIS;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!isPlain(e) || typeof e.hash !== "string") return { ok: false, brokenAt: i + 1, reason: "malformed entry" };
      if (e.seq !== i + 1) return { ok: false, brokenAt: i + 1, reason: "sequence gap or reorder" };
      if (e.prevHash !== prev) return { ok: false, brokenAt: e.seq, reason: "previous hash does not match" };
      const { hash, ...body } = e;
      if (sha256(canonicalJSON(body)) !== hash) return { ok: false, brokenAt: e.seq, reason: "entry content was changed" };
      prev = hash;
    }
    return { ok: true, length: list.length, head: prev };
  }

  verify() {
    return AuditLog.verifyEntries(this.#entries);
  }

  toJSON() {
    return { format: AUDIT_FORMAT, entries: this.#entries.map(clone) };
  }

  /** Rebuild from toJSON() output; a tampered or truncated-in-the-middle log is refused. */
  static fromJSON(data, options) {
    if (!isPlain(data) || data.format !== AUDIT_FORMAT || !Array.isArray(data.entries)) fail("invalid_snapshot", `not a ${AUDIT_FORMAT} snapshot`);
    const v = AuditLog.verifyEntries(data.entries);
    if (!v.ok) fail("audit_tampered", `audit log entry ${v.brokenAt}: ${v.reason}`);
    const log = new AuditLog(options);
    for (const e of data.entries) log.#entries.push(deepFreeze(clone(e)));
    return log;
  }

  async save(file) {
    await writeAtomic(file, JSON.stringify(this.toJSON(), null, 2) + "\n", { mode: 0o600 });
  }

  static async load(file, options) {
    return AuditLog.fromJSON(JSON.parse(await fs.readFile(file, "utf8")), options);
  }
}

// ---- action types ----

function normalizeParam(action, name, spec) {
  if (!PARAM.test(name) || RESERVED.has(name)) fail("invalid_action", `${action}: parameter name ${JSON.stringify(name)} is not allowed`);
  if (typeof spec === "string") spec = { type: spec };
  if (!isPlain(spec) || !PARAM_TYPES.includes(spec.type)) fail("invalid_action", `${action}.${name}: type must be one of ${PARAM_TYPES.join(", ")}`);
  const out = { type: spec.type, required: spec.required === true, description: spec.description === undefined ? "" : String(spec.description) };
  if (spec.type === "enum") {
    if (!Array.isArray(spec.values) || !spec.values.length || spec.values.some((v) => typeof v !== "string")) fail("invalid_action", `${action}.${name}: enum needs string values`);
    out.values = [...spec.values];
  }
  for (const k of ["min", "max", "maxLength"]) {
    if (spec[k] !== undefined) {
      if (typeof spec[k] !== "number" || !Number.isFinite(spec[k])) fail("invalid_action", `${action}.${name}: ${k} must be a number`);
      out[k] = spec[k];
    }
  }
  return out;
}

function checkParams(action, params) {
  if (params === undefined) params = {};
  if (!isPlain(params)) fail("invalid_params", `${action.name}: parameters must be an object`);
  const out = {};
  for (const k of Object.keys(params)) if (!own(action.parameters, k)) fail("invalid_params", `${action.name}: unknown parameter "${k}"`);
  for (const [name, spec] of Object.entries(action.parameters)) {
    const v = params[name];
    if (v === undefined || v === null) {
      if (spec.required) fail("invalid_params", `${action.name}: parameter "${name}" is required`);
      continue;
    }
    const bad = (why) => fail("invalid_params", `${action.name}.${name}: ${why}`);
    switch (spec.type) {
      case "string":
        if (typeof v !== "string") bad("must be a string");
        if (spec.maxLength !== undefined && v.length > spec.maxLength) bad(`must be at most ${spec.maxLength} characters`);
        break;
      case "integer":
        if (!Number.isSafeInteger(v)) bad("must be an integer");
        break;
      case "number":
        if (typeof v !== "number" || !Number.isFinite(v)) bad("must be a finite number");
        break;
      case "boolean":
        if (typeof v !== "boolean") bad("must be true or false");
        break;
      case "date":
        if (typeof v !== "string" || Number.isNaN(Date.parse(v))) bad("must be an ISO date string");
        break;
      case "enum":
        if (!spec.values.includes(v)) bad(`must be one of ${spec.values.join(", ")}`);
        break;
    }
    if ((spec.type === "integer" || spec.type === "number") && ((spec.min !== undefined && v < spec.min) || (spec.max !== undefined && v > spec.max))) bad(`must be between ${spec.min ?? "-inf"} and ${spec.max ?? "inf"}`);
    out[name] = v;
  }
  return out;
}

function normalizeAction(def, ontology) {
  if (!isPlain(def)) fail("invalid_action", "action type must be an object");
  if (typeof def.name !== "string" || !NAME.test(def.name)) fail("invalid_action", `action name ${JSON.stringify(def.name)} must be lower_snake_case`);
  const type = ontology.getObjectType(def.objectType);
  if (!type) fail("invalid_action", `${def.name}: object type "${def.objectType}" is not registered`);
  const parameters = {};
  if (def.parameters !== undefined) {
    if (!isPlain(def.parameters)) fail("invalid_action", `${def.name}: parameters must be an object`);
    for (const [k, spec] of Object.entries(def.parameters)) parameters[k] = normalizeParam(def.name, k, spec);
  }
  const preconditions = (def.preconditions ?? []).map((p, i) => {
    if (!isPlain(p) || !isPlain(p.where)) fail("invalid_action", `${def.name}: precondition ${i + 1} needs a where filter`);
    for (const f of Object.keys(p.where)) if (!own(type.properties, f)) fail("invalid_action", `${def.name}: precondition reads unknown property ${type.name}.${f}`);
    return { where: clone(p.where), message: String(p.message ?? `precondition ${i + 1} failed`) };
  });
  if (def.set !== undefined && !isPlain(def.set)) fail("invalid_action", `${def.name}: set must be an object`);
  if (def.set) for (const f of Object.keys(def.set)) if (!own(type.properties, f) || f === type.primaryKey) fail("invalid_action", `${def.name}: cannot set ${type.name}.${f}`);
  if (def.plan !== undefined && typeof def.plan !== "function") fail("invalid_action", `${def.name}: plan must be a function`);
  if (!def.set && !def.plan) fail("invalid_action", `${def.name}: needs set or plan`);
  return {
    name: def.name,
    objectType: type.name,
    description: def.description === undefined ? "" : String(def.description),
    roles: checkRoles(def.roles, `action ${def.name}`),
    parameters,
    preconditions,
    set: clone(def.set),
    plan: def.plan,
  };
}

function resolveSet(set, { now, params, principal }) {
  const out = {};
  for (const [k, v] of Object.entries(set)) {
    if (v === "$now") out[k] = now;
    else if (typeof v === "string" && v.startsWith("$param.")) {
      const p = v.slice("$param.".length);
      if (own(params, p)) out[k] = params[p];
    } else if (typeof v === "string" && v.startsWith("$principal.")) out[k] = principalValue(principal, v.slice("$principal.".length));
    else out[k] = clone(v);
  }
  return out;
}

const JSON_SCHEMA_TYPE = { string: "string", integer: "integer", number: "number", boolean: "boolean", date: "string", enum: "string" };

/** Action types bound to one ontology, policy set and audit log. */
export class ActionRegistry {
  constructor({ ontology, policies = new PolicySet(), audit, now } = {}) {
    if (!ontology) fail("invalid_action", "an ontology is required");
    this.ontology = ontology;
    this.policies = policies;
    this.now = now ?? ontology.now;
    this.audit = audit ?? new AuditLog({ now: this.now });
    this.actions = new Map();
  }

  register(def) {
    const a = normalizeAction(def, this.ontology);
    if (this.actions.has(a.name)) fail("duplicate", `action ${a.name} already exists`);
    this.actions.set(a.name, a);
    return this.describe(a.name);
  }

  #action(name) {
    const a = typeof name === "string" ? this.actions.get(name) : undefined;
    if (!a) fail("not_found", `no action type named ${JSON.stringify(name)}`);
    return a;
  }

  /** Public description of an action type (no functions). */
  describe(name) {
    const a = this.#action(name);
    return { name: a.name, objectType: a.objectType, description: a.description, roles: clone(a.roles), parameters: clone(a.parameters), preconditions: clone(a.preconditions), sets: a.set ? Object.keys(a.set) : [] };
  }

  /** Action types, optionally only those this principal's role may run. */
  list(principal) {
    return [...this.actions.values()].filter((a) => !principal || roleOk(a.roles, principal.role)).map((a) => this.describe(a.name));
  }

  /** MCP-style tool descriptors: name, description and a JSON Schema for the input. */
  toolDescriptors(principal) {
    return this.list(principal).map((a) => {
      const type = this.ontology.getObjectType(a.objectType);
      const params = {};
      const required = [];
      for (const [k, p] of Object.entries(a.parameters)) {
        const s = { type: JSON_SCHEMA_TYPE[p.type] };
        if (p.description) s.description = p.description;
        if (p.type === "enum") s.enum = [...p.values];
        if (p.type === "date") s.format = "date-time";
        if (p.maxLength !== undefined) s.maxLength = p.maxLength;
        if (p.min !== undefined) s.minimum = p.min;
        if (p.max !== undefined) s.maximum = p.max;
        params[k] = s;
        if (p.required) required.push(k);
      }
      return {
        name: `ontology.action.${a.name}`,
        description: `${a.description || a.name} (on ${a.objectType}; set dryRun to preview without changing anything)`,
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["target", ...(required.length ? ["params"] : [])],
          properties: {
            target: { type: "string", description: `${a.objectType}.${type.primaryKey} of the object to act on` },
            params: { type: "object", additionalProperties: false, required, properties: params },
            dryRun: { type: "boolean", default: false },
          },
        },
      };
    });
  }

  /**
   * Run an action. Returns { ok, outcome, dryRun, plan, result, audit }.
   * Denials and failed checks throw an OntologyError (forbidden, not_found, invalid_params,
   * precondition_failed, ...) after the attempt is written to the audit log.
   */
  run(name, { principal, target, params, dryRun = false } = {}) {
    const at = this.now().toISOString();
    const base = { action: typeof name === "string" ? name.slice(0, 128) : null, actor: isPlain(principal) && typeof principal.id === "string" ? principal.id.slice(0, 256) : null, role: isPlain(principal) && typeof principal.role === "string" ? principal.role : null, target: target === undefined || target === null ? null : String(target).slice(0, 256), dryRun: dryRun === true, at };
    const record = (outcome, extra = {}) => this.audit.append({ ...base, objectType: this.actions.get(name)?.objectType ?? null, outcome, ...extra });
    const refuse = (outcome, err) => {
      record(outcome, { code: err.code, reason: err.message });
      throw err;
    };
    let action, plan, cleanParams, current;
    try {
      checkPrincipal(principal);
      action = this.#action(name);
      if (typeof dryRun !== "boolean") fail("invalid_params", "dryRun must be true or false");
      if (principal.blocked === true) fail("forbidden", `${principal.id} is blocked`);
      if (!roleOk(action.roles, principal.role)) fail("forbidden", `role ${principal.role} may not run ${action.name}`);
      if (base.target === null) fail("invalid_params", `${action.name}: target is required`);
      current = this.ontology.getObject(action.objectType, base.target);
      // An object the principal may not see is reported the same as a missing one.
      if (!current || !this.policies.canSeeRow(principal, action.objectType, current)) fail("not_found", `${action.objectType} ${JSON.stringify(base.target)} does not exist`);
    } catch (err) {
      if (err instanceof OntologyError) refuse(DENIED.has(err.code) ? "denied" : "rejected", err);
      throw err;
    }
    try {
      cleanParams = checkParams(action, params);
      for (const p of action.preconditions) if (!matchWhere(current, p.where)) fail("precondition_failed", `${action.name}: ${p.message}`);
      const ctx = { now: at, params: cleanParams, principal: clone(principal), target: clone(current), ontology: this.ontology };
      plan = [];
      if (action.set) {
        const changes = resolveSet(action.set, ctx);
        plan.push({ op: "patch", type: action.objectType, pk: base.target, changes, before: Object.fromEntries(Object.keys(changes).map((k) => [k, current[k] ?? null])) });
      }
      if (action.plan) {
        const extra = action.plan(ctx);
        if (!Array.isArray(extra)) fail("invalid_action", `${action.name}: plan() must return a list of operations`);
        plan.push(...extra.map(clone));
      }
      this.#checkPlan(principal, action, plan);
    } catch (err) {
      if (err instanceof OntologyError) refuse(DENIED.has(err.code) ? "denied" : "rejected", err);
      throw err;
    }
    const summary = plan.map(summarize);
    if (dryRun === true) {
      const entry = record("dry_run", { params: cleanParams, plan: summary });
      return { ok: true, outcome: "dry_run", dryRun: true, plan: clone(plan), result: null, audit: clone(entry) };
    }
    let result;
    try {
      result = this.#apply(plan);
    } catch (err) {
      if (err instanceof OntologyError) refuse("failed", err);
      throw err;
    }
    const entry = record("committed", { params: cleanParams, plan: summary });
    return { ok: true, outcome: "committed", dryRun: false, plan: clone(plan), result, audit: clone(entry) };
  }

  #checkPlan(principal, action, plan) {
    for (const op of plan) {
      if (!isPlain(op)) fail("invalid_action", `${action.name}: bad plan operation`);
      if (op.op === "patch" || op.op === "put") {
        if (!this.ontology.getObjectType(op.type)) fail("invalid_action", `${action.name}: plan writes unknown type ${op.type}`);
        const fields = Object.keys(op.op === "patch" ? op.changes ?? {} : op.object ?? {});
        for (const f of fields) if (!this.policies.canWriteColumn(principal, op.type, f)) fail("forbidden", `role ${principal.role} may not write ${op.type}.${f}`);
      } else if (op.op === "link") {
        if (!this.ontology.getLinkType(op.link)) fail("invalid_action", `${action.name}: plan uses unknown link ${op.link}`);
      } else fail("invalid_action", `${action.name}: unknown plan operation ${JSON.stringify(op.op)}`);
    }
  }

  // All or nothing: on any failure the objects and links go back to how they were.
  #apply(plan) {
    const o = this.ontology;
    const saved = { objects: structuredClone(o.objects), links: structuredClone(o.links) };
    try {
      const out = [];
      for (const op of plan) {
        if (op.op === "patch") out.push({ op: "patch", type: op.type, object: o.patchObject(op.type, op.pk, op.changes) });
        else if (op.op === "put") {
          const pk = o.getObjectType(op.type).primaryKey;
          if (o.hasObject(op.type, op.object?.[pk])) fail("conflict", `${op.type} ${JSON.stringify(op.object[pk])} already exists`);
          out.push({ op: "put", type: op.type, object: o.putObject(op.type, op.object) });
        } else out.push({ op: "link", link: op.link, edge: o.link(op.link, op.source, op.target) });
      }
      return out;
    } catch (err) {
      o.objects = saved.objects;
      o.links = saved.links;
      o.revision++;
      throw err;
    }
  }

  /** Read surface for agents: rows the principal may see, with hidden columns removed. */
  query(principal, objectType, { where, limit } = {}) {
    checkPrincipal(principal);
    const rows = this.policies.filter(principal, objectType, this.ontology.listObjects(objectType, { where }));
    return Number.isSafeInteger(limit) && limit > 0 ? rows.slice(0, limit) : rows;
  }

  get(principal, objectType, pk) {
    checkPrincipal(principal);
    const row = this.ontology.getObject(objectType, pk);
    return row && this.policies.canSeeRow(principal, objectType, row) ? this.policies.redact(principal, objectType, row) : null;
  }
}

function summarize(op) {
  if (op.op === "patch") return { op: "patch", type: op.type, pk: op.pk, fields: Object.keys(op.changes).sort() };
  if (op.op === "put") return { op: "put", type: op.type, fields: Object.keys(op.object ?? {}).sort() };
  return { op: "link", link: op.link, source: String(op.source), target: String(op.target) };
}
