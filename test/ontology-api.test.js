// The ontology's HTTP/agent surface (src/ontology/http.js) and its persistence
// (src/ontology/service.js), in process, plus the routes through the real server.
import test, { describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { OntologyService, handleOntology, ontologyPrincipal, AuditLog } from "../src/ontology/index.js";
import { spawnServer } from "./helpers.mjs";

const fixedClock = () => {
  let t = Date.parse("2026-12-20T00:00:00Z");
  return () => new Date((t += 1000));
};

const PEOPLE = {
  owner: { kind: "staff", id: "owner", name: "Owner", role: "admin" },
  alice: { kind: "user", id: "u_alice", name: "Alice", role: "user" },
  bob: { kind: "user", id: "u_bob", name: "Bob", role: "user" },
  product: { kind: "product", id: "p1", slug: "x", name: "X" },
};

// Deterministic fixture written through the registry (the same validated write path the server uses).
function fill(o) {
  o.putObject("User", { id: "owner", role: "owner" });
  o.putObject("User", { id: "u_alice", role: "member" });
  o.putObject("User", { id: "u_bob", role: "member" });
  o.putObject("Model", { id: "m-smart", provider: "anthropic", name: "smart-1", tier: "smart" });
  o.putObject("Model", { id: "m-fast", provider: "google", name: "fast-1", tier: "fast" });
  o.putObject("Prompt", { id: "p1", text: "A todo app", userId: "u_alice" });
  o.putObject("Prompt", { id: "p2", text: "bob's tracker", userId: "u_bob" });
  const gens = [
    ["g1", "done", 100, "u_alice", "p1", "m-smart"],
    ["g2", "failed", 900, "u_alice", "p1", "m-fast"],
    ["g3", "done", 300, "u_bob", "p2", "m-fast"],
  ];
  for (const [id, status, latencyMs, userId, prompt, model] of gens) {
    o.putObject("Generation", { id, status, latencyMs, userId, ...(status === "failed" ? { error: "ENOENT /srv/secret" } : {}) });
    o.link("fromPrompt", id, prompt);
    o.link("usesModel", id, model);
  }
  o.putObject("Project", { id: "pr1", name: "Todo", ownerId: "u_alice" });
  o.putObject("Asset", { id: "a1", path: "index.html", status: "draft" });
  o.putObject("Asset", { id: "a2", path: "app.js", status: "archived" });
  o.link("producesAsset", "g1", "a1");
  o.link("producesAsset", "g1", "a2");
  o.link("containsAsset", "pr1", "a1");
}

/** A tiny server in front of handleOntology; the test picks the signed-in person with x-as. */
async function harness(service) {
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const who = PEOPLE[req.headers["x-as"]];
    const handled = await handleOntology(req, res, url, { service, principal: ontologyPrincipal(who) });
    if (!handled) res.writeHead(404).end();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const call = async (as, method, p, body) => {
    const r = await fetch(base + p, { method, headers: { "x-as": as, ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  };
  const raw = (as, method, p, body) => fetch(base + p, { method, headers: { "x-as": as, "content-type": "application/json" }, body });
  return { call, raw, close: () => new Promise((r) => srv.close(r)) };
}

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "conjure-onto-api-"));

test("ontologyPrincipal maps server principals to ontology roles", () => {
  assert.deepEqual(ontologyPrincipal(PEOPLE.owner), { id: "owner", role: "owner" });
  assert.deepEqual(ontologyPrincipal({ kind: "staff", id: "local", role: "admin" }), { id: "local", role: "owner" });
  assert.deepEqual(ontologyPrincipal({ kind: "staff", id: "s1", role: "admin" }), { id: "s1", role: "admin" });
  assert.deepEqual(ontologyPrincipal(PEOPLE.alice), { id: "u_alice", role: "member" });
  assert.deepEqual(ontologyPrincipal(PEOPLE.alice, { blocked: true }), { id: "u_alice", role: "member", blocked: true });
  assert.equal(ontologyPrincipal(PEOPLE.product), null);
  assert.equal(ontologyPrincipal({ kind: "staff", id: "s2", role: "viewer" }), null);
  assert.equal(ontologyPrincipal(null), null);
});

test("service seeds Conjure's domain into its data folder and keeps it across restarts", async () => {
  const dir = await tmp();
  const s = await new OntologyService({ dir, now: fixedClock() }).load();
  assert.deepEqual(s.ontology.listObjectTypes().map((t) => t.name).sort(), ["Asset", "Generation", "Model", "Project", "Prompt", "User"]);
  assert.ok(s.lineage.getNode("consumer:api/history"));
  for (const f of ["ontology.json", "lineage.json"]) await fs.access(path.join(dir, f));
  fill(s.ontology);
  const r = await s.runAction("archive_asset", { principal: { id: "owner", role: "owner" }, target: "a1", params: { reason: "old" } });
  assert.equal(r.outcome, "committed");
  await s.flush();
  const again = await new OntologyService({ dir }).load();
  assert.equal(again.ontology.getObject("Asset", "a1").status, "archived");
  assert.equal(again.ontology.listObjects("Generation").length, 3);
  assert.equal(again.actions.audit.length, 1);
  assert.equal(again.actions.audit.verify().ok, true);
  assert.equal(again.auditError, null);
});

describe("HTTP and agent routes", () => {
  let dir, service, h;
  before(async () => {
    dir = await tmp();
    service = await new OntologyService({ dir, now: fixedClock() }).load();
    fill(service.ontology);
    h = await harness(service);
  });
  after(() => h.close());

  test("schema lists types, links, metrics and only the actions the caller may run", async () => {
    const own = await h.call("owner", "GET", "/api/ontology");
    assert.equal(own.status, 200);
    assert.equal(own.body.objectTypes.length, 6);
    assert.equal(own.body.linkTypes.length, 4);
    assert.ok(own.body.metrics.some((m) => m.name === "generation_success_rate"));
    assert.deepEqual(own.body.actions.map((a) => a.name).sort(), ["archive_asset", "block_user", "cancel_generation", "publish_asset", "regenerate", "requeue_generation", "restore_asset", "unblock_user", "unpublish_asset"]);
    const mem = await h.call("alice", "GET", "/api/ontology");
    assert.deepEqual(mem.body.actions.map((a) => a.name), ["regenerate", "cancel_generation", "requeue_generation"]);
    assert.equal((await h.call("product", "GET", "/api/ontology")).status, 403);
    assert.equal((await h.call("owner", "GET", "/api/ontology/nope")).status, 404);
    assert.equal((await h.call("owner", "DELETE", "/api/ontology/objects/Asset")).status, 405);
  });

  test("search and get respect row and column policies", async () => {
    const all = await h.call("owner", "GET", `/api/ontology/objects/Generation?where=${encodeURIComponent(JSON.stringify({ status: "done" }))}&sort=latencyMs&order=desc`);
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.objects.map((g) => g.id), ["g3", "g1"]);
    const mine = await h.call("alice", "GET", "/api/ontology/objects/Generation");
    assert.deepEqual(mine.body.objects.map((g) => g.id), ["g1", "g2"]);
    assert.ok(mine.body.objects.every((g) => !("error" in g)), "members never see Generation.error");
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Generation/g2")).body.object.error, "ENOENT /srv/secret");
    // Someone else's row reads as missing, not as forbidden.
    const other = await h.call("alice", "GET", "/api/ontology/objects/Generation/g3");
    assert.equal(other.status, 404);
    // Filtering on a hidden column would leak it, so it is refused.
    const probe = await h.call("alice", "GET", `/api/ontology/objects/Generation?where=${encodeURIComponent(JSON.stringify({ error: "ENOENT /srv/secret" }))}`);
    assert.equal(probe.status, 403);
    assert.equal(probe.body.code, "forbidden");
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Generation?where=[1]")).status, 400);
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Generation?limit=-1")).status, 400);
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Ghost")).status, 404);
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Prompt?text=TODO")).body.objects[0].id, "p1");
  });

  test("neighbours, traversal and paths go over links with depth limits", async () => {
    const nb = await h.call("owner", "GET", "/api/ontology/objects/Generation/g1/neighbours?links=producesAsset&direction=out");
    assert.deepEqual(nb.body.neighbours.map((n) => n.object.id).sort(), ["a1", "a2"]);
    const tr = await h.call("owner", "GET", "/api/ontology/objects/Project/pr1/traverse?maxDepth=3&types=Model");
    assert.equal(tr.status, 200);
    assert.deepEqual(tr.body.nodes.map((n) => n.pk), ["m-smart"]);
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Project/pr1/traverse?maxDepth=99")).status, 400);
    // Alice can't walk through bob's generation to reach his prompt.
    const via = await h.call("alice", "GET", "/api/ontology/objects/Model/m-fast/traverse?maxDepth=2");
    assert.ok(!via.body.nodes.some((n) => n.pk === "g3" || n.pk === "p2"));
    const paths = await h.call("owner", "POST", "/api/ontology/paths", { from: { type: "Project", pk: "pr1" }, to: { type: "Model", pk: "m-smart" } });
    assert.equal(paths.status, 200);
    assert.equal(paths.body.paths[0].length, 3);
    assert.equal((await h.call("alice", "POST", "/api/ontology/paths", { from: { type: "Project", pk: "pr1" }, to: { type: "Model", pk: "m-smart" }, principal: { id: "owner", role: "owner" } })).status, 400);
  });

  test("search/traverse/paths reject out-of-range or malformed paging, order, direction and bounds", async () => {
    for (const qs of ["limit=0", "limit=abc", "limit=1.5", "offset=-1", "order=sideways", "limit=99999999"]) {
      assert.equal((await h.call("owner", "GET", `/api/ontology/objects/Generation?${qs}`)).status, 400, qs);
    }
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Generation?limit=1&offset=1")).status, 200);
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Generation/g1/neighbours?direction=sideways")).status, 400);
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Project/pr1/traverse?maxDepth=0")).status, 400);
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Project/pr1/traverse?limit=0")).status, 400);
    const ends = { from: { type: "Project", pk: "pr1" }, to: { type: "Model", pk: "m-smart" } };
    for (const bad of [{ maxPaths: 0 }, { maxPaths: 101 }, { maxDepth: 0 }, { maxDepth: 99 }, { direction: "up" }]) {
      assert.equal((await h.call("owner", "POST", "/api/ontology/paths", { ...ends, ...bad })).status, 400, JSON.stringify(bad));
    }
  });

  test("metrics aggregate over governed definitions, grouped by property or linked object", async () => {
    const rate = await h.call("owner", "GET", "/api/ontology/metrics/generation_success_rate");
    assert.equal(rate.status, 200);
    assert.equal(rate.body.value, 2 / 3);
    const byTier = await h.call("owner", "GET", "/api/ontology/metrics/generation_success_rate?groupByLink=usesModel.tier");
    const groups = Object.fromEntries(byTier.body.groups.map((g) => [g.key.tier ?? g.key["usesModel.tier"] ?? JSON.stringify(g.key), g.value]));
    assert.equal(Object.keys(groups).length, 2);
    assert.ok(Object.values(groups).includes(1) && Object.values(groups).includes(0.5));
    // Members' numbers cover only their own rows.
    assert.equal((await h.call("alice", "GET", "/api/ontology/metrics/generation_success_rate")).body.value, 0.5);
    assert.equal((await h.call("owner", "GET", "/api/ontology/metrics/no_such_metric")).status, 404);
  });

  test("lineage graph, field-level impact and upstream", async () => {
    const g = await h.call("alice", "GET", "/api/ontology/lineage");
    assert.ok(g.body.nodes.length > 10 && g.body.edges.length > 10);
    const imp = await h.call("owner", "GET", "/api/ontology/lineage/impact?type=Generation&field=status");
    assert.equal(imp.status, 200);
    assert.ok(imp.body.metrics.includes("metric:generation_success_rate"));
    const up = await h.call("owner", "GET", `/api/ontology/lineage/upstream?node=${encodeURIComponent("object:Generation")}`);
    assert.ok(up.body.upstream.some((n) => n.id === "source:workspace/conjure.json"));
    assert.equal((await h.call("owner", "GET", "/api/ontology/lineage/impact")).status, 400);
    assert.equal((await h.call("owner", "GET", "/api/ontology/lineage/impact?node=ghost")).status, 404);
    assert.equal((await h.call("owner", "GET", "/api/ontology/lineage/upstream?node=ghost")).status, 404);
    // maxDepth bounds the walk; malformed values are rejected rather than ignored
    const o = encodeURIComponent("object:Generation");
    const full = await h.call("owner", "GET", `/api/ontology/lineage/upstream?node=${o}`);
    const one = await h.call("owner", "GET", `/api/ontology/lineage/upstream?node=${o}&maxDepth=1`);
    assert.equal(one.status, 200);
    assert.ok(one.body.upstream.length >= 1 && one.body.upstream.every((x) => x.depth === 1));
    assert.ok(one.body.upstream.length <= full.body.upstream.length);
    assert.equal((await h.call("owner", "GET", `/api/ontology/lineage/upstream?node=${o}&maxDepth=abc`)).status, 400);
    assert.equal((await h.call("owner", "GET", `/api/ontology/lineage/impact?node=${o}&maxDepth=-1`)).status, 400);
  });

  test("actions: dry run changes nothing, commit persists, denials and failed checks are audited", async () => {
    const dry = await h.call("owner", "POST", "/api/ontology/actions/publish_asset", { target: "a1", params: { note: "ship" }, dryRun: true });
    assert.equal(dry.status, 200);
    assert.equal(dry.body.outcome, "dry_run");
    assert.equal(dry.body.plan[0].changes.status, "published");
    assert.equal(service.ontology.getObject("Asset", "a1").status, "draft");
    // a non-boolean dryRun must be rejected, never silently treated as a real commit
    const strDry = await h.call("owner", "POST", "/api/ontology/actions/publish_asset", { target: "a1", params: { note: "ship" }, dryRun: "true" });
    assert.equal(strDry.status, 400);
    assert.equal(service.ontology.getObject("Asset", "a1").status, "draft");

    const denied = await h.call("alice", "POST", "/api/ontology/actions/publish_asset", { target: "a1" });
    assert.equal(denied.status, 403);
    const pre = await h.call("owner", "POST", "/api/ontology/actions/archive_asset", { target: "a2" });
    assert.equal(pre.status, 409);
    assert.equal(pre.body.code, "precondition_failed");
    const bad = await h.call("owner", "POST", "/api/ontology/actions/publish_asset", { target: "a1", params: { note: 5 } });
    assert.equal(bad.status, 400);
    const spoof = await h.call("alice", "POST", "/api/ontology/actions/publish_asset", { target: "a1", principal: { id: "owner", role: "owner" } });
    assert.equal(spoof.status, 400);

    const done = await h.call("owner", "POST", "/api/ontology/actions/publish_asset", { target: "a1", params: { note: "ship" } });
    assert.equal(done.status, 201);
    assert.equal(done.body.outcome, "committed");
    // Alice may regenerate her own failed run, not bob's.
    assert.equal((await h.call("alice", "POST", "/api/ontology/actions/regenerate", { target: "g2" })).status, 201);
    assert.equal((await h.call("alice", "POST", "/api/ontology/actions/regenerate", { target: "g3" })).status, 404);
    await service.flush();

    const stored = JSON.parse(await fs.readFile(path.join(dir, "ontology.json"), "utf8"));
    assert.equal(stored.objects.Asset.find((a) => a.id === "a1").status, "published");
    assert.ok(stored.objects.Generation.some((g) => g.id === "g2-r1" && g.status === "queued"));
    const log = await AuditLog.load(path.join(dir, "audit.json"));
    assert.deepEqual(log.entries().map((e) => e.outcome), ["dry_run", "denied", "rejected", "rejected", "committed", "committed", "rejected"]);
    assert.equal(log.verify().ok, true);
  });

  test("audit: staff see every entry and the chain check, members only their own", async () => {
    const staff = await h.call("owner", "GET", "/api/ontology/audit");
    assert.equal(staff.body.verify.ok, true);
    assert.equal(staff.body.total, service.actions.audit.length);
    const mem = await h.call("alice", "GET", "/api/ontology/audit?actor=owner");
    assert.equal(mem.body.verify, undefined);
    assert.ok(mem.body.total > 0);
    assert.ok(mem.body.entries.every((e) => e.actor === "u_alice"));
  });

  test("metrics: groupByLink with extra dotted segments is rejected, not silently truncated", async () => {
    const bad = await h.call("owner", "GET", "/api/ontology/metrics/generation_success_rate?groupByLink=usesModel.tier.extra");
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, "invalid_query");
  });

  test("audit: limit=0 is rejected instead of returning the whole log; limit=1 returns the latest entry", async () => {
    const zero = await h.call("owner", "GET", "/api/ontology/audit?limit=0");
    assert.equal(zero.status, 400);
    assert.equal(zero.body.code, "invalid_query");
    const one = await h.call("owner", "GET", "/api/ontology/audit?limit=1");
    assert.equal(one.body.entries.length, 1);
  });

  test("request bodies: bad JSON, arrays, oversize, a smuggled principal and bad percent-escapes are 400, never 500", async () => {
    const before = (await h.call("owner", "GET", "/api/ontology/objects/Asset/a1")).body.object;
    const raw = async (p, body) => {
      const r = await h.raw("owner", "POST", p, body);
      return { status: r.status, body: await r.json() };
    };
    for (const body of ["{not json", "[1,2]", "null", JSON.stringify({ pad: "x".repeat(70 * 1024) })]) {
      const r = await raw("/api/ontology/actions/archive_asset", body);
      assert.equal(r.status, 400, body.slice(0, 20));
      assert.equal(r.body.code, "invalid_query");
    }
    const smuggled = await raw("/api/ontology/actions/archive_asset", JSON.stringify({ target: "a1", principal: { id: "owner", role: "owner" } }));
    assert.equal(smuggled.status, 400);
    const badDry = await raw("/api/ontology/actions/archive_asset", JSON.stringify({ target: "a1", dryRun: "yes" }));
    assert.equal(badDry.status, 400);
    const badTool = await raw("/api/ontology/tools/call", JSON.stringify({ name: 5 }));
    assert.equal(badTool.status, 400);
    const badPath = await h.call("owner", "GET", "/api/ontology/objects/Asset/%E0%A4%A");
    assert.equal(badPath.status, 400);
    assert.equal(badPath.body.code, "invalid_query");
    assert.deepEqual((await h.call("owner", "GET", "/api/ontology/objects/Asset/a1")).body.object, before);
  });

  test("agent tools: descriptors per role, calls run as the signed-in caller", async () => {
    const own = await h.call("owner", "GET", "/api/ontology/tools");
    const names = own.body.tools.map((t) => t.name);
    for (const n of ["ontology.search", "ontology.traverse", "ontology.metric", "ontology.action.archive_asset"]) assert.ok(names.includes(n), n);
    const mem = await h.call("alice", "GET", "/api/ontology/tools");
    assert.ok(!mem.body.tools.some((t) => t.name === "ontology.action.archive_asset"));

    const s = await h.call("alice", "POST", "/api/ontology/tools/call", { name: "ontology.search", input: { type: "Prompt" } });
    assert.equal(s.status, 200);
    assert.deepEqual(s.body.result.objects.map((p) => p.id), ["p1"]);
    const dry = await h.call("owner", "POST", "/api/ontology/tools/call", { name: "ontology.action.archive_asset", input: { target: "a1", dryRun: true } });
    assert.equal(dry.body.result.outcome, "dry_run");
    assert.equal(service.ontology.getObject("Asset", "a1").status, "published");
    // a non-boolean dryRun must be rejected, never silently treated as a real commit
    assert.equal((await h.call("owner", "POST", "/api/ontology/tools/call", { name: "ontology.action.archive_asset", input: { target: "a1", dryRun: "true" } })).status, 400);
    assert.equal(service.ontology.getObject("Asset", "a1").status, "published");
    for (const input of [{ target: "a1", principal: { id: "owner", role: "owner" } }, { target: "a1", sneaky: 1 }]) {
      assert.equal((await h.call("owner", "POST", "/api/ontology/tools/call", { name: "ontology.action.archive_asset", input })).status, 400);
    }
    assert.equal((await h.call("alice", "POST", "/api/ontology/tools/call", { name: "ontology.search", input: { type: "Prompt", principal: { id: "owner", role: "owner" } } })).status, 400);
    assert.equal((await h.call("alice", "POST", "/api/ontology/tools/call", { name: "ontology.action.archive_asset", input: { target: "a1" } })).status, 403);
    assert.equal((await h.call("owner", "POST", "/api/ontology/tools/call", { name: "ontology.nope", input: {} })).status, 404);
  });

  test("reingest: staff only, 404 without a build folder, prunes deleted builds", async () => {
    assert.equal((await h.call("alice", "POST", "/api/ontology/reingest")).status, 403);
    const none = await h.call("owner", "POST", "/api/ontology/reingest");
    assert.equal(none.status, 404);
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-onto-reingest-"));
    const space = "k_" + "c".repeat(24);
    await fs.mkdir(path.join(root, space, "one"), { recursive: true });
    await fs.writeFile(path.join(root, space, "one", "conjure.json"), JSON.stringify({ intent: "x", provider: "p", model: "m", files: [], verification: { ok: true } }));
    service.setIngestSource({ root });
    const first = await h.call("owner", "POST", "/api/ontology/reingest");
    assert.equal(first.status, 200);
    assert.equal(first.body.builds, 1);
    await fs.rm(path.join(root, space, "one"), { recursive: true });
    const second = await h.call("owner", "POST", "/api/ontology/reingest");
    assert.equal(second.body.pruned, 1);
    assert.equal((await h.call("owner", "GET", "/api/ontology/reingest")).status, 404);
    assert.equal((await h.call("alice", "GET", "/api/ontology/ingest")).status, 403);
    const st = await h.call("owner", "GET", "/api/ontology/ingest");
    assert.equal(st.status, 200);
    assert.equal(st.body.configured, true);
    assert.equal(st.body.last.pruned, 1);
    assert.match(st.body.last.at, /^\d{4}-\d\d-\d\dT/);
    await fs.rm(root, { recursive: true, force: true });
  });
});

test("a tampered stored audit log is kept as found and turns actions off; reads keep working", async () => {
  const dir = await tmp();
  const s = await new OntologyService({ dir, now: fixedClock() }).load();
  fill(s.ontology);
  await s.runAction("publish_asset", { principal: { id: "owner", role: "owner" }, target: "a1", params: {}, dryRun: true });
  await s.runAction("publish_asset", { principal: { id: "owner", role: "owner" }, target: "a1", params: {} });
  await s.flush();
  const file = path.join(dir, "audit.json");
  const data = JSON.parse(await fs.readFile(file, "utf8"));
  data.entries[0].actor = "someone-else";
  const tampered = JSON.stringify(data);
  await fs.writeFile(file, tampered);

  const again = await new OntologyService({ dir }).load();
  assert.match(again.auditError, /entry 1/);
  const h = await harness(again);
  try {
    const r = await h.call("owner", "POST", "/api/ontology/actions/archive_asset", { target: "a1" });
    assert.equal(r.status, 503);
    assert.equal(r.body.code, "audit_unavailable");
    assert.equal((await h.call("owner", "GET", "/api/ontology/objects/Asset/a1")).body.object.status, "published");
    const audit = await h.call("owner", "GET", "/api/ontology/audit");
    assert.equal(audit.body.verify.ok, false);
    assert.equal((await h.call("owner", "GET", "/api/ontology")).body.audit.ok, false);
  } finally {
    await h.close();
  }
  await again.flush();
  assert.equal(await fs.readFile(file, "utf8"), tampered, "the evidence is never overwritten");
});

describe("through the real server", () => {
  let s, data;
  before(async () => {
    const out = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-onto-srv-"));
    data = `${out}-data`;
    s = await spawnServer({ CONJURE_OUT: out, CONJURE_DATA: data });
  });
  after(() => s?.stop());

  test("the local admin reads the schema, gets tools and is told what's missing", async () => {
    const r = await fetch(`${s.base}/api/ontology`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const body = await r.json();
    assert.equal(body.objectTypes.length, 6);
    assert.ok(body.actions.some((a) => a.name === "publish_asset"));
    const tools = await (await fetch(`${s.base}/api/ontology/tools`)).json();
    assert.ok(tools.tools.some((t) => t.name === "ontology.action.regenerate"));
    const missing = await fetch(`${s.base}/api/ontology/actions/archive_asset`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ target: "nope", dryRun: true }) });
    assert.equal(missing.status, 404);
    const empty = await (await fetch(`${s.base}/api/ontology/metrics/generation_count`)).json();
    assert.equal(empty.value, 0);
    await fs.access(path.join(data, "ontology", "ontology.json"));
    // The server's own checks still apply: a non-JSON POST is refused before the ontology sees it.
    const plain = await fetch(`${s.base}/api/ontology/paths`, { method: "POST", headers: { "content-type": "text/plain" }, body: "{}" });
    assert.equal(plain.status, 415);
  });
});
