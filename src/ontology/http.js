// HTTP and agent surface for the ontology, mounted by src/server.js under /api/ontology.
// The caller's identity comes from the server's own sign-in (session cookie or owner token);
// nothing in a query string or body can name a different principal.
//
//   GET  /api/ontology                                  schema: object/link types, metrics, actions you may run
//   GET  /api/ontology/tools                            MCP-style tool descriptors (read tools + your actions)
//   POST /api/ontology/tools/call     {name, input}     call one tool
//   GET  /api/ontology/objects/:type  ?where=&text=&sort=&order=&limit=&offset=
//   GET  /api/ontology/objects/:type/:pk
//   GET  /api/ontology/objects/:type/:pk/neighbours     ?links=a,b&direction=
//   GET  /api/ontology/objects/:type/:pk/traverse       ?links=&direction=&types=&maxDepth=&limit=
//   POST /api/ontology/paths          {from, to, links?, direction?, maxDepth?, maxPaths?}
//   GET  /api/ontology/metrics/:name  ?where=&groupBy=a,b&groupByLink=link[.property]
//   GET  /api/ontology/lineage                          the whole graph
//   GET  /api/ontology/lineage/impact ?node= | ?type=&field=  [&maxDepth=]
//   GET  /api/ontology/lineage/upstream ?node=          [&maxDepth=]
//   POST /api/ontology/actions/:name  {target, params?, dryRun?}
//   GET  /api/ontology/ingest                           staff only: counts from the last ingest (loaded, skipped, pruned)
//   POST /api/ontology/reingest                         staff only: re-scan builds, prune deleted ones
//   GET  /api/ontology/audit          ?action=&actor=&outcome=&target=  (members see their own entries)
import { OntologyError } from "./registry.js";

const STATUS = {
  not_found: 404,
  forbidden: 403,
  unauthenticated: 401,
  precondition_failed: 409,
  conflict: 409,
  duplicate: 409,
  audit_unavailable: 503,
};
const BODY_LIMIT = 64 * 1024;

/**
 * The ontology principal for a server principal, or null for callers that may not use it.
 * The owner (and the local, no-sign-in admin) is "owner", other staff admins are "admin",
 * signed-in people are "member". Product keys never reach /api.
 */
export function ontologyPrincipal(who, { blocked = false } = {}) {
  if (!who || typeof who.id !== "string") return null;
  let role;
  if (who.kind === "staff") role = who.id === "owner" || who.id === "local" ? "owner" : who.role === "admin" ? "admin" : null;
  else if (who.kind === "user") role = "member";
  if (!role) return null;
  return { id: who.id, role, ...(blocked ? { blocked: true } : {}) };
}

const send = (res, status, data) => res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(data));

async function readBody(req) {
  const chunks = [];
  let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > BODY_LIMIT) throw new OntologyError("invalid_query", "body too large");
    chunks.push(c);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new OntologyError("invalid_query", "invalid JSON");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new OntologyError("invalid_query", "body must be a JSON object");
  return body;
}

function jsonParam(q, name) {
  const v = q.get(name);
  if (v === null || v === "") return undefined;
  try {
    const parsed = JSON.parse(v);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new OntologyError("invalid_query", `${name} must be a JSON object`);
  }
}

function intParam(q, name) {
  const v = q.get(name);
  if (v === null || v === "") return undefined;
  if (!/^\d{1,9}$/.test(v)) throw new OntologyError("invalid_query", `${name} must be a whole number`);
  return Number(v);
}

const listParam = (q, name) => {
  const v = q.get(name);
  return v ? v.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
};
const strParam = (q, name) => q.get(name) ?? undefined;

function decode(seg) {
  try {
    return decodeURIComponent(seg);
  } catch {
    throw new OntologyError("invalid_query", "bad path");
  }
}

/**
 * Answer one /api/ontology request. Returns true when the path was an ontology route.
 * @param {{ service: import("./service.js").OntologyService, principal: object|null }} ctx
 */
export async function handleOntology(req, res, url, { service, principal }) {
  const p = url.pathname;
  if (p !== "/api/ontology" && !p.startsWith("/api/ontology/")) return false;
  if (!principal) {
    send(res, 403, { error: "this account can't use the ontology", code: "forbidden" });
    return true;
  }
  try {
    const out = await route(req, url, service, principal);
    if (out === undefined) send(res, 404, { error: "not found", code: "not_found" });
    else send(res, out.status ?? 200, out.body);
  } catch (err) {
    if (!(err instanceof OntologyError)) throw err;
    send(res, STATUS[err.code] ?? 400, { error: err.message, code: err.code });
  }
  return true;
}

const ok = (body, status = 200) => ({ status, body });

async function route(req, url, service, principal) {
  const q = url.searchParams;
  const parts = url.pathname.split("/").slice(3).map(decode); // after "", "api", "ontology"
  const GET = req.method === "GET";
  const POST = req.method === "POST";
  const [head, a, b, c] = parts;
  const n = parts.length;

  if (n === 0 && GET) return ok(service.schema(principal));
  if (head === "tools" && n === 1 && GET) return ok({ tools: service.tools(principal) });
  if (head === "tools" && a === "call" && n === 2 && POST) {
    const body = await readBody(req);
    if (typeof body.name !== "string") throw new OntologyError("invalid_query", "name must be a tool name");
    return ok({ name: body.name, result: await service.callTool(body.name, body.input ?? {}, principal) });
  }

  if (head === "objects" && GET) {
    if (n === 2) {
      return ok(service.query.search(a, {
        where: jsonParam(q, "where"), text: strParam(q, "text"), sort: strParam(q, "sort"), order: strParam(q, "order"),
        limit: intParam(q, "limit"), offset: intParam(q, "offset"), principal,
      }));
    }
    if (n === 3) {
      if (!service.ontology.getObjectType(a)) throw new OntologyError("not_found", `object type ${JSON.stringify(a)} is not registered`);
      const row = service.actions.get(principal, a, b);
      if (!row) throw new OntologyError("not_found", `${a} ${JSON.stringify(b)} does not exist`);
      return ok({ type: a, object: row });
    }
    if (n === 4 && c === "neighbours") {
      return ok({ type: a, pk: b, neighbours: service.query.neighbours(a, b, { links: listParam(q, "links"), direction: strParam(q, "direction"), principal }) });
    }
    if (n === 4 && c === "traverse") {
      return ok(service.query.traverse(a, b, {
        links: listParam(q, "links"), direction: strParam(q, "direction"), types: listParam(q, "types"),
        maxDepth: intParam(q, "maxDepth"), limit: intParam(q, "limit"), principal,
      }));
    }
    return undefined;
  }

  if (head === "paths" && n === 1 && POST) {
    const body = await readBody(req);
    if (Object.prototype.hasOwnProperty.call(body, "principal")) throw new OntologyError("invalid_query", "principal cannot be passed in the body");
    const { from, to, links, direction, maxDepth, maxPaths } = body;
    return ok({ paths: service.query.paths(from, to, { links, direction, maxDepth, maxPaths, principal }) });
  }

  if (head === "metrics" && n === 2 && GET) {
    const gl = strParam(q, "groupByLink");
    let groupByLink;
    if (gl) {
      const segs = gl.split(".");
      if (segs.length > 2) throw new OntologyError("invalid_query", "groupByLink must be link or link.property");
      const [link, property] = segs;
      groupByLink = property ? { link, property } : { link };
    }
    const groupBy = listParam(q, "groupBy");
    return ok(service.query.aggregate(a, { where: jsonParam(q, "where"), groupBy: groupBy?.length === 1 ? groupBy[0] : groupBy, groupByLink, principal }));
  }

  if (head === "lineage" && GET) {
    const maxDepth = intParam(q, "maxDepth");
    if (n === 1) return ok({ nodes: service.lineage.listNodes(), edges: service.lineage.listEdges() });
    const node = () => {
      const id = q.get("node");
      if (id) return id;
      const type = q.get("type");
      const field = q.get("field");
      if (type && field) return `field:${type}.${field}`;
      if (type) return `object:${type}`;
      throw new OntologyError("invalid_query", "give node, or type (and field)");
    };
    if (n === 2 && a === "impact") return ok(service.lineage.impactOf(node(), { maxDepth }));
    if (n === 2 && a === "upstream") {
      const id = node();
      return ok({ root: service.lineage.getNode(id) ?? null, upstream: service.lineage.upstream(id, { maxDepth }) });
    }
    return undefined;
  }

  if (head === "actions" && n === 2 && POST) {
    const body = await readBody(req);
    if (Object.prototype.hasOwnProperty.call(body, "principal")) throw new OntologyError("invalid_query", "principal cannot be passed in the body");
    if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") throw new OntologyError("invalid_query", "dryRun must be true or false");
    const out = await service.runAction(a, { principal, target: body.target, params: body.params, dryRun: body.dryRun === true });
    return ok(out, out.outcome === "committed" ? 201 : 200);
  }

  if (head === "ingest" && n === 1 && GET) {
    if (principal.role !== "owner" && principal.role !== "admin") throw new OntologyError("forbidden", "only staff can see ingest status");
    return ok(service.ingestStatus());
  }

  if (head === "reingest" && n === 1 && POST) {
    if (principal.role !== "owner" && principal.role !== "admin") throw new OntologyError("forbidden", "only staff can re-ingest builds");
    return ok(await service.reingest());
  }

  if (head === "audit" && n === 1 && GET) {
    const staff = principal.role === "owner" || principal.role === "admin";
    const filter = { action: strParam(q, "action"), actor: staff ? strParam(q, "actor") : principal.id, outcome: strParam(q, "outcome"), target: strParam(q, "target") };
    const entries = service.actions.audit.entries(filter);
    const asked = intParam(q, "limit");
    if (asked !== undefined && asked < 1) throw new OntologyError("invalid_query", "limit must be at least 1");
    const limit = Math.min(asked ?? 200, 1000);
    return ok({
      verify: staff ? { ...service.actions.audit.verify(), ...(service.auditError ? { ok: false, stored: service.auditError } : {}) } : undefined,
      total: entries.length,
      entries: entries.slice(-limit),
    });
  }
  if (["objects", "metrics", "lineage", "audit", "tools"].includes(head) || n === 0) {
    if (!GET && !(head === "tools" && POST)) return { status: 405, body: { error: "method not allowed", code: "method_not_allowed" } };
  }
  return undefined;
}
