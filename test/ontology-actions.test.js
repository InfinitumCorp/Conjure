import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  Ontology,
  OntologyError,
  ActionRegistry,
  AuditLog,
  PolicySet,
  canonicalJSON,
  seedConjureOntology,
  seedConjureActions,
} from "../src/ontology/index.js";

const fixedClock = () => {
  let t = Date.parse("2026-12-20T00:00:00Z");
  return () => new Date((t += 1000));
};
const code = (c) => (e) => e instanceof OntologyError && e.code === c;

const owner = { id: "u-owner", role: "owner" };
const alice = { id: "u-alice", role: "member" };
const bob = { id: "u-bob", role: "member" };

function world() {
  const o = seedConjureOntology(new Ontology({ now: fixedClock() }));
  for (const u of [owner, alice, bob]) o.putObject("User", { id: u.id, role: u.role });
  o.putObject("Model", { id: "m-smart", provider: "anthropic", name: "smart-1", tier: "smart" });
  o.putObject("Model", { id: "m-fast", provider: "google", name: "fast-1", tier: "fast" });
  o.putObject("Prompt", { id: "p1", text: "a todo app", userId: alice.id });
  o.putObject("Generation", { id: "g1", status: "failed", latencyMs: 900, userId: alice.id, error: "ENOENT /srv/secret/path" });
  o.putObject("Generation", { id: "g2", status: "running", userId: bob.id });
  o.link("fromPrompt", "g1", "p1");
  o.link("usesModel", "g1", "m-smart");
  o.putObject("Project", { id: "pr1", name: "Todo", ownerId: alice.id });
  o.putObject("Asset", { id: "a1", path: "index.html", status: "draft" });
  o.putObject("Asset", { id: "a2", path: "old.zip", status: "archived", archivedAt: "2026-12-01T00:00:00.000Z" });
  o.link("producesAsset", "g1", "a1");
  o.link("containsAsset", "pr1", "a1");
  return { o, actions: seedConjureActions(o) };
}

test("action types are validated on registration", () => {
  const o = seedConjureOntology();
  const r = new ActionRegistry({ ontology: o });
  assert.throws(() => r.register({ name: "Bad Name", objectType: "Asset", set: { status: "draft" } }), code("invalid_action"));
  assert.throws(() => r.register({ name: "x", objectType: "Nope", set: { status: "draft" } }), code("invalid_action"));
  assert.throws(() => r.register({ name: "x", objectType: "Asset", set: { nope: 1 } }), code("invalid_action"));
  assert.throws(() => r.register({ name: "x", objectType: "Asset", set: { id: "other" } }), code("invalid_action"));
  assert.throws(() => r.register({ name: "x", objectType: "Asset" }), code("invalid_action"));
  assert.throws(() => r.register({ name: "x", objectType: "Asset", set: { status: "draft" }, parameters: { n: "float" } }), code("invalid_action"));
  assert.throws(() => r.register({ name: "x", objectType: "Asset", set: { status: "draft" }, preconditions: [{ where: { ghost: 1 } }] }), code("invalid_action"));
  assert.throws(() => r.register({ name: "x", objectType: "Asset", set: { status: "draft" }, roles: [] }), code("invalid_policy"));
  r.register({ name: "x", objectType: "Asset", set: { status: "draft" } });
  assert.throws(() => r.register({ name: "x", objectType: "Asset", set: { status: "draft" } }), code("duplicate"));
});

test("Conjure seeds regenerate, publish_asset and archive_asset with MCP-style tool descriptors", () => {
  const { actions } = world();
  assert.deepEqual(actions.list().map((a) => a.name), ["regenerate", "publish_asset", "archive_asset", "restore_asset", "unpublish_asset", "cancel_generation", "requeue_generation", "block_user", "unblock_user"]);
  assert.deepEqual(actions.list(alice).map((a) => a.name), ["regenerate", "cancel_generation", "requeue_generation"]);
  const tools = actions.toolDescriptors(owner);
  const archive = tools.find((t) => t.name === "ontology.action.archive_asset");
  assert.equal(archive.inputSchema.type, "object");
  assert.deepEqual(archive.inputSchema.required, ["target"]);
  assert.equal(archive.inputSchema.properties.params.properties.reason.maxLength, 500);
  assert.equal(archive.inputSchema.properties.dryRun.type, "boolean");
});

test("typed parameters are checked and unknown ones refused", () => {
  const { actions } = world();
  assert.throws(() => actions.run("archive_asset", { principal: owner, target: "a1", params: { reason: 5 } }), code("invalid_params"));
  assert.throws(() => actions.run("archive_asset", { principal: owner, target: "a1", params: { reason: "x".repeat(501) } }), code("invalid_params"));
  assert.throws(() => actions.run("archive_asset", { principal: owner, target: "a1", params: { force: true } }), code("invalid_params"));
  assert.throws(() => actions.run("archive_asset", { principal: owner, target: "a1", params: "nope" }), code("invalid_params"));
  assert.throws(() => actions.run("archive_asset", { principal: owner }), code("invalid_params"));
  const r = new ActionRegistry({ ontology: seedConjureOntology() });
  r.ontology.putObject("Asset", { id: "a", path: "x", status: "draft" });
  r.register({ name: "rate", objectType: "Asset", set: { bytes: "$param.n" }, parameters: { n: { type: "integer", required: true, min: 0, max: 10 }, kind: { type: "enum", values: ["a", "b"] } } });
  assert.throws(() => r.run("rate", { principal: owner, target: "a" }), code("invalid_params"));
  assert.throws(() => r.run("rate", { principal: owner, target: "a", params: { n: 1.5 } }), code("invalid_params"));
  assert.throws(() => r.run("rate", { principal: owner, target: "a", params: { n: 11 } }), code("invalid_params"));
  assert.throws(() => r.run("rate", { principal: owner, target: "a", params: { n: 1, kind: "c" } }), code("invalid_params"));
  assert.equal(r.run("rate", { principal: owner, target: "a", params: { n: 7, kind: "a" } }).result[0].object.bytes, 7);
});

test("RBAC: a member may not publish or archive; a blocked principal may do nothing", () => {
  const { o, actions } = world();
  assert.throws(() => actions.run("archive_asset", { principal: alice, target: "a1" }), code("forbidden"));
  assert.throws(() => actions.run("publish_asset", { principal: alice, target: "a1", dryRun: true }), code("forbidden"));
  assert.throws(() => actions.run("archive_asset", { principal: { ...owner, blocked: true }, target: "a1" }), code("forbidden"));
  assert.throws(() => actions.run("archive_asset", { principal: { role: "owner" }, target: "a1" }), code("unauthenticated"));
  for (const blocked of ["true", 1, null]) assert.throws(() => actions.run("archive_asset", { principal: { ...owner, blocked }, target: "a1" }), code("unauthenticated"));
  assert.equal(o.getObject("Asset", "a1").status, "draft");
  const denied = actions.audit.entries({ outcome: "denied" });
  assert.equal(denied.length, 7);
  assert.equal(denied[0].actor, alice.id);
  assert.equal(denied[0].code, "forbidden");
});

test("row policy (ABAC): a member can only regenerate and read their own generations", () => {
  const { actions } = world();
  // bob cannot see alice's generation, so it is reported as missing rather than forbidden
  assert.throws(() => actions.run("regenerate", { principal: bob, target: "g1" }), code("not_found"));
  assert.deepEqual(actions.query(bob, "Generation").map((g) => g.id), ["g2"]);
  assert.deepEqual(actions.query(alice, "Generation").map((g) => g.id), ["g1"]);
  assert.equal(actions.get(bob, "Generation", "g1"), null);
  assert.deepEqual(actions.query(owner, "Generation").map((g) => g.id).sort(), ["g1", "g2"]);
  assert.deepEqual(actions.query(alice, "User").map((u) => u.id), [alice.id]);
});

test("column policy: members never read Generation.error, and may not write columns they cannot read", () => {
  const { actions } = world();
  const mine = actions.get(alice, "Generation", "g1");
  assert.equal(mine.status, "failed");
  assert.equal("error" in mine, false);
  assert.equal(actions.get(owner, "Generation", "g1").error, "ENOENT /srv/secret/path");
  const r = new ActionRegistry({ ontology: actions.ontology, policies: actions.policies });
  r.register({ name: "clear_error", objectType: "Generation", roles: "*", set: { error: null } });
  assert.throws(() => r.run("clear_error", { principal: alice, target: "g1" }), code("forbidden"));
  assert.equal(r.run("clear_error", { principal: owner, target: "g1" }).outcome, "committed");
});

test("policy rules fail closed when a principal reference does not resolve", () => {
  const p = new PolicySet({ rows: [{ objectType: "Prompt", roles: "*", where: { userId: "$principal.attributes.team" } }] });
  assert.equal(p.canSeeRow({ id: "x", role: "member" }, "Prompt", { userId: undefined }), false);
  assert.equal(p.canSeeRow({ id: "x", role: "member", attributes: { team: "t1" } }, "Prompt", { userId: "t1" }), true);
  const d = new PolicySet({ rows: [{ objectType: "Asset", roles: "*" }, { objectType: "Asset", effect: "deny", roles: ["member"], where: { status: "draft" } }] });
  assert.equal(d.canSeeRow(alice, "Asset", { status: "draft" }), false);
  assert.equal(d.canSeeRow(alice, "Asset", { status: "published" }), true);
  assert.equal(d.canSeeRow(owner, "Asset", { status: "draft" }), true);
  assert.throws(() => new PolicySet({ rows: [{ objectType: "Asset", effect: "maybe" }] }), code("invalid_policy"));
  assert.throws(() => new PolicySet({ rows: [{ objectType: "Asset", effect: null }] }), code("invalid_policy"));
  assert.deepEqual(PolicySet.fromJSON(JSON.parse(JSON.stringify(d.toJSON()))).toJSON(), d.toJSON());
});

test("preconditions: archiving an archived asset and regenerating a running generation are rejected", () => {
  const { actions } = world();
  assert.throws(() => actions.run("archive_asset", { principal: owner, target: "a2" }), code("precondition_failed"));
  assert.throws(() => actions.run("regenerate", { principal: owner, target: "g2" }), code("precondition_failed"));
  assert.throws(() => actions.run("regenerate", { principal: alice, target: "g1", params: { modelId: "m-ghost" } }), code("precondition_failed"));
  assert.throws(() => actions.run("archive_asset", { principal: owner, target: "a-ghost" }), code("not_found"));
  assert.throws(() => actions.run("no_such_action", { principal: owner, target: "a1" }), code("not_found"));
  assert.equal(actions.audit.entries({ outcome: "rejected" }).length, 5);
});

test("publish_asset dry run returns the planned change and commits nothing", () => {
  const { o, actions } = world();
  const before = JSON.stringify(o.toJSON());
  const r = actions.run("publish_asset", { principal: owner, target: "a1", params: { note: "ship it" }, dryRun: true });
  assert.equal(r.outcome, "dry_run");
  assert.equal(r.result, null);
  assert.equal(r.plan.length, 1);
  assert.equal(r.plan[0].op, "patch");
  assert.equal(r.plan[0].changes.status, "published");
  assert.equal(typeof r.plan[0].changes.publishedAt, "string");
  assert.deepEqual(r.plan[0].before, { status: "draft", publishedAt: null });
  assert.equal(JSON.stringify(o.toJSON()), before);
  assert.equal(r.audit.outcome, "dry_run");
  assert.deepEqual(r.audit.plan, [{ op: "patch", type: "Asset", pk: "a1", fields: ["publishedAt", "status"] }]);
  assert.deepEqual(r.audit.params, { note: "ship it" });
  const done = actions.run("publish_asset", { principal: owner, target: "a1" });
  assert.equal(done.outcome, "committed");
  assert.equal(o.getObject("Asset", "a1").status, "published");
});

test("archive_asset commits and stamps archivedAt", () => {
  const { o, actions } = world();
  const r = actions.run("archive_asset", { principal: owner, target: "a1", params: { reason: "superseded" } });
  assert.equal(r.outcome, "committed");
  const a = o.getObject("Asset", "a1");
  assert.equal(a.status, "archived");
  assert.equal(a.archivedAt, r.audit.at);
});

test("regenerate queues a new generation linked to the same prompt and chosen model", () => {
  const { o, actions } = world();
  const dry = actions.run("regenerate", { principal: alice, target: "g1", params: { modelId: "m-fast" }, dryRun: true });
  assert.deepEqual(dry.plan.map((p) => p.op), ["put", "link", "link"]);
  assert.equal(o.hasObject("Generation", "g1-r1"), false);
  const r = actions.run("regenerate", { principal: alice, target: "g1", params: { modelId: "m-fast" } });
  const g = o.getObject("Generation", "g1-r1");
  assert.equal(g.status, "queued");
  assert.equal(g.userId, alice.id);
  assert.equal(o.linked("fromPrompt", "Generation", "g1-r1")[0].object.id, "p1");
  assert.equal(o.linked("usesModel", "Generation", "g1-r1")[0].object.id, "m-fast");
  assert.equal(r.result.length, 3);
  // second regenerate gets the next id and keeps the original model by default
  o.patchObject("Generation", "g1-r1", { status: "done" });
  actions.run("regenerate", { principal: owner, target: "g1" });
  assert.equal(o.linked("usesModel", "Generation", "g1-r2")[0].object.id, "m-smart");
  assert.deepEqual(actions.query(alice, "Generation").map((x) => x.id).sort(), ["g1", "g1-r1"]);
});

test("a plan that fails halfway is rolled back completely", () => {
  const o = seedConjureOntology(new Ontology({ now: fixedClock() }));
  o.putObject("Generation", { id: "g", status: "done" });
  o.putObject("Prompt", { id: "p", text: "x" });
  const r = new ActionRegistry({ ontology: o });
  r.register({
    name: "broken",
    objectType: "Generation",
    set: { verified: true },
    plan: () => [{ op: "put", type: "Generation", object: { id: "new", status: "queued" } }, { op: "link", link: "fromPrompt", source: "new", target: "p" }, { op: "link", link: "fromPrompt", source: "new", target: "missing" }],
  });
  const before = JSON.stringify(o.toJSON());
  assert.throws(() => r.run("broken", { principal: owner, target: "g" }), code("not_found"));
  assert.equal(JSON.stringify(o.toJSON()), before);
  assert.equal(r.audit.entries().at(-1).outcome, "failed");
  r.register({ name: "dup", objectType: "Generation", plan: () => [{ op: "put", type: "Generation", object: { id: "g", status: "queued" } }] });
  assert.throws(() => r.run("dup", { principal: owner, target: "g" }), code("conflict"));
  assert.equal(o.getObject("Generation", "g").status, "done");
});

test("the audit log is hash-chained, frozen and append-only", () => {
  const { actions } = world();
  actions.run("publish_asset", { principal: owner, target: "a1", dryRun: true });
  assert.throws(() => actions.run("archive_asset", { principal: alice, target: "a1" }));
  actions.run("archive_asset", { principal: owner, target: "a1" });
  const log = actions.audit;
  assert.equal(log.length, 3);
  const list = log.entries();
  assert.deepEqual(list.map((e) => e.seq), [1, 2, 3]);
  assert.equal(list[0].prevHash, "0".repeat(64));
  assert.equal(list[1].prevHash, list[0].hash);
  assert.equal(list[2].prevHash, list[1].hash);
  assert.equal(log.head, list[2].hash);
  assert.deepEqual(log.verify(), { ok: true, length: 3, head: list[2].hash });
  // changing a returned copy does not change the log
  list[0].outcome = "committed";
  assert.equal(log.entries()[0].outcome, "dry_run");
  assert.equal(typeof log.entries, "function");
  assert.equal(log.remove, undefined);
  assert.equal(log.clear, undefined);
  assert.deepEqual(log.entries({ actor: alice.id }).map((e) => e.outcome), ["denied"]);
});

test("tampering with a saved audit log is detected on load", async () => {
  const { actions } = world();
  actions.run("publish_asset", { principal: owner, target: "a1" });
  actions.run("archive_asset", { principal: owner, target: "a1" });
  actions.run("regenerate", { principal: alice, target: "g1" });
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-audit-"));
  try {
    const file = path.join(dir, "audit.json");
    await actions.audit.save(file);
    const back = await AuditLog.load(file);
    assert.deepEqual(back.entries(), actions.audit.entries());
    assert.equal(back.verify().ok, true);
    // appending after a reload continues the same chain
    back.append({ action: "note", actor: "system", outcome: "committed" });
    assert.equal(back.entries()[3].prevHash, actions.audit.head);
    assert.equal(back.verify().ok, true);

    const raw = JSON.parse(await fs.readFile(file, "utf8"));
    const edited = structuredClone(raw);
    edited.entries[1].actor = "someone-else";
    assert.throws(() => AuditLog.fromJSON(edited), (e) => e.code === "audit_tampered" && /entry 2/.test(e.message));
    const dropped = structuredClone(raw);
    dropped.entries.splice(1, 1);
    assert.throws(() => AuditLog.fromJSON(dropped), code("audit_tampered"));
    const swapped = structuredClone(raw);
    [swapped.entries[0], swapped.entries[1]] = [swapped.entries[1], swapped.entries[0]];
    assert.throws(() => AuditLog.fromJSON(swapped), code("audit_tampered"));
    // a forged entry with a recomputed hash still breaks the next link
    const forged = structuredClone(raw);
    forged.entries[0].outcome = "denied";
    const { hash, ...body } = forged.entries[0];
    const crypto = await import("node:crypto");
    forged.entries[0].hash = crypto.createHash("sha256").update(canonicalJSON(body)).digest("hex");
    assert.notEqual(forged.entries[0].hash, hash);
    assert.throws(() => AuditLog.fromJSON(forged), (e) => e.code === "audit_tampered" && /entry 2/.test(e.message));
    assert.throws(() => AuditLog.fromJSON({ format: "other", entries: [] }), code("invalid_snapshot"));
    const stat = await fs.stat(file);
    if (process.platform !== "win32") assert.equal(stat.mode & 0o777, 0o600);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("canonicalJSON sorts keys so equal entries hash the same", () => {
  assert.equal(canonicalJSON({ b: 1, a: [{ d: 2, c: null }], e: undefined }), '{"a":[{"c":null,"d":2}],"b":1}');
});

test("run() rejects a non-boolean dryRun without committing", () => {
  const { o, actions } = world();
  for (const dryRun of ["true", 1, null, {}]) {
    assert.throws(() => actions.run("archive_asset", { principal: owner, target: "a1", dryRun }), code("invalid_params"));
  }
  assert.equal(o.getObject("Asset", "a1").status, "draft");
});

test("restore_asset returns an archived asset to draft, and only owners/admins may", () => {
  const { o, actions } = world();
  assert.throws(() => actions.run("restore_asset", { principal: owner, target: "a1" }), code("precondition_failed"));
  assert.throws(() => actions.run("restore_asset", { principal: alice, target: "a2" }), code("forbidden"));
  actions.run("restore_asset", { principal: owner, target: "a2", dryRun: true });
  assert.equal(o.getObject("Asset", "a2").status, "archived");
  actions.run("restore_asset", { principal: owner, target: "a2" });
  const a = o.getObject("Asset", "a2");
  assert.equal(a.status, "draft");
  assert.equal(a.archivedAt, null);
});

test("unpublish_asset returns a published asset to draft, and only owners/admins may", () => {
  const { o, actions } = world();
  assert.throws(() => actions.run("unpublish_asset", { principal: owner, target: "a1" }), code("precondition_failed"));
  actions.run("publish_asset", { principal: owner, target: "a1" });
  assert.throws(() => actions.run("unpublish_asset", { principal: alice, target: "a1" }), code("forbidden"));
  actions.run("unpublish_asset", { principal: owner, target: "a1", dryRun: true });
  assert.equal(o.getObject("Asset", "a1").status, "published");
  actions.run("unpublish_asset", { principal: owner, target: "a1" });
  const a = o.getObject("Asset", "a1");
  assert.equal(a.status, "draft");
  assert.equal(a.publishedAt, null);
});

test("cancel_generation cancels only queued or running generations", () => {
  const { o, actions } = world();
  const g = o.listObjects("Generation").find((x) => ["queued", "running"].includes(x.status));
  if (!g) {
    const any = o.listObjects("Generation")[0];
    assert.throws(() => actions.run("cancel_generation", { principal: owner, target: any.id }), code("precondition_failed"));
    return;
  }
  actions.run("cancel_generation", { principal: owner, target: g.id, dryRun: true });
  assert.equal(o.getObject("Generation", g.id).status, g.status);
  actions.run("cancel_generation", { principal: owner, target: g.id });
  assert.equal(o.getObject("Generation", g.id).status, "cancelled");
});

test("requeue_generation requeues only failed or cancelled generations and clears results", () => {
  const { o, actions } = world();
  const bad = o.listObjects("Generation").find((x) => x.status === "done");
  if (bad) assert.throws(() => actions.run("requeue_generation", { principal: owner, target: bad.id }), code("precondition_failed"));
  const g = o.listObjects("Generation").find((x) => ["failed", "cancelled"].includes(x.status));
  assert.ok(g, "fixture has a failed generation");
  actions.run("requeue_generation", { principal: owner, target: g.id, dryRun: true });
  assert.equal(o.getObject("Generation", g.id).status, g.status);
  actions.run("requeue_generation", { principal: owner, target: g.id });
  const after = o.getObject("Generation", g.id);
  assert.equal(after.status, "queued");
  assert.equal(after.error, null);
  assert.equal(after.finishedAt, null);
  assert.equal(after.latencyMs, null);
});

test("block_user and unblock_user flip User.blocked, owners/admins only", () => {
  const { o, actions } = world();
  assert.throws(() => actions.run("block_user", { principal: alice, target: bob.id }), code("forbidden"));
  assert.throws(() => actions.run("unblock_user", { principal: owner, target: bob.id }), code("precondition_failed"));
  actions.run("block_user", { principal: owner, target: bob.id, dryRun: true });
  assert.notEqual(o.getObject("User", bob.id).blocked, true);
  actions.run("block_user", { principal: owner, target: bob.id });
  assert.equal(o.getObject("User", bob.id).blocked, true);
  assert.throws(() => actions.run("block_user", { principal: owner, target: bob.id }), code("precondition_failed"));
  actions.run("unblock_user", { principal: owner, target: bob.id });
  assert.equal(o.getObject("User", bob.id).blocked, false);
});
