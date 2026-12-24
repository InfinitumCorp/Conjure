import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Lineage, OntologyError, seedConjureOntology, seedConjureLineage, nodeId } from "../src/ontology/index.js";

const fixedClock = () => {
  let t = Date.parse("2026-12-20T00:00:00Z");
  return () => new Date((t += 1000));
};

const code = (c) => (e) => e instanceof OntologyError && e.code === c;

function chain() {
  const g = new Lineage({ now: fixedClock() });
  for (const id of ["source:raw", "transformation:clean", "object:Thing", "field:Thing.score", "metric:avg_score", "consumer:agent.reporter", "consumer:dash"]) g.addNode(id);
  g.addEdge("source:raw", "transformation:clean");
  g.addEdge("transformation:clean", "object:Thing");
  g.addEdge("object:Thing", "field:Thing.score");
  g.addEdge("field:Thing.score", "metric:avg_score");
  g.addEdge("metric:avg_score", "consumer:agent.reporter");
  g.addEdge("object:Thing", "consumer:dash");
  return g;
}

test("node ids are typed and checked; kind must match the prefix", () => {
  const g = new Lineage();
  assert.equal(g.addNode("source:workspace/conjure.json").kind, "source");
  assert.throws(() => g.addNode("table:x"), code("invalid_node"));
  assert.throws(() => g.addNode("source:"), code("invalid_node"));
  assert.throws(() => g.addNode("source:a b"), code("invalid_node"));
  assert.throws(() => g.addNode("object:__proto__"), code("invalid_node"));
  assert.throws(() => g.addNode({ id: "source:x", kind: "metric" }), code("invalid_node"));
  assert.throws(() => g.addNode({ id: "source:x", tags: [""] }), code("invalid_node"));
});

test("re-adding a node keeps createdAt and bumps updatedAt (audit timestamps)", () => {
  const g = new Lineage({ now: fixedClock() });
  const a = g.addNode({ id: "source:raw", owner: "ingest" });
  const b = g.addNode({ id: "source:raw", description: "raw dump" });
  assert.equal(b.createdAt, a.createdAt);
  assert.ok(b.updatedAt > a.updatedAt);
  assert.equal(b.owner, "ingest");
  assert.equal(b.lastRunAt, null);
  const run = g.recordRun("source:raw", "2026-12-20T10:00:00Z");
  assert.equal(run.lastRunAt, "2026-12-20T10:00:00.000Z");
  assert.ok(g.recordRun("source:raw").lastRunAt > "2026-12-20T00:00:00");
  assert.throws(() => g.recordRun("source:raw", "not a date"), code("invalid_value"));
  assert.throws(() => g.recordRun("source:missing"), code("not_found"));
});

test("edges need both ends, refuse self-loops and cycles", () => {
  const g = chain();
  assert.throws(() => g.addEdge("source:raw", "source:nope"), code("not_found"));
  assert.throws(() => g.addEdge("object:Thing", "object:Thing"), code("cycle"));
  assert.throws(() => g.addEdge("consumer:agent.reporter", "source:raw"), code("cycle"));
  assert.throws(() => g.addEdge("metric:avg_score", "transformation:clean"), code("cycle"));
  // Re-adding an existing edge is fine and keeps createdAt.
  const first = g.listEdges().find((e) => e.from === "source:raw");
  const again = g.addEdge("source:raw", "transformation:clean", { note: "nightly" });
  assert.equal(again.createdAt, first.createdAt);
  assert.equal(again.note, "nightly");
});

test("downstream, upstream, depth limits and kind filters", () => {
  const g = chain();
  const down = g.downstream("source:raw");
  assert.deepEqual(down.map((h) => h.id), ["transformation:clean", "object:Thing", "consumer:dash", "field:Thing.score", "metric:avg_score", "consumer:agent.reporter"]);
  const reporter = down.find((h) => h.id === "consumer:agent.reporter");
  assert.equal(reporter.depth, 5);
  assert.deepEqual(reporter.path, ["source:raw", "transformation:clean", "object:Thing", "field:Thing.score", "metric:avg_score", "consumer:agent.reporter"]);
  assert.deepEqual(g.downstream("source:raw", { maxDepth: 2 }).map((h) => h.id), ["transformation:clean", "object:Thing"]);
  assert.deepEqual(g.downstream("source:raw", { kinds: "consumer" }).map((h) => h.id), ["consumer:dash", "consumer:agent.reporter"]);
  assert.deepEqual(g.upstream("metric:avg_score", { kinds: ["source"] }).map((h) => h.id), ["source:raw"]);
  assert.throws(() => g.downstream("source:raw", { kinds: "table" }), code("invalid_value"));
  assert.throws(() => g.walk("source:raw", { direction: "sideways" }), code("invalid_value"));
});

test("impact analysis: a field change reaches the metric and the agent reading it, not unrelated consumers", () => {
  const g = chain();
  const imp = g.impactOfField("Thing", "score");
  assert.equal(imp.root.id, "field:Thing.score");
  assert.deepEqual(imp.direct, ["metric:avg_score"]);
  assert.deepEqual(imp.metrics, ["metric:avg_score"]);
  assert.deepEqual(imp.consumers, ["consumer:agent.reporter"]);
  assert.equal(imp.total, 2);
  const whole = g.impactOf("object:Thing");
  assert.deepEqual(whole.consumers.sort(), ["consumer:agent.reporter", "consumer:dash"]);
  assert.throws(() => g.impactOf("object:Nope"), code("not_found"));
});

test("removing a node drops its edges", () => {
  const g = chain();
  assert.equal(g.removeNode("metric:avg_score"), true);
  assert.equal(g.removeNode("metric:avg_score"), false);
  assert.ok(!g.listEdges().some((e) => e.from === "metric:avg_score" || e.to === "metric:avg_score"));
  assert.deepEqual(g.impactOfField("Thing", "score").affected, []);
});

test("Conjure lineage: the governed graph comes from the ontology, field changes reach metrics and routes", () => {
  const o = seedConjureOntology();
  const g = seedConjureLineage(o);
  // Every object type, property, link type and metric has a governed node.
  for (const t of o.listObjectTypes()) {
    assert.equal(g.getNode(nodeId.object(t.name))?.governed, true, t.name);
    for (const p of Object.keys(t.properties)) assert.ok(g.getNode(nodeId.field(t.name, p)), `${t.name}.${p}`);
  }
  for (const l of o.listLinkTypes()) assert.ok(g.getNode(nodeId.link(l.name)), l.name);
  for (const m of o.listMetrics()) assert.ok(g.getNode(nodeId.metric(m.name)), m.name);

  // Generation.status feeds the success rate (both filter and numerator read it).
  const status = g.impactOfField("Generation", "status");
  assert.ok(status.metrics.includes("metric:generation_success_rate"));
  // Generation.latencyMs feeds the latency metrics but not the success rate.
  const latency = g.impactOfField("Generation", "latencyMs");
  assert.deepEqual(latency.metrics.sort(), ["metric:generation_latency_avg_ms", "metric:generation_latency_max_ms", "metric:generation_latency_min_ms", "metric:generation_latency_p10_ms", "metric:generation_latency_p20_ms", "metric:generation_latency_p25_ms", "metric:generation_latency_p30_ms", "metric:generation_latency_p40_ms", "metric:generation_latency_p50_ms", "metric:generation_latency_p5_ms", "metric:generation_latency_p60_ms", "metric:generation_latency_p70_ms", "metric:generation_latency_p75_ms", "metric:generation_latency_p80_ms", "metric:generation_latency_p85_ms", "metric:generation_latency_p90_ms", "metric:generation_latency_p95_ms", "metric:generation_latency_p99_ms", "metric:generation_latency_total_ms"]);

  // Upstream of a metric: the build record the engine writes.
  const sources = g.upstream("metric:generation_success_rate", { kinds: "source" }).map((h) => h.id);
  assert.ok(sources.includes("source:workspace/conjure.json"));

  // A change to the engine's build record reaches the history route and the status route's metric.
  const imp = g.impactOf("source:workspace/conjure.json");
  assert.ok(imp.consumers.includes("consumer:api/history"));
  assert.ok(imp.consumers.includes("consumer:api/status"));
  assert.ok(imp.byKind.link.includes("link:producesAsset"));
});

test("re-syncing after a schema change drops stale governed nodes but keeps hand-added ones", () => {
  const o = seedConjureOntology();
  const g = seedConjureLineage(o);
  const gen = o.getObjectType("Generation");
  const { error, ...props } = gen.properties;
  assert.ok(error);
  o.updateObjectType({ ...gen, properties: props }, { allowBreaking: true });
  g.syncFromOntology(o);
  assert.equal(g.getNode("field:Generation.error"), undefined);
  assert.ok(g.getNode("field:Generation.status"));
  assert.ok(g.getNode("consumer:api/history"), "hand-added consumer survives a sync");
  assert.ok(g.listEdges().some((e) => e.from === "object:Generation" && e.to === "consumer:api/history"));
  // Sync is idempotent.
  const before = g.listEdges().length;
  g.syncFromOntology(o);
  assert.equal(g.listEdges().length, before);
});

test("lineage persistence round-trips through a file and refuses a cyclic snapshot", async () => {
  const g = chain();
  g.recordRun("transformation:clean", "2026-12-20T05:00:00Z");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "lineage-"));
  try {
    const file = path.join(dir, "lineage.json");
    await g.save(file);
    const back = await Lineage.load(file);
    assert.deepEqual(back.toJSON(), g.toJSON());
    assert.equal(back.getNode("transformation:clean").lastRunAt, "2026-12-20T05:00:00.000Z");
    assert.deepEqual(back.impactOfField("Thing", "score").consumers, ["consumer:agent.reporter"]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
  const snap = g.toJSON();
  snap.edges.push({ from: "consumer:agent.reporter", to: "source:raw" });
  assert.throws(() => Lineage.fromJSON(snap), code("cycle"));
  assert.throws(() => Lineage.fromJSON({ format: "other" }), code("invalid_snapshot"));
  const dup = g.toJSON();
  dup.nodes.push(dup.nodes[0]);
  assert.throws(() => Lineage.fromJSON(dup), code("duplicate"));
});

test("lineage walk rejects an invalid maxDepth instead of walking without a limit", () => {
  const g = new Lineage({ now: fixedClock() });
  g.addNode("source:a");
  for (const bad of [-1, 1.5, "2", NaN, null]) {
    assert.throws(() => g.downstream("source:a", { maxDepth: bad }), /maxDepth/, String(bad));
  }
  assert.deepEqual(g.downstream("source:a", { maxDepth: undefined }), []);
});
