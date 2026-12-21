import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Ontology, OntologyError, seedConjureOntology } from "../src/ontology/index.js";

const fixedClock = () => {
  let t = Date.parse("2026-12-20T10:00:00Z");
  return () => new Date((t += 1000));
};
const code = (c) => (err) => err instanceof OntologyError && err.code === c;

function seeded() {
  const o = seedConjureOntology(new Ontology({ now: fixedClock() }));
  o.putObject("Prompt", { id: "p1", text: "a todo app" });
  o.putObject("Prompt", { id: "p2", text: "a weather card" });
  o.putObject("Model", { id: "m1", provider: "anthropic", name: "opus", tier: "smart" });
  o.putObject("Model", { id: "m2", provider: "google", name: "flash", tier: "fast" });
  const runs = [
    ["g1", "done", 1000, "m1"],
    ["g2", "done", 3000, "m1"],
    ["g3", "failed", 500, "m2"],
    ["g4", "done", 2000, "m2"],
    ["g5", "cancelled", 100, "m2"],
    ["g6", "running", null, "m1"],
  ];
  for (const [id, status, latencyMs, model] of runs) {
    o.putObject("Generation", { id, status, latencyMs });
    o.link("usesModel", id, model);
    o.link("fromPrompt", id, id === "g1" ? "p2" : "p1");
  }
  return o;
}

// Carried over from the first (never-run) registry and metric stubs.
test("an object type registers, reads back, and refuses a duplicate name", () => {
  const o = new Ontology();
  o.registerObjectType({ name: "Test", primaryKey: "id", properties: { id: "string", val: "string" }, tags: [] });
  assert.equal(o.getObjectType("Test").name, "Test");
  assert.deepEqual(Object.keys(o.getObjectType("Test").properties), ["id", "val"]);
  assert.throws(() => o.registerObjectType({ name: "Test", primaryKey: "id", properties: { id: "string" } }), code("duplicate"));
});

test("a ratio metric gives the success rate (3 of 4 = 0.75) and refuses a second definition", () => {
  const o = new Ontology();
  o.registerObjectType({ name: "Run", primaryKey: "id", properties: { id: "string", status: "string" } });
  const def = { name: "success_rate", objectType: "Run", aggregate: "ratio", numerator: { status: "success" } };
  o.registerMetric(def);
  ["success", "success", "failed", "success"].forEach((status, i) => o.putObject("Run", { id: `r${i}`, status }));
  assert.equal(o.evaluateMetric("success_rate").value, 0.75);
  assert.throws(() => o.registerMetric(def), code("duplicate"));
});

test("registration rejects bad names, unknown types, a missing primary key and prototype keys", () => {
  const o = new Ontology();
  assert.throws(() => o.registerObjectType({ name: "lower", primaryKey: "id", properties: { id: "string" } }), code("invalid_name"));
  assert.throws(() => o.registerObjectType({ name: "A", primaryKey: "id", properties: { id: "uuid" } }), code("invalid_property"));
  assert.throws(() => o.registerObjectType({ name: "A", primaryKey: "nope", properties: { id: "string" } }), code("invalid_object_type"));
  assert.throws(() => o.registerObjectType({ name: "A", primaryKey: "id", properties: { id: "boolean" } }), code("invalid_object_type"));
  assert.throws(() => o.registerObjectType({ name: "A", primaryKey: "id", properties: JSON.parse('{"id":"string","__proto__":"string"}') }), code("invalid_name"));
  assert.throws(() => o.registerObjectType({ name: "A", primaryKey: "id", properties: { id: "string", s: { type: "enum" } } }), code("invalid_property"));
  assert.throws(() => o.registerObjectType({ name: "Constructor", primaryKey: "id", properties: { id: "string", constructor: "string" } }), code("invalid_name"));
  assert.equal(o.listObjectTypes().length, 0);
});

test("writes are validated against the schema and dates are normalised", () => {
  const o = seedConjureOntology();
  assert.throws(() => o.putObject("Generation", { id: "g1" }), code("missing_property"));
  assert.throws(() => o.putObject("Generation", { id: "g1", status: "exploded" }), code("invalid_value"));
  assert.throws(() => o.putObject("Generation", { id: "g1", status: "done", latencyMs: 1.5 }), code("invalid_value"));
  assert.throws(() => o.putObject("Generation", { id: "g1", status: "done", colour: "blue" }), code("unknown_property"));
  assert.throws(() => o.putObject("Generation", { id: "", status: "done" }), code("invalid_value"));
  assert.throws(() => o.putObject("Asset", { id: "a1", path: "x", status: "draft", bytes: "10" }), code("invalid_value"));
  assert.throws(() => o.putObject("Nope", { id: "x" }), code("not_found"));
  const g = o.putObject("Generation", { id: "g1", status: "done", latencyMs: null, startedAt: 1797760800000 });
  assert.equal(g.startedAt, "2026-12-20T10:00:00.000Z");
  assert.equal(g.latencyMs, null);
  assert.deepEqual(o.patchObject("Generation", "g1", { latencyMs: 42 }).latencyMs, 42);
  assert.throws(() => o.patchObject("Generation", "g1", { id: "g2" }), code("invalid_value"));
  // Reads are copies: changing one does not change the store.
  o.getObject("Generation", "g1").status = "failed";
  assert.equal(o.getObject("Generation", "g1").status, "done");
});

test("schema updates bump the version, record the change and guard breaking ones", () => {
  const o = seedConjureOntology(new Ontology({ now: fixedClock() }));
  o.putObject("Model", { id: "m1", provider: "anthropic", name: "opus" });
  const before = o.getObjectType("Model");
  assert.equal(before.version, 1);
  const added = o.updateObjectType({ ...before, properties: { ...before.properties, contextTokens: "integer" } });
  assert.equal(added.version, 2);
  assert.deepEqual(added.history.at(-1).added, ["contextTokens"]);
  assert.equal(added.history.at(-1).breaking, false);

  const { name: _drop, ...withoutName } = added.properties;
  assert.throws(() => o.updateObjectType({ ...added, properties: withoutName }), code("breaking_change"));
  assert.throws(() => o.updateObjectType({ ...added, properties: withoutName }, { allowBreaking: "false" }), code("breaking_change"));
  const removed = o.updateObjectType({ ...added, properties: withoutName }, { allowBreaking: true });
  assert.equal(removed.version, 3);
  assert.deepEqual(removed.history.at(-1).removed, ["name"]);
  assert.equal(o.getObject("Model", "m1").name, undefined, "stored objects drop the removed property");

  // A breaking change that stored data cannot meet is refused even when allowed.
  const required = { ...removed.properties, contextTokens: { type: "integer", required: true } };
  assert.throws(() => o.updateObjectType({ ...removed, properties: required }, { allowBreaking: true }), code("missing_property"));
  assert.equal(o.getObjectType("Model").version, 3);

  // A metric's property cannot be pulled out from under it.
  const gen = o.getObjectType("Generation");
  const { latencyMs: _l, ...noLatency } = gen.properties;
  assert.throws(() => o.updateObjectType({ ...gen, properties: noLatency }, { allowBreaking: true }), code("invalid_metric"));

  const dep = o.deprecateObjectType("Model", "use Provider");
  assert.equal(dep.deprecated, "use Provider");
  assert.equal(dep.version, 4);
  assert.throws(() => o.putObject("Model", { id: "m2", provider: "x" }), code("deprecated"));
});

test("link types check their ends and enforce cardinality on every link", () => {
  const o = seeded();
  assert.throws(() => o.registerLinkType({ name: "bad", source: "Generation", target: "Ghost", cardinality: "many-to-many" }), code("invalid_link_type"));
  assert.throws(() => o.registerLinkType({ name: "bad", source: "Generation", target: "Asset", cardinality: "lots" }), code("invalid_link_type"));
  assert.throws(() => o.registerLinkType({ name: "usesModel", source: "Generation", target: "Model", cardinality: "many-to-one" }), code("duplicate"));
  assert.throws(() => o.registerLinkType({ name: "generations", source: "Prompt", target: "Generation", cardinality: "one-to-many" }), code("duplicate"));

  // many-to-one: a generation runs on one model; a model serves many generations.
  assert.throws(() => o.link("usesModel", "g1", "m2"), code("cardinality"));
  assert.equal(o.linked("usesModel", "Model", "m1").length, 3);

  // one-to-many: an asset comes from one generation.
  o.putObject("Asset", { id: "a1", path: "index.html", status: "draft" });
  o.putObject("Asset", { id: "a2", path: "app.js", status: "draft" });
  o.link("producesAsset", "g1", "a1");
  o.link("producesAsset", "g1", "a2");
  assert.throws(() => o.link("producesAsset", "g2", "a1"), code("cardinality"));
  assert.deepEqual(o.linked("producesAsset", "Generation", "g1").map((x) => x.object.id).sort(), ["a1", "a2"]);
  assert.deepEqual(o.linked("producesAsset", "Asset", "a2").map((x) => x.object.id), ["g1"]);

  // Linking is idempotent, and both ends must exist.
  assert.equal(o.listLinks("producesAsset").length, 2);
  o.link("producesAsset", "g1", "a1");
  assert.equal(o.listLinks("producesAsset").length, 2);
  assert.throws(() => o.link("producesAsset", "g1", "nope"), code("not_found"));
  assert.throws(() => o.linked("producesAsset", "Prompt", "p1"), code("invalid_link"));

  // A deleted object takes its links with it, which frees the other end.
  assert.equal(o.deleteObject("Generation", "g1"), true);
  assert.equal(o.listLinks("producesAsset").length, 0);
  o.link("producesAsset", "g2", "a1");
  assert.ok(o.unlink("producesAsset", "g2", "a1"));
});

test("one-to-one and many-to-many links", () => {
  const o = new Ontology();
  o.registerObjectType({ name: "A", primaryKey: "id", properties: { id: "string" } });
  o.registerObjectType({ name: "B", primaryKey: "id", properties: { id: "integer" } });
  o.registerLinkType({ name: "pair", source: "A", target: "B", cardinality: "one-to-one" });
  o.registerLinkType({ name: "tag", source: "A", target: "B", cardinality: "many-to-many" });
  for (const id of ["x", "y"]) o.putObject("A", { id });
  for (const id of [1, 2]) o.putObject("B", { id });
  o.link("pair", "x", 1);
  assert.throws(() => o.link("pair", "x", 2), code("cardinality"));
  assert.throws(() => o.link("pair", "y", 1), code("cardinality"));
  for (const [a, b] of [["x", 1], ["x", 2], ["y", 1], ["y", 2]]) o.link("tag", a, b);
  assert.equal(o.listLinks("tag").length, 4);
  assert.equal(o.linked("tag", "B", 2).length, 2);
});

test("Conjure's governed metrics: success rate, latency, percentile and group-by", () => {
  const o = seeded();
  const rate = o.evaluateMetric("generation_success_rate");
  assert.equal(rate.value, 0.75, "3 done of 4 finished (cancelled and running left out)");
  assert.equal(rate.n, 4);
  assert.equal(o.evaluateMetric("generation_latency_avg_ms").value, 2000);
  assert.equal(o.evaluateMetric("generation_latency_p95_ms").value, 3000);
  assert.equal(o.evaluateMetric("generation_count").value, 6);
  assert.equal(o.evaluateMetric("generation_count", { where: { status: { nin: ["done"] } } }).value, 3);

  const byStatus = o.evaluateMetric("generation_count", { groupBy: "status" });
  assert.deepEqual(
    byStatus.groups.map((g) => [g.key.status, g.value]),
    [["cancelled", 1], ["done", 3], ["failed", 1], ["running", 1]],
  );
  assert.throws(() => o.evaluateMetric("generation_count", { groupBy: "colour" }), code("invalid_filter"));
  assert.throws(() => o.evaluateMetric("nope"), code("not_found"));
  assert.equal(new Ontology().registerObjectType({ name: "E", primaryKey: "id", properties: { id: "string" } }).version, 1);

  // Bad metric definitions are refused up front.
  assert.throws(() => o.registerMetric({ name: "x", objectType: "Generation", aggregate: "avg", property: "status" }), code("invalid_metric"));
  assert.throws(() => o.registerMetric({ name: "x", objectType: "Generation", aggregate: "median" }), code("invalid_metric"));
  assert.throws(() => o.registerMetric({ name: "x", objectType: "Generation", aggregate: "ratio" }), code("invalid_metric"));
  assert.throws(() => o.registerMetric({ name: "x", objectType: "Generation", aggregate: "count", where: { colour: "grey" } }), code("invalid_filter"));
  assert.throws(() => o.registerMetric({ name: "x", objectType: "Generation", aggregate: "percentile", property: "latencyMs", percentile: 0 }), code("invalid_metric"));

  // Empty populations: ratio and avg have no value, count and sum are 0.
  const empty = seedConjureOntology();
  assert.equal(empty.evaluateMetric("generation_success_rate").value, null);
  assert.equal(empty.evaluateMetric("generation_latency_avg_ms").value, null);
  assert.equal(empty.evaluateMetric("generation_count").value, 0);
});

test("filtered listing", () => {
  const o = seeded();
  assert.deepEqual(o.listObjects("Generation", { where: { latencyMs: { gte: 1000 } } }).map((g) => g.id).sort(), ["g1", "g2", "g4"]);
  assert.equal(o.listObjects("Generation", { where: { latencyMs: { exists: false } } }).length, 1);
  assert.equal(o.listObjects("Generation", { limit: 2 }).length, 2);
  assert.throws(() => o.listObjects("Generation", { where: { status: { like: "d%" } } }), code("invalid_filter"));
});

test("persistence round-trips through a file and revalidates what it loads", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-ontology-"));
  try {
    const o = seeded();
    const before = o.getObjectType("Prompt");
    o.updateObjectType({ ...before, properties: { ...before.properties, lang: "string" } });
    const file = path.join(dir, "ontology.json");
    await o.save(file);
    assert.deepEqual((await fs.readdir(dir)).sort(), ["ontology.json"], "no temp file left behind");

    const back = await Ontology.load(file);
    assert.deepEqual(back.toJSON(), o.toJSON());
    assert.equal(back.getObjectType("Prompt").version, 2);
    assert.equal(back.evaluateMetric("generation_success_rate").value, 0.75);
    assert.throws(() => back.link("usesModel", "g1", "m2"), code("cardinality"));

    // A hand-edited snapshot that breaks the schema or cardinality does not load.
    const snap = o.toJSON();
    snap.objects.Generation[0].status = "exploded";
    assert.throws(() => Ontology.fromJSON(snap), code("invalid_value"));
    const snap2 = o.toJSON();
    snap2.links.usesModel.push({ source: "g1", target: "m2" });
    assert.throws(() => Ontology.fromJSON(snap2), code("cardinality"));
    assert.throws(() => Ontology.fromJSON({ format: "other" }), code("invalid_snapshot"));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
