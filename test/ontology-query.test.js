import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  Ontology,
  OntologyError,
  PolicySet,
  QueryEngine,
  MAX_DEPTH,
  seedConjureOntology,
  seedConjureActions,
  CONJURE_POLICIES,
} from "../src/ontology/index.js";

const fixedClock = () => {
  let t = Date.parse("2026-12-20T00:00:00Z");
  return () => new Date((t += 1000));
};
const code = (c) => (e) => e instanceof OntologyError && e.code === c;

const owner = { id: "u-owner", role: "owner" };
const alice = { id: "u-alice", role: "member" };
const bob = { id: "u-bob", role: "member" };

// Deterministic fixture: two models, five generations from three prompts, assets in two projects.
function world() {
  const o = seedConjureOntology(new Ontology({ now: fixedClock() }));
  for (const u of [owner, alice, bob]) o.putObject("User", { id: u.id, role: u.role });
  o.putObject("Model", { id: "m-smart", provider: "anthropic", name: "smart-1", tier: "smart" });
  o.putObject("Model", { id: "m-fast", provider: "google", name: "fast-1", tier: "fast" });
  o.putObject("Prompt", { id: "p1", text: "A Todo app with dark mode", userId: alice.id });
  o.putObject("Prompt", { id: "p2", text: "landing page", userId: alice.id });
  o.putObject("Prompt", { id: "p3", text: "bob's secret todo tracker", userId: bob.id });
  const gens = [
    ["g1", "done", 100, alice.id, "p1", "m-smart"],
    ["g2", "done", 300, alice.id, "p1", "m-fast"],
    ["g3", "failed", 900, alice.id, "p2", "m-fast"],
    ["g4", "done", 200, bob.id, "p3", "m-smart"],
    ["g5", "running", null, bob.id, "p3", "m-fast"],
  ];
  for (const [id, status, latencyMs, userId, prompt, model] of gens) {
    o.putObject("Generation", { id, status, latencyMs, userId, ...(status === "failed" ? { error: "ENOENT /srv/x" } : {}) });
    o.link("fromPrompt", id, prompt);
    o.link("usesModel", id, model);
  }
  o.putObject("Project", { id: "pr1", name: "Todo", ownerId: alice.id });
  o.putObject("Project", { id: "pr2", name: "Bob tracker", ownerId: bob.id });
  o.putObject("Asset", { id: "a1", path: "index.html", status: "draft" });
  o.putObject("Asset", { id: "a2", path: "app.js", status: "published" });
  o.putObject("Asset", { id: "a3", path: "bob.html", status: "draft" });
  o.link("producesAsset", "g1", "a1");
  o.link("producesAsset", "g2", "a2");
  o.link("producesAsset", "g4", "a3");
  o.link("containsAsset", "pr1", "a1");
  o.link("containsAsset", "pr1", "a2");
  o.link("containsAsset", "pr2", "a3");
  return { o, q: new QueryEngine({ ontology: o, policies: new PolicySet(CONJURE_POLICIES) }) };
}

test("search filters, text-matches, sorts and pages", () => {
  const { q } = world();
  const done = q.search("Generation", { where: { status: "done" }, sort: "latencyMs", order: "desc" });
  assert.equal(done.total, 3);
  assert.deepEqual(done.objects.map((g) => g.id), ["g2", "g4", "g1"]);
  // nulls sort last in both directions
  assert.equal(q.search("Generation", { sort: "latencyMs" }).objects.at(-1).id, "g5");
  assert.deepEqual(q.search("Prompt", { text: "TODO" }).objects.map((p) => p.id), ["p1", "p3"]);
  const page = q.search("Generation", { limit: 2, offset: 2 });
  assert.equal(page.total, 5);
  assert.deepEqual(page.objects.map((g) => g.id), ["g3", "g4"]);
  assert.throws(() => q.search("Generation", { sort: "ghost" }), code("invalid_query"));
  assert.throws(() => q.search("Generation", { where: { ghost: 1 } }), code("invalid_filter"));
  assert.throws(() => q.search("Generation", { limit: 0 }), code("invalid_query"));
  assert.throws(() => q.search("Nope"), code("not_found"));
});

test("search is policy-aware: rows hidden, columns redacted, hidden-column filters refused", () => {
  const { q } = world();
  const mine = q.search("Generation", { principal: alice });
  assert.deepEqual(mine.objects.map((g) => g.id), ["g1", "g2", "g3"]);
  assert.ok(mine.objects.every((g) => !("error" in g)));
  assert.equal(q.search("Generation", { principal: owner }).objects.find((g) => g.id === "g3").error, "ENOENT /srv/x");
  // Text search never reaches rows the caller cannot see.
  assert.deepEqual(q.search("Prompt", { text: "secret", principal: alice }).objects, []);
  // Filtering or sorting on a hidden column would leak it, so it is refused.
  assert.throws(() => q.search("Generation", { where: { error: { contains: "ENOENT" } }, principal: alice }), code("forbidden"));
  assert.throws(() => q.search("Generation", { sort: "error", principal: alice }), code("forbidden"));
  assert.throws(() => q.search("Generation", { principal: { id: "x" } }), code("unauthenticated"));
  assert.equal(q.search("Generation", { principal: { ...owner, blocked: true } }).total, 0);
  // A principal on an engine without policies is a setup error, not open access.
  assert.throws(() => new QueryEngine({ ontology: world().o }).search("User", { principal: owner }), code("invalid_query"));
});

test("neighbours follow links in both directions and can be narrowed", () => {
  const { q } = world();
  const n = q.neighbours("Generation", "g1");
  assert.deepEqual(n.map((e) => [e.link, e.direction, e.type, e.object.id]), [
    ["fromPrompt", "out", "Prompt", "p1"],
    ["producesAsset", "out", "Asset", "a1"],
    ["usesModel", "out", "Model", "m-smart"],
  ]);
  const users = q.neighbours("Model", "m-fast", { direction: "in" });
  assert.deepEqual(users.map((e) => e.object.id), ["g2", "g3", "g5"]);
  assert.deepEqual(q.neighbours("Model", "m-fast", { direction: "out" }), []);
  assert.deepEqual(q.neighbours("Asset", "a1", { links: ["containsAsset"] }).map((e) => e.object.id), ["pr1"]);
  assert.throws(() => q.neighbours("Asset", "a1", { links: ["ghost"] }), code("invalid_query"));
  assert.throws(() => q.neighbours("Asset", "a1", { direction: "sideways" }), code("invalid_query"));
  assert.throws(() => q.neighbours("Asset", "a1", { direction: null }), code("invalid_query"));
  assert.throws(() => q.search("Generation", { order: null }), code("invalid_query"));
  assert.throws(() => q.neighbours("Asset", "zzz"), code("not_found"));
  // Bob's generation is invisible to Alice, so the model's in-edges only show hers.
  assert.deepEqual(q.neighbours("Model", "m-fast", { principal: alice }).map((e) => e.object.id), ["g2", "g3"]);
  assert.throws(() => q.neighbours("Generation", "g4", { principal: alice }), code("not_found"));
});

test("traverse walks multiple hops with depth limits, type filters and no hidden pass-through", () => {
  const { q } = world();
  // Project -> assets -> generations -> prompts/models
  const t1 = q.traverse("Project", "pr1", { maxDepth: 1 });
  assert.deepEqual(t1.nodes.map((n) => `${n.type}:${n.pk}@${n.depth}`), ["Asset:a1@1", "Asset:a2@1"]);
  const t3 = q.traverse("Project", "pr1", { maxDepth: 3, types: ["Prompt", "Model"] });
  assert.deepEqual(t3.nodes.map((n) => `${n.type}:${n.pk}@${n.depth}`).sort(), ["Model:m-fast@3", "Model:m-smart@3", "Prompt:p1@3"]);
  const p1 = t3.nodes.find((n) => n.pk === "p1");
  assert.deepEqual(p1.via, { link: "fromPrompt", direction: "out", fromType: "Generation", fromPk: "g1" });
  // Each object appears once, at its shortest depth.
  const all = q.traverse("Project", "pr1", { maxDepth: MAX_DEPTH });
  const keys = all.nodes.map((n) => `${n.type}:${n.pk}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(keys.includes("Project:pr2"), "pr2 is reachable via a shared model");
  assert.equal(all.truncated, false);
  const lim = q.traverse("Project", "pr1", { maxDepth: MAX_DEPTH, limit: 2 });
  assert.equal(lim.nodes.length, 2);
  assert.equal(lim.truncated, true);
  assert.throws(() => q.traverse("Project", "pr1", { maxDepth: MAX_DEPTH + 1 }), code("invalid_query"));
  assert.throws(() => q.traverse("Project", "pr1", { maxDepth: 0 }), code("invalid_query"));
  // Alice cannot reach Bob's prompt even though a model connects them: hidden g4/g5 are not walked.
  const aliceWalk = q.traverse("Prompt", "p1", { maxDepth: MAX_DEPTH, principal: alice });
  const ak = aliceWalk.nodes.map((n) => `${n.type}:${n.pk}`);
  assert.ok(!ak.includes("Prompt:p3") && !ak.includes("Generation:g4") && !ak.includes("Generation:g5"));
  assert.ok(ak.includes("Generation:g3"));
  assert.ok(aliceWalk.nodes.filter((n) => n.type === "Generation").every((n) => !("error" in n.object)));
});

test("paths finds shortest simple paths first, within limits and policy", () => {
  const { q } = world();
  const ps = q.paths({ type: "Project", pk: "pr1" }, { type: "Model", pk: "m-smart" }, { maxDepth: 4 });
  assert.ok(ps.length >= 1);
  assert.equal(ps[0].length, 3);
  assert.deepEqual(ps[0].steps.map((s) => s.link), ["containsAsset", "producesAsset", "usesModel"]);
  for (let i = 1; i < ps.length; i++) assert.ok(ps[i].length >= ps[i - 1].length);
  for (const p of ps) {
    const seen = p.steps.map((s) => `${s.to.type}:${s.to.pk}`);
    assert.equal(new Set(seen).size, seen.length, "simple path");
  }
  assert.deepEqual(q.paths({ type: "Project", pk: "pr1" }, { type: "Model", pk: "m-smart" }, { maxDepth: 2 }), []);
  assert.equal(q.paths({ type: "Project", pk: "pr1" }, { type: "Model", pk: "m-smart" }, { maxDepth: 6, maxPaths: 1 }).length, 1);
  // Owner sees pr1 -> ... -> pr2; Alice cannot see the generations that would connect them.
  assert.ok(q.paths({ type: "Project", pk: "pr1" }, { type: "Project", pk: "pr2" }, { maxDepth: 6 }).length > 0);
  assert.deepEqual(q.paths({ type: "Project", pk: "pr1" }, { type: "Project", pk: "pr2" }, { maxDepth: 6, principal: alice }), []);
  assert.throws(() => q.paths({ type: "Project" }, { type: "Model", pk: "m-smart" }), code("invalid_query"));
  assert.throws(() => q.paths({ type: "Project", pk: "pr1" }, { type: "Model", pk: "nope" }), code("not_found"));
});

test("aggregate computes governed metrics with group-by, link group-by and policy", () => {
  const { q, o } = world();
  const sr = q.aggregate("generation_success_rate");
  assert.equal(sr.value, 3 / 4);
  assert.equal(sr.n, 4);
  // Same answer as the registry's own evaluator: one canonical computation.
  assert.equal(sr.value, o.evaluateMetric("generation_success_rate").value);
  const byModel = q.aggregate("generation_success_rate", { groupByLink: { link: "usesModel", property: "tier" } });
  assert.deepEqual(byModel.groups.map((g) => [g.key["usesModel.tier"], g.value, g.n]), [["fast", 0.5, 2], ["smart", 1, 2]]);
  const byUser = q.aggregate("generation_latency_avg_ms", { groupBy: "userId" });
  assert.deepEqual(byUser.groups.map((g) => [g.key.userId, g.value]), [["u-alice", 200], ["u-bob", 200]]);
  assert.equal(q.aggregate("generation_latency_p95_ms").value, 300);
  assert.equal(q.aggregate("generation_count", { where: { status: "done" } }).value, 3);
  // Alice's numbers only cover her own generations.
  assert.equal(q.aggregate("generation_success_rate", { principal: alice }).value, 2 / 3);
  assert.equal(q.aggregate("generation_count", { principal: bob }).value, 2);
  assert.throws(() => q.aggregate("generation_count", { where: { error: { exists: true } }, principal: alice }), code("forbidden"));
  assert.throws(() => q.aggregate("generation_count", { groupBy: "error", principal: alice }), code("forbidden"));
  assert.throws(() => q.aggregate("ghost"), code("not_found"));
  assert.throws(() => q.aggregate("generation_count", { groupBy: "ghost" }), code("invalid_query"));
  assert.throws(() => q.aggregate("generation_count", { groupByLink: { link: "containsAsset" } }), code("invalid_query"));
  assert.throws(() => q.aggregate("generation_count", { groupByLink: { link: "usesModel", property: null } }), code("invalid_query"));
  // A generation with no model lands in the null group rather than vanishing.
  o.putObject("Generation", { id: "g6", status: "done", latencyMs: 50, userId: alice.id });
  const g = q.aggregate("generation_count", { groupByLink: { link: "usesModel" } });
  assert.deepEqual(g.groups.map((x) => [x.key["usesModel.id"], x.value]), [["m-fast", 3], ["m-smart", 2], [null, 1]]);
});

test("the adjacency index rebuilds after writes, deletes and committed actions", () => {
  const { o, q } = world();
  const before = q.indexStats();
  assert.equal(before.edges, 16);
  assert.deepEqual(q.indexStats(), before, "no rebuild without writes");
  o.unlink("containsAsset", "pr1", "a2");
  assert.deepEqual(q.neighbours("Asset", "a2", { links: ["containsAsset"] }), []);
  o.link("containsAsset", "pr2", "a2");
  assert.deepEqual(q.neighbours("Asset", "a2", { links: ["containsAsset"] }).map((e) => e.object.id), ["pr2"]);
  o.deleteObject("Generation", "g1");
  assert.ok(!q.neighbours("Model", "m-smart").some((e) => e.object.id === "g1"));
  // Actions commit through the same ontology, so regenerate's new edges show up immediately.
  const actions = seedConjureActions(o);
  const r = actions.run("regenerate", { principal: alice, target: "g2", params: {} });
  assert.equal(r.outcome, "committed");
  const newId = r.result.find((x) => x.op === "put").object.id;
  assert.deepEqual(q.neighbours("Generation", newId).map((e) => e.object.id).sort(), ["m-fast", "p1"]);
});

test("persistence round-trip: a reloaded ontology answers the same queries", async () => {
  const { o, q } = world();
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "onto-query-"));
  try {
    const file = path.join(dir, "ontology.json");
    await o.save(file);
    const q2 = new QueryEngine({ ontology: await Ontology.load(file), policies: new PolicySet(CONJURE_POLICIES) });
    for (const run of [
      (e) => e.search("Generation", { where: { status: "done" }, sort: "latencyMs" }),
      (e) => e.traverse("Project", "pr1", { maxDepth: 4 }),
      (e) => e.paths({ type: "Project", pk: "pr1" }, { type: "Model", pk: "m-fast" }),
      (e) => e.aggregate("generation_success_rate", { groupByLink: { link: "usesModel", property: "tier" } }),
      (e) => e.search("Prompt", { principal: alice }),
    ]) assert.deepEqual(run(q2), run(q));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("agent tools: descriptors list every read tool and callTool runs them as the given principal", () => {
  const { q } = world();
  const tools = q.toolDescriptors();
  assert.deepEqual(tools.map((t) => t.name), ["ontology.search", "ontology.neighbours", "ontology.traverse", "ontology.paths", "ontology.metric"]);
  for (const t of tools) assert.equal(t.inputSchema.type, "object");
  assert.ok(tools[0].inputSchema.properties.type.enum.includes("Generation"));
  assert.ok(tools[4].inputSchema.properties.metric.enum.includes("generation_success_rate"));
  assert.equal(q.callTool("ontology.search", { type: "Generation" }, alice).total, 3);
  assert.equal(q.callTool("ontology.metric", { metric: "generation_count" }, bob).value, 2);
  assert.equal(q.callTool("ontology.traverse", { type: "Project", pk: "pr1", maxDepth: 1 }, alice).nodes.length, 2);
  assert.equal(q.callTool("ontology.paths", { from: { type: "Asset", pk: "a1" }, to: { type: "Prompt", pk: "p1" } }, alice)[0].length, 2);
  assert.equal(q.callTool("ontology.neighbours", { type: "Prompt", pk: "p1" }, alice).length, 2);
  // The caller comes from the transport, never from the input.
  assert.throws(() => q.callTool("ontology.search", { type: "Generation", principal: owner }, alice), code("invalid_query"));
  assert.throws(() => q.callTool("ontology.drop", {}, owner), code("not_found"));
});

test("search rejects malformed text/offset/limit and pages past the end cleanly", () => {
  const { o } = world();
  const q = new QueryEngine({ ontology: o });
  assert.throws(() => q.search("Prompt", { text: 5 }), code("invalid_query"));
  assert.throws(() => q.search("Prompt", { text: "x".repeat(257) }), code("invalid_query"));
  assert.throws(() => q.search("Generation", { offset: -1 }), code("invalid_query"));
  assert.throws(() => q.search("Generation", { limit: 1.5 }), code("invalid_query"));
  assert.throws(() => q.search("Generation", { limit: "2" }), code("invalid_query"));
  const past = q.search("Generation", { offset: 50 });
  assert.equal(past.total, 5);
  assert.deepEqual(past.objects, []);
});

test("paths: same start and goal gives no paths, and a links filter restricts every step", () => {
  const { q } = world();
  assert.deepEqual(q.paths({ type: "Project", pk: "pr1" }, { type: "Project", pk: "pr1" }, { maxDepth: 6 }), []);
  const ps = q.paths({ type: "Project", pk: "pr1" }, { type: "Model", pk: "m-smart" }, { maxDepth: 4, links: ["containsAsset", "producesAsset", "usesModel"] });
  assert.ok(ps.length >= 1);
  for (const p of ps) for (const s of p.steps) assert.ok(["containsAsset", "producesAsset", "usesModel"].includes(s.link));
  assert.deepEqual(q.paths({ type: "Project", pk: "pr1" }, { type: "Model", pk: "m-smart" }, { maxDepth: 4, links: ["containsAsset"] }), []);
});
