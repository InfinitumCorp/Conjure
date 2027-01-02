import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildStats } from "../src/ontology/stats.js";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));

async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-stats-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const mk = async (name, m) => {
    await fs.mkdir(path.join(dir, "out", name), { recursive: true });
    await fs.writeFile(path.join(dir, "out", name, "conjure.json"), typeof m === "string" ? m : JSON.stringify(m));
  };
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m1", files: ["a.html"] };
  await mk("one", { ...base, durationMs: 1000, verification: { ok: true } });
  await mk("two", { ...base, durationMs: 3000, verification: { ok: true } });
  await mk("three", { ...base, durationMs: 500, verification: { ok: false } });
  await mk("broken", "{not json");
  return dir;
}

test("buildStats reads governed metrics from a flat build folder", async (t) => {
  const dir = await fixture(t);
  const s = await buildStats(path.join(dir, "out"));
  assert.equal(s.builds, 3);
  assert.equal(s.count, 3);
  assert.ok(Math.abs(s.successRate - 2 / 3) < 1e-9);
  assert.equal(s.latencyAvgMs, 2000);
  assert.equal(s.latencyP95Ms, 3000);
});

test("buildStats on a missing folder is empty, not an error", async () => {
  const s = await buildStats("/nonexistent-conjure-dir");
  assert.equal(s.builds, 0);
});

test("conjure stats prints the metrics", async (t) => {
  const dir = await fixture(t);
  const r = await new Promise((res) =>
    execFile(process.execPath, [CLI, "stats", "--out", path.join(dir, "out")], { cwd: dir, env: { ...process.env, CONJURE_DATA: path.join(dir, "data") } }, (err, stdout, stderr) => res({ code: err?.code ?? 0, stdout, stderr })),
  );
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /3 build\(s\)/);
  assert.match(r.stdout, /success rate\s+66\.7%/);
  assert.match(r.stdout, /latency p95\s+3000 ms/);
});

test("asset_published_count counts only published assets", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const manifest = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1, verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "d", manifest, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("asset_published_count").value, 0);
  const id = "a:s/d/a.html";
  const a = o.getObject("Asset", id);
  assert.ok(a, "ingest created the asset");
  o.putObject("Asset", { ...a, status: "published", publishedAt: "2026-01-02T00:00:00Z" });
  assert.equal(q.aggregate("asset_published_count").value, 1);
});

test("asset_archived_count counts only archived assets", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const manifest = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1, verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "d", manifest, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("asset_archived_count").value, 0);
  const a = o.getObject("Asset", "a:s/d/a.html");
  o.putObject("Asset", { ...a, status: "archived" });
  assert.equal(q.aggregate("asset_archived_count").value, 1);
});

test("generation_failed_count counts only failed generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_failed_count").value, 0);
  const g = o.listObjects("Generation")[0];
  o.putObject("Generation", { ...g, status: "failed" });
  assert.equal(q.aggregate("generation_failed_count").value, 1);
});

test("generation_latency_max_ms returns the slowest done generation", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: { ...base, durationMs: 120 }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: { ...base, durationMs: 900 }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_max_ms").value, 900);
});

test("generation_latency_min_ms returns the fastest done generation", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: { ...base, durationMs: 120 }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: { ...base, durationMs: 900 }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_min_ms").value, 120);
});

test("generation_done_count counts only done generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 100 };
  ingestBuild(o, { space: "s", dir: "a", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "c", manifest: { ...base, files: [], verification: { ok: false } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  const done = q.aggregate("generation_done_count").value;
  const failed = q.aggregate("generation_failed_count").value;
  assert.equal(done + failed, 3);
  assert.ok(done >= 2);
});

test("generation_latency_p50_ms is the nearest-rank median of done runs", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], verification: { ok: true } };
  for (const [dir, ms] of [["a", 100], ["b", 300], ["c", 900]]) {
    ingestBuild(o, { space: "s", dir, manifest: { ...base, durationMs: ms }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p50_ms").value, 300);
});

test("asset_count counts assets in any state", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("asset_count").value, 0);
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html", "b.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u" });
  assert.equal(q.aggregate("asset_count").value, 2);
});

test("generation_count counts generations in any state", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_count").value, 0);
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u" });
  assert.equal(q.aggregate("generation_count").value, 1);
});

test("CONJURE_METRICS has no duplicate names (seeding would silently skip them)", async () => {
  const { CONJURE_METRICS } = await import("../src/ontology/conjure.js");
  const names = CONJURE_METRICS.map((m) => m.name);
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), []);
});

test("prompt_count counts prompts", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("prompt_count").value, 0);
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: base, userId: "u" });
  assert.equal(q.aggregate("prompt_count").value, 2);
});

test("project_count counts projects", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("project_count").value, 0);
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s1", dir: "a", manifest: base, userId: "u" });
  ingestBuild(o, { space: "s2", dir: "a", manifest: base, userId: "u" });
  assert.equal(q.aggregate("project_count").value, 2);
});

test("user_count counts distinct users", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("user_count").value, 0);
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u1" });
  ingestBuild(o, { space: "s", dir: "b", manifest: base, userId: "u2" });
  ingestBuild(o, { space: "s", dir: "c", manifest: base, userId: "u1" });
  assert.equal(q.aggregate("user_count").value, 2);
});

test("model_count counts distinct models", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("model_count").value, 0);
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m1", files: ["a.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: base, userId: "u" });
  ingestBuild(o, { space: "s", dir: "c", manifest: { ...base, model: "m2" }, userId: "u" });
  assert.equal(q.aggregate("model_count").value, 2);
});

test("generation_failure_rate complements generation_success_rate", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"] };
  ingestBuild(o, { space: "s", dir: "a", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "c", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "d", manifest: { ...base, verification: { ok: false } }, userId: "u" });
  assert.equal(q.aggregate("generation_failure_rate").value, 0.25);
  assert.equal(q.aggregate("generation_success_rate").value, 0.75);
});

test("generation_cancelled_count counts only cancelled generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_cancelled_count").value, 0);
  const g = o.listObjects("Generation")[0];
  o.putObject("Generation", { ...g, status: "cancelled" });
  assert.equal(q.aggregate("generation_cancelled_count").value, 1);
});

test("asset_draft_count counts only draft assets", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  const a = o.listObjects("Asset")[0];
  o.putObject("Asset", { ...a, status: "published" });
  assert.equal(q.aggregate("asset_draft_count").value, 0);
  o.putObject("Asset", { ...a, status: "draft" });
  assert.equal(q.aggregate("asset_draft_count").value, 1);
});

test("generation_queued_count counts only queued generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_queued_count").value, 0);
  const g = o.listObjects("Generation")[0];
  o.putObject("Generation", { ...g, status: "queued" });
  assert.equal(q.aggregate("generation_queued_count").value, 1);
});

test("generation_running_count counts only running generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_running_count").value, 0);
  const g = o.listObjects("Generation")[0];
  o.putObject("Generation", { ...g, status: "running" });
  assert.equal(q.aggregate("generation_running_count").value, 1);
});

test("generation_latency_total_ms sums latency of done generations only", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"] };
  ingestBuild(o, { space: "s", dir: "a", manifest: { ...base, durationMs: 100, verification: { ok: true } }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: { ...base, durationMs: 250, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_total_ms").value, 350);
});

test("asset_published_rate is published over draft-or-published, archived excluded", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  const a = o.listObjects("Asset")[0];
  o.putObject("Asset", { ...a, status: "published" });
  assert.equal(q.aggregate("asset_published_rate").value, 1);
  o.putObject("Asset", { ...a, status: "archived" });
  assert.notEqual(q.aggregate("asset_published_rate").value, 1);
});

test("asset_archived_rate is archived over all assets", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("asset_archived_rate").value, 0);
  const a = o.listObjects("Asset")[0];
  o.putObject("Asset", { ...a, status: "archived" });
  assert.equal(q.aggregate("asset_archived_rate").value, 1);
});

test("generation_latency_p99_ms reads the slowest done generation of a small set", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: { ...base, durationMs: 100 }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: { ...base, durationMs: 900 }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p99_ms").value, 900);
});

test("generation_cancelled_rate is cancelled over all generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_cancelled_rate").value, 0);
  const g = o.listObjects("Generation")[0];
  o.putObject("Generation", { ...g, status: "cancelled" });
  assert.equal(q.aggregate("generation_cancelled_rate").value, 1);
});

test("generation_running_rate is running over all generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_running_rate").value, 0);
  const g = o.listObjects("Generation")[0];
  o.putObject("Generation", { ...g, status: "running" });
  assert.equal(q.aggregate("generation_running_rate").value, 1);
});

test("generation_queued_rate is queued over all generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_queued_rate").value, 0);
  const g = o.listObjects("Generation")[0];
  o.putObject("Generation", { ...g, status: "queued" });
  assert.equal(q.aggregate("generation_queued_rate").value, 1);
});

test("asset_draft_rate is draft over all assets", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 1 };
  ingestBuild(o, { space: "s", dir: "ok", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  const q = new QueryEngine({ ontology: o });
  const a = o.listObjects("Asset")[0];
  o.putObject("Asset", { ...a, status: "draft" });
  assert.equal(q.aggregate("asset_draft_rate").value, 1);
  o.putObject("Asset", { ...a, status: "published" });
  assert.equal(q.aggregate("asset_draft_rate").value, 0);
});

test("generation_latency_p90_ms is the nearest-rank 90th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p90_ms").value, 900);
});

test("generation_latency_p75_ms is the nearest-rank 75th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p75_ms").value, 800);
});

test("generation_latency_p25_ms is the nearest-rank 25th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p25_ms").value, 300);
});

test("generation_latency_p10_ms is the nearest-rank 10th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p10_ms").value, 100);
});

test("generation_latency_p5_ms is the nearest-rank 5th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p5_ms").value, 100);
});

test("generation_latency_p20_ms is the nearest-rank 20th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p20_ms").value, 200);
});

test("generation_latency_p30_ms is the nearest-rank 30th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p30_ms").value, 300);
});

test("generation_latency_p40_ms is the nearest-rank 40th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p40_ms").value, 400);
});

test("generation_latency_p60_ms is the nearest-rank 60th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p60_ms").value, 600);
});

test("generation_latency_p80_ms is the nearest-rank 80th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p80_ms").value, 800);
});

test("generation_latency_p70_ms is the nearest-rank 70th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p70_ms").value, 700);
});

test("generation_latency_p85_ms is the nearest-rank 85th percentile of done latencies", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (let i = 1; i <= 10; i++) {
    ingestBuild(o, { space: "s", dir: `d${i}`, manifest: { intent: `x${i}`, createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: i * 100, verification: { ok: true } }, userId: "u" });
  }
  const q = new QueryEngine({ ontology: o });
  assert.equal(q.aggregate("generation_latency_p85_ms").value, 900);
});

test("asset_bytes_total sums known asset sizes", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html", "b.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u", bytesOf: (f) => (f === "a.html" ? 100 : 25) });
  assert.equal(q.aggregate("asset_bytes_total").value, 125);
});

test("asset_bytes_max is the largest known asset size", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html", "b.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u", bytesOf: (f) => (f === "a.html" ? 100 : 25) });
  assert.equal(q.aggregate("asset_bytes_max").value, 100);
});

test("asset_bytes_min is the smallest known asset size", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html", "b.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u", bytesOf: (f) => (f === "a.html" ? 100 : 25) });
  assert.equal(q.aggregate("asset_bytes_min").value, 25);
});

test("asset_bytes_avg is the mean known asset size", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html", "b.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u", bytesOf: (f) => (f === "a.html" ? 100 : 20) });
  assert.equal(q.aggregate("asset_bytes_avg").value, 60);
});

test("generation_done_rate is done over all generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"] };
  ingestBuild(o, { space: "s", dir: "a", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: { ...base, verification: { ok: false } }, userId: "u" });
  assert.equal(q.aggregate("generation_done_rate").value, 0.5);
});

test("generation_failed_rate is failed over all generations", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"] };
  ingestBuild(o, { space: "s", dir: "a", manifest: { ...base, verification: { ok: true } }, userId: "u" });
  ingestBuild(o, { space: "s", dir: "b", manifest: { ...base, verification: { ok: false } }, userId: "u" });
  assert.equal(q.aggregate("generation_failed_rate").value, 0.5);
});

test("asset_published_bytes_total sums only published asset sizes", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html", "b.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u", bytesOf: (f) => (f === "a.html" ? 100 : 25) });
  assert.equal(q.aggregate("asset_published_bytes_total").value, 0);
  const a = o.getObject("Asset", "a:s/a/a.html");
  o.putObject("Asset", { ...a, status: "published", publishedAt: "2026-01-02T00:00:00Z" });
  assert.equal(q.aggregate("asset_published_bytes_total").value, 100);
});

test("asset_archived_bytes_total sums only archived asset sizes", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html", "b.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u", bytesOf: (f) => (f === "a.html" ? 100 : 25) });
  assert.equal(q.aggregate("asset_archived_bytes_total").value, 0);
  const b = o.getObject("Asset", "a:s/a/b.html");
  o.putObject("Asset", { ...b, status: "archived", archivedAt: "2026-01-02T00:00:00Z" });
  assert.equal(q.aggregate("asset_archived_bytes_total").value, 25);
});

test("asset_draft_bytes_total sums only draft asset sizes", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html", "b.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u", bytesOf: (f) => (f === "a.html" ? 100 : 25) });
  const drafts = q.aggregate("asset_draft_bytes_total").value;
  const b = o.getObject("Asset", "a:s/a/b.html");
  o.putObject("Asset", { ...b, status: "archived", archivedAt: "2026-01-02T00:00:00Z" });
  assert.equal(q.aggregate("asset_draft_bytes_total").value, drafts - 25);
});

test("asset status metrics partition the totals (counts and bytes)", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html", "b.html", "c.html"], verification: { ok: true } };
  ingestBuild(o, { space: "s", dir: "a", manifest: base, userId: "u", bytesOf: (f) => ({ "a.html": 100, "b.html": 25, "c.html": 7 })[f] });
  o.putObject("Asset", { ...o.getObject("Asset", "a:s/a/b.html"), status: "archived", archivedAt: "2026-01-02T00:00:00Z" });
  o.putObject("Asset", { ...o.getObject("Asset", "a:s/a/c.html"), status: "published", publishedAt: "2026-01-02T00:00:00Z" });
  const v = (n) => q.aggregate(n).value;
  assert.equal(v("asset_published_count") + v("asset_archived_count") + v("asset_draft_count"), v("asset_count"));
  assert.equal(v("asset_published_bytes_total") + v("asset_archived_bytes_total") + v("asset_draft_bytes_total"), v("asset_bytes_total"));
  assert.equal(v("asset_bytes_total"), 132);
});

test("generation status counts partition generation_count and rates sum to 1", async () => {
  const { Ontology } = await import("../src/ontology/registry.js");
  const { QueryEngine } = await import("../src/ontology/query.js");
  const { seedConjureOntology } = await import("../src/ontology/conjure.js");
  const { ingestBuild } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  const q = new QueryEngine({ ontology: o });
  const base = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"] };
  for (const [dir, ok] of [["a", true], ["b", false], ["c", true], ["d", false]]) {
    ingestBuild(o, { space: "s", dir, manifest: { ...base, verification: { ok } }, userId: "u" });
  }
  const g = o.listObjects("Generation");
  o.putObject("Generation", { ...g[0], status: "cancelled" });
  o.putObject("Generation", { ...g[1], status: "running" });
  o.putObject("Generation", { ...g[2], status: "queued" });
  const v = (n) => q.aggregate(n).value;
  const names = ["done", "failed", "cancelled", "running", "queued"];
  assert.equal(names.reduce((s, n) => s + v(`generation_${n}_count`), 0), v("generation_count"));
  const rateSum = names.reduce((s, n) => s + v(`generation_${n}_rate`), 0);
  assert.ok(Math.abs(rateSum - 1) < 1e-9, `rates sum to ${rateSum}`);
});

test("buildStats skips symlinked and oversized conjure.json instead of reading them", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-stats-sk-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const good = { intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m", files: ["a.html"], durationMs: 10, verification: { ok: true } };
  await fs.mkdir(path.join(dir, "ok"));
  await fs.writeFile(path.join(dir, "ok", "conjure.json"), JSON.stringify(good));
  await fs.mkdir(path.join(dir, "link"));
  await fs.writeFile(path.join(dir, "target.json"), JSON.stringify(good));
  await fs.symlink(path.join(dir, "target.json"), path.join(dir, "link", "conjure.json"));
  await fs.mkdir(path.join(dir, "big"));
  await fs.writeFile(path.join(dir, "big", "conjure.json"), JSON.stringify({ ...good, pad: "x".repeat(1024 * 1024 + 10) }));
  const s = await buildStats(dir);
  assert.equal(s.builds, 1);
  assert.equal(s.skipped, 2);
  assert.equal(s.count, 1);
});

test("buildStats ignores plain files and folders without a manifest, and counts rejected manifests as skipped", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-stats-mix-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "out");
  await fs.mkdir(path.join(root, "good"), { recursive: true });
  await fs.mkdir(path.join(root, "empty"), { recursive: true });
  await fs.mkdir(path.join(root, "arr"), { recursive: true });
  await fs.writeFile(path.join(root, "stray.txt"), "not a build");
  await fs.writeFile(
    path.join(root, "good", "conjure.json"),
    JSON.stringify({ intent: "x", createdAt: "2026-01-01T00:00:00Z", provider: "p", model: "m1", files: ["a.html"], durationMs: 100, verification: { ok: true } }),
  );
  await fs.writeFile(path.join(root, "arr", "conjure.json"), "[]");
  const s = await buildStats(root);
  assert.equal(s.builds, 1);
  assert.equal(s.count, 1);
  assert.equal(s.skipped + s.builds, 2, "array manifest is skipped or ingested, never silently lost");
});
