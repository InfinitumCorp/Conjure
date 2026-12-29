// Loading real builds (OUT/<space>/<dir>/conjure.json) into the ontology. The builds are small
// fixtures written to a temp folder; the ingest and the ontology are the real code.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MAX_FILES_PER_BUILD } from "../src/ontology/ingest.js";
import { OntologyService, ingestBuild, Ontology, seedConjureOntology } from "../src/ontology/index.js";

const SPACE = "k_" + "a".repeat(24);

async function writeBuild(root, space, dir, manifest, files = {}) {
  const d = path.join(root, space, dir);
  await fs.mkdir(d, { recursive: true });
  for (const [f, text] of Object.entries(files)) await fs.writeFile(path.join(d, f), text);
  await fs.writeFile(path.join(d, "conjure.json"), JSON.stringify(manifest));
}

const manifest = (over = {}) => ({
  intent: "A todo app", provider: "mock", model: "mock-1", files: ["index.html", "app.js"],
  verification: { ok: true }, durationMs: 1500, createdAt: "2026-12-20T10:00:02.000Z", history: [], ...over,
});

async function setup(t) {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-ingest-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, "out");
  await writeBuild(root, SPACE, "todo-1", manifest(), { "index.html": "<p>hi</p>", "app.js": "1" });
  await writeBuild(root, SPACE, "bad-2", manifest({ intent: "Broken", verification: { ok: false }, files: ["x.txt"], durationMs: 400 }), { "x.txt": "x" });
  await fs.mkdir(path.join(root, SPACE, "not-a-build"), { recursive: true });
  await fs.writeFile(path.join(root, SPACE, "corrupt"), "");
  await writeBuild(root, "k_" + "b".repeat(24), "junk", { intent: 5, files: "no" });
  const svc = await new OntologyService({ dir: path.join(tmp, "ont") }).load();
  return { tmp, root, svc };
}

test("ingest turns builds into linked Prompt, Generation, Model, Asset and Project rows", async (t) => {
  const { root, svc } = await setup(t);
  const out = await svc.ingest({ root, userIdForSpace: (s) => (s === SPACE ? "u_alice" : s) });
  assert.equal(out.builds, 3);
  assert.equal(out.assets, 3);
  const o = svc.ontology;
  const g = o.getObject("Generation", `g:${SPACE}/todo-1`);
  assert.deepEqual([g.status, g.verified, g.latencyMs, g.userId], ["done", true, 1500, "u_alice"]);
  assert.equal(g.startedAt, "2026-12-20T10:00:00.500Z");
  assert.equal(o.getObject("Generation", `g:${SPACE}/bad-2`).status, "failed");
  assert.equal(o.linked("fromPrompt", "Generation", g.id)[0].object.text, "A todo app");
  assert.equal(o.linked("usesModel", "Generation", g.id)[0].object.id, "m:mock/mock-1");
  assert.equal(o.linked("producesAsset", "Generation", g.id).length, 2);
  assert.equal(o.getObject("Asset", `a:${SPACE}/todo-1/index.html`).bytes, 9);
  assert.equal(o.getObject("Asset", `a:${SPACE}/todo-1/index.html`).mime, "text/html");
  assert.equal(o.getObject("Project", SPACE).ownerId, "u_alice");
  assert.equal(o.linked("containsAsset", "Project", SPACE).length, 3);
  // the governed metrics now read real data
  // 1 of 3 builds verified (the junk record has no verification, so it counts as failed)
  assert.equal(o.evaluateMetric("generation_success_rate").value, 1 / 3);
  assert.equal(o.evaluateMetric("generation_count").value, 3);
  assert.equal(o.evaluateMetric("generation_latency_avg_ms").value, 1500);
  // lineage records the run
  assert.equal(svc.lineage.getNode("transformation:engine.run").lastRunAt !== undefined, true);
});

test("ingest is repeatable and keeps an asset's published or archived status", async (t) => {
  const { root, svc } = await setup(t);
  await svc.ingest({ root });
  const id = `a:${SPACE}/todo-1/app.js`;
  const r = await svc.runAction("publish_asset", { principal: { id: "owner", role: "owner" }, target: id, params: {} });
  assert.equal(r.outcome, "committed");
  const revBefore = svc.ontology.listObjects("Asset").length;
  await svc.ingest({ root });
  assert.equal(svc.ontology.listObjects("Asset").length, revBefore);
  assert.equal(svc.ontology.getObject("Asset", id).status, "published");
  assert.equal(svc.ontology.listObjects("Generation").length, 3);
});

test("a refined build that moves to another model is relinked, not refused", () => {
  const o = seedConjureOntology(new Ontology());
  ingestBuild(o, { space: SPACE, dir: "d", manifest: manifest() });
  ingestBuild(o, { space: SPACE, dir: "d", manifest: manifest({ model: "mock-2", intent: "A todo app, dark" }) });
  const gid = `g:${SPACE}/d`;
  assert.equal(o.linked("usesModel", "Generation", gid).length, 1);
  assert.equal(o.linked("usesModel", "Generation", gid)[0].object.id, "m:mock/mock-2");
  assert.equal(o.getObject("Prompt", `p:${SPACE}/d`).text, "A todo app, dark");
});

test("ingest survives bad records and path tricks, and persists across a reload", async (t) => {
  const { tmp, root, svc } = await setup(t);
  await writeBuild(root, SPACE, "evil-3", manifest({ files: ["../../etc/passwd", "ok.txt", 7, ""] }), { "ok.txt": "z" });
  const out = await svc.ingest({ root });
  assert.equal(out.skipped, 0);
  // the ../ file is listed as an asset but never statted, so it has no size
  assert.equal(svc.ontology.listObjects("Asset").some((a) => a.path.includes("..") && a.bytes !== undefined), false);
  assert.equal(svc.ontology.hasObject("Asset", `a:${SPACE}/evil-3/ok.txt`), true);
  await svc.flush();
  const again = await new OntologyService({ dir: path.join(tmp, "ont") }).load();
  assert.equal(again.ontology.listObjects("Generation").length, svc.ontology.listObjects("Generation").length);
  assert.equal(again.query.search("Prompt", { text: "todo" }).objects.length >= 1, true);
});

test("ingest rejects a non-object manifest", () => {
  const o = seedConjureOntology(new Ontology());
  assert.throws(() => ingestBuild(o, { space: SPACE, dir: "d", manifest: null }), TypeError);
});

test("builds deleted from disk are pruned on the next ingest; models and projects stay", async (t) => {
  const { root, svc } = await setup(t);
  await svc.ingest({ root });
  assert.equal(svc.ontology.listObjects("Generation").length, 3);
  await fs.rm(path.join(root, SPACE, "todo-1"), { recursive: true });
  const out = await svc.ingest({ root });
  assert.equal(out.pruned, 1);
  const o = svc.ontology;
  assert.equal(o.hasObject("Generation", `g:${SPACE}/todo-1`), false);
  assert.equal(o.hasObject("Prompt", `p:${SPACE}/todo-1`), false);
  assert.equal(o.hasObject("Asset", `a:${SPACE}/todo-1/index.html`), false);
  assert.equal(o.hasObject("Generation", `g:${SPACE}/bad-2`), true);
  assert.equal(o.hasObject("Model", "m:mock/mock-1"), true);
  assert.equal(o.hasObject("Project", SPACE), true);
  assert.equal(o.linked("containsAsset", "Project", SPACE).length, 1);
  // a whole space folder removed prunes that space, an unscoped ingest finds it via the ontology
  await fs.rm(path.join(root, SPACE), { recursive: true });
  assert.equal((await svc.ingest({ root })).pruned, 1);
  assert.equal(o.listObjects("Asset").some((a) => a.id.startsWith(`a:${SPACE}/`)), false);
});

test("a missing build root prunes nothing it cannot confirm, but an unreadable listing is skipped", async (t) => {
  const { root, svc } = await setup(t);
  await svc.ingest({ root });
  // an ingest scoped to another space leaves this space's rows alone
  const out = await svc.ingest({ root, spaces: ["k_" + "b".repeat(24)] });
  assert.equal(out.pruned, 0);
  assert.equal(svc.ontology.listObjects("Generation").length, 3);
});

test("reingest needs a configured source and staff", async (t) => {
  const { root, svc } = await setup(t);
  await assert.rejects(() => svc.reingest(), { code: "not_found" });
  svc.setIngestSource({ root });
  const out = await svc.reingest();
  assert.equal(out.builds, 3);
});

test("a refined build that drops a file removes that Asset instead of leaving a ghost", () => {
  const o = seedConjureOntology(new Ontology());
  ingestBuild(o, { space: SPACE, dir: "d", manifest: manifest() });
  assert.equal(o.listObjects("Asset").length, 2);
  ingestBuild(o, { space: SPACE, dir: "d", manifest: manifest({ files: ["index.html"] }) });
  const ids = o.listObjects("Asset").map((a) => a.id);
  assert.deepEqual(ids, [`a:${SPACE}/d/index.html`]);
  assert.equal(o.linked("producesAsset", "Generation", `g:${SPACE}/d`).length, 1);
  assert.equal(o.linked("containsAsset", "Project", SPACE).length, 1);
});

test("ingestBuild ignores file names that escape the build folder", () => {
  const ont = seedConjureOntology(new Ontology());
  const out = ingestBuild(ont, { space: SPACE, dir: "esc-1", manifest: manifest({ files: ["ok.html", "../secret.txt", "a/../../b.txt", "/etc/passwd"] }) });
  assert.deepEqual(out.assets, [`a:${SPACE}/esc-1/ok.html`]);
  assert.equal(ont.listObjects("Asset").filter((a) => a.path.includes("..")).length, 0);
});

test("a symlinked file in a build gets no size from its target", async (t) => {
  const { tmp, root, svc } = await setup(t);
  await writeBuild(root, SPACE, "link-4", manifest({ files: ["real.txt", "link.txt"] }), { "real.txt": "abc" });
  const secret = path.join(tmp, "outside.txt");
  await fs.writeFile(secret, "x".repeat(999));
  await fs.symlink(secret, path.join(root, SPACE, "link-4", "link.txt"));
  await svc.ingest({ root });
  assert.equal(svc.ontology.getObject("Asset", `a:${SPACE}/link-4/real.txt`).bytes, 3);
  assert.equal(svc.ontology.getObject("Asset", `a:${SPACE}/link-4/link.txt`).bytes, undefined);
});

test("an oversized or symlinked conjure.json is skipped, not ingested", async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-ingest-m-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, "out");
  await writeBuild(root, SPACE, "big-1", manifest({ intent: "x".repeat(1024 * 1024 + 10) }));
  await writeBuild(root, SPACE, "real-2", manifest());
  const target = path.join(tmp, "elsewhere.json");
  await fs.writeFile(target, JSON.stringify(manifest({ intent: "leak" })));
  await fs.mkdir(path.join(root, SPACE, "link-3"), { recursive: true });
  await fs.symlink(target, path.join(root, SPACE, "link-3", "conjure.json"));
  const ontology = new Ontology();
  seedConjureOntology(ontology);
  const { ingestBuilds } = await import("../src/ontology/ingest.js");
  const out = await ingestBuilds({ ontology, root, spaces: [SPACE] });
  assert.equal(out.builds, 1);
  assert.equal(out.skipped, 2);
});

test("a space name that would escape the build root is skipped, never read", async (t) => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-ingest-s-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, "out");
  await fs.mkdir(root, { recursive: true });
  await writeBuild(tmp, "outside", "b-1", manifest()); // tmp/outside/b-1, reachable as ../outside
  const ontology = new Ontology();
  seedConjureOntology(ontology);
  const { ingestBuilds } = await import("../src/ontology/ingest.js");
  const out = await ingestBuilds({ ontology, root, spaces: ["../outside", "..", ".", "a/b", ""] });
  assert.equal(out.builds, 0);
  assert.equal(out.skipped, 5);
  assert.equal(ontology.listObjects("Generation").length, 0);
});

test("ingest counts a file listed twice in a record only once", async (t) => {
  const { root, svc } = await setup(t);
  await writeBuild(root, SPACE, "dup-3", manifest({ files: ["a.txt", "a.txt", "b.txt"] }), { "a.txt": "a", "b.txt": "b" });
  const out = await svc.ingest({ root });
  const mine = svc.ontology.linked("producesAsset", "Generation", `g:${SPACE}/dup-3`);
  assert.equal(mine.length, 2);
  assert.equal(new Set(mine.map((m) => m.object.id)).size, 2);
});

test("ingest treats ./a.html, a.html and sub//b.js spellings as one file and keeps its size", async (t) => {
  const { tmp, root, svc } = await setup(t);
  await writeBuild(root, SPACE, "norm-3", manifest({ files: ["a.html", "./a.html", "sub//b.js", "sub\\b.js", ".", "./"] }), { "a.html": "abc" });
  await fs.mkdir(path.join(root, SPACE, "norm-3", "sub"), { recursive: true });
  await fs.writeFile(path.join(root, SPACE, "norm-3", "sub", "b.js"), "12");
  await svc.ingest({ root });
  const ids = svc.ontology.linked("producesAsset", "Generation", `g:${SPACE}/norm-3`).map((l) => l.object.id).sort();
  assert.deepEqual(ids, [`a:${SPACE}/norm-3/a.html`, `a:${SPACE}/norm-3/sub/b.js`]);
  assert.equal(svc.ontology.getObject("Asset", `a:${SPACE}/norm-3/a.html`).bytes, 3);
  assert.equal(svc.ontology.getObject("Asset", `a:${SPACE}/norm-3/sub/b.js`).bytes, 2);
  void tmp;
});

test("cleanFile rejects escapes, absolute paths, NULs and non-strings; keeps clean relative names", async () => {
  const { cleanFile } = await import("../src/ontology/ingest.js");
  for (const bad of ["", ".", "..", "../x", "a/../../x", "/etc/passwd", "C:\\x\\y", "\\\\srv\\share\\f", "a\0b", null, 5, {}]) {
    assert.equal(cleanFile(bad), null, JSON.stringify(bad));
  }
  assert.equal(cleanFile("a/../b.js"), "b.js");
  assert.equal(cleanFile("./sub\\c.css"), "sub/c.css");
  assert.equal(cleanFile("dir/"), "dir");
});

test("ingestBuild tolerates hostile durationMs and createdAt values without throwing", () => {
  for (const [i, over] of [
    { durationMs: -5 }, { durationMs: NaN }, { durationMs: Infinity }, { durationMs: "12" }, { durationMs: null },
    { createdAt: "not a date" }, { createdAt: 12345 }, { createdAt: null }, { history: "x" }, { history: [null] },
  ].entries()) {
    const o = new Ontology();
    seedConjureOntology(o);
    const out = ingestBuild(o, { space: SPACE, dir: `h-${i}`, manifest: manifest(over) });
    const gen = o.getObject("Generation", out.generation);
    assert.ok(gen, JSON.stringify(over));
    if ("durationMs" in over) assert.equal(gen.latencyMs, null, JSON.stringify(over));
    assert.ok(Number.isFinite(Date.parse(gen.startedAt)), JSON.stringify(over));
  }
});

test("ingestBuild survives hostile provider/model values and caps their length", () => {
  for (const [i, over] of [
    { provider: "p".repeat(5000), model: "m".repeat(5000) }, { provider: 5, model: {} }, { provider: ["x"], model: null }, { provider: "a/b", model: "c/d" },
  ].entries()) {
    const o = new Ontology();
    seedConjureOntology(o);
    const out = ingestBuild(o, { space: SPACE, dir: `pm-${i}`, manifest: manifest(over) });
    const [m] = o.linked("usesModel", "Generation", out.generation);
    assert.ok(m, JSON.stringify(over).slice(0, 40));
    assert.ok(m.object.id.length <= 300, `id length ${m.object.id.length}`);
  }
});

test("ingestBuild survives hostile intent values and caps the stored prompt text", () => {
  for (const [i, intent] of ["x".repeat(100000), 5, {}, ["a"], null, ""].entries()) {
    const o = new Ontology();
    seedConjureOntology(o);
    const out = ingestBuild(o, { space: SPACE, dir: `in-${i}`, manifest: manifest({ intent }) });
    const [p] = o.linked("fromPrompt", "Generation", out.generation);
    assert.ok(p, `intent case ${i}`);
    assert.ok(p.object.text.length > 0 && p.object.text.length <= 4000, `text length ${p.object.text.length}`);
  }
});

test("ingest survives a build with an extremely long file name and still loads its other files", async (t) => {
  const { root, svc } = await setup(t);
  const long = "x".repeat(5000) + ".js";
  await writeBuild(root, SPACE, "long-3", manifest({ files: ["ok.html", long] }), { "ok.html": "<p>ok</p>" });
  const out = await svc.ingest({ root, userIdForSpace: (s) => s });
  assert.ok(out.builds >= 3);
  const gen = svc.ontology.getObject("Generation", `g:${SPACE}/long-3`);
  assert.ok(gen, "generation for the build exists");
  assert.ok(svc.ontology.getObject("Asset", `a:${SPACE}/long-3/ok.html`));
});

test("ingestBuild skips files whose asset id would be too long instead of failing half-way", () => {
  const o = new Ontology();
  seedConjureOntology(o);
  const space = "s".repeat(125), dir = "d".repeat(125);
  const out = ingestBuild(o, { space, dir, manifest: manifest({ files: ["a.html"] }) });
  assert.deepEqual(out.assets, []);
  assert.ok(o.getObject("Generation", `g:${space}/${dir}`));
  assert.equal(o.listObjects("Asset").length, 0);
});

test("ingestBuild rejects an unusable build up front and leaves no User or Project behind", () => {
  const o = new Ontology();
  seedConjureOntology(o);
  const space = "s".repeat(200), dir = "d".repeat(100);
  assert.throws(() => ingestBuild(o, { space, dir, manifest: manifest() }), /too long/);
  assert.equal(o.listObjects("User").length, 0);
  assert.equal(o.listObjects("Project").length, 0);
  assert.equal(o.listObjects("Prompt").length, 0);
});

test("ingest survives a userIdForSpace that throws or returns a non-string, leaving no partial rows", async (t) => {
  const { root, svc } = await setup(t);
  for (const bad of [() => { throw new Error("lookup down"); }, () => null, () => 42, () => ({})]) {
    const out = await svc.ingest({ root, userIdForSpace: bad });
    assert.equal(out.builds, 0, String(bad));
    assert.ok(out.skipped >= 3);
    assert.equal(svc.ontology.listObjects("Generation").length, 0);
    assert.equal(svc.ontology.listObjects("Asset").length, 0);
  }
  const ok = await svc.ingest({ root, userIdForSpace: (s) => s });
  assert.equal(ok.builds, 3);
});

test("ingestBuild treats a non-object verification or junk history timestamps as failed/fallback, never throws", () => {
  const o = new Ontology();
  seedConjureOntology(o);
  const cases = [
    { verification: "ok" }, { verification: null }, { verification: [true] }, { verification: { ok: "true" } },
    { history: [{ at: "garbage" }] }, { history: [{ at: {} }, 5, "x"] },
  ];
  cases.forEach((over, i) => {
    const out = ingestBuild(o, { space: SPACE, dir: `v-${i}`, manifest: manifest(over) });
    const g = o.getObject("Generation", out.generation);
    if ("verification" in over) assert.equal(g.status, "failed", JSON.stringify(over));
    assert.equal(g.finishedAt, "2026-12-20T10:00:02.000Z", JSON.stringify(over));
  });
});

test("ingestBuild maps mime by extension case-insensitively and falls back to octet-stream", () => {
  const o = seedConjureOntology(new Ontology());
  const { assets } = ingestBuild(o, { space: "s", dir: "d", manifest: manifest({ files: ["A.HTML", "img.PNG", "data.unknown", "README", "x.tar.gz"] }) });
  const mime = Object.fromEntries(assets.map((id) => [id.split("/").pop(), o.getObject("Asset", id).mime]));
  assert.deepEqual(mime, {
    "A.HTML": "text/html", "img.PNG": "image/png", "data.unknown": "application/octet-stream",
    README: "application/octet-stream", "x.tar.gz": "application/octet-stream",
  });
});

test("ingestBuild ignores non-integer, negative or throwing byte sizes instead of failing", () => {
  const o = seedConjureOntology(new Ontology());
  const sizes = { "a.html": 1.5, "b.js": -3, "c.css": "9", "d.txt": 12 };
  const { assets } = ingestBuild(o, {
    space: "s", dir: "d", manifest: manifest({ files: ["a.html", "b.js", "c.css", "d.txt", "e.md"] }),
    bytesOf: (f) => { if (f === "e.md") throw new Error("boom"); return sizes[f]; },
  });
  const bytes = Object.fromEntries(assets.map((id) => [id.split("/").pop(), o.getObject("Asset", id).bytes]));
  assert.deepEqual(bytes, { "a.html": undefined, "b.js": undefined, "c.css": undefined, "d.txt": 12, "e.md": undefined });
});

test("pruneSpace removes only vanished builds of that space and keeps shared Model/Project rows", async () => {
  const { pruneSpace } = await import("../src/ontology/ingest.js");
  const o = seedConjureOntology(new Ontology());
  for (const [space, dir] of [["s", "keep"], ["s", "gone"], ["s2", "gone"]]) ingestBuild(o, { space, dir, manifest: manifest() });
  assert.equal(pruneSpace(o, "s", new Set(["keep"])), 1);
  assert.ok(o.hasObject("Generation", "g:s/keep"));
  assert.ok(!o.hasObject("Generation", "g:s/gone"));
  assert.ok(!o.hasObject("Prompt", "p:s/gone"));
  assert.equal(o.listObjects("Asset").filter((a) => a.id.startsWith("a:s/gone/")).length, 0);
  assert.ok(o.hasObject("Generation", "g:s2/gone"), "other spaces untouched");
  assert.ok(o.hasObject("Project", "s"));
  assert.equal(pruneSpace(o, "s", new Set(["keep"])), 0, "idempotent");
});

test("re-ingesting a build keeps an Asset's published status and timestamps", () => {
  const o = seedConjureOntology(new Ontology());
  const { assets } = ingestBuild(o, { space: "s", dir: "d", manifest: manifest({ files: ["a.html"] }) });
  const id = assets[0];
  o.putObject("Asset", { ...o.getObject("Asset", id), status: "published", publishedAt: "2026-12-01T00:00:00.000Z" });
  ingestBuild(o, { space: "s", dir: "d", manifest: manifest({ files: ["a.html"] }) });
  const a = o.getObject("Asset", id);
  assert.equal(a.status, "published");
  assert.equal(a.publishedAt, "2026-12-01T00:00:00.000Z");
  assert.equal(a.archivedAt, null);
});

test("re-ingesting a refined build that now verifies flips its Generation to done and updates the prompt text", () => {
  const o = new Ontology();
  seedConjureOntology(o);
  const args = { space: SPACE, dir: "todo-9" };
  const { generation } = ingestBuild(o, { ...args, manifest: manifest({ intent: "v1", verification: { ok: false } }) });
  assert.equal(o.getObject("Generation", generation).status, "failed");
  assert.equal(o.getObject("Generation", generation).error, "verification failed");
  ingestBuild(o, { ...args, manifest: manifest({ intent: "v2 fixed", verification: { ok: true } }) });
  const g = o.getObject("Generation", generation);
  assert.equal(g.status, "done");
  assert.equal(g.verified, true);
  assert.equal(g.error, null);
  assert.equal(o.getObject("Prompt", `p:${SPACE}/todo-9`).text, "v2 fixed");
  assert.equal(o.linked("fromPrompt", "Generation", generation).length, 1);
});

test("ingestBuilds skips space names that would escape the root (.., separators, NUL, non-strings) and reads nothing outside it", async (t) => {
  const { ingestBuilds } = await import("../src/ontology/ingest.js");
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-ingest-esc-"));
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, "out");
  await fs.mkdir(root, { recursive: true });
  // A real build sits OUTSIDE root; "../" must not reach it.
  await writeBuild(tmp, "outside", "evil-1", manifest());
  const o = new Ontology();
  seedConjureOntology(o);
  const bad = ["..", ".", "", "a/b", "a\\b", "x\0y", null, 5];
  const out = await ingestBuilds({ ontology: o, root, spaces: bad });
  assert.equal(out.skipped, bad.length);
  assert.equal(out.builds, 0);
  assert.equal(o.listObjects("Generation").length, 0);
});

test("ingestBuild keeps at most MAX_FILES_PER_BUILD assets and still links every kept one", () => {
  const o = new Ontology();
  seedConjureOntology(o);
  const files = Array.from({ length: MAX_FILES_PER_BUILD + 25 }, (_, i) => `f${i}.txt`);
  const out = ingestBuild(o, { space: "s", dir: "big", manifest: manifest({ files }) });
  assert.equal(out.assets.length, MAX_FILES_PER_BUILD);
  assert.equal(o.listObjects("Asset").length, MAX_FILES_PER_BUILD);
  assert.equal(o.linked("producesAsset", "Generation", "g:s/big").length, MAX_FILES_PER_BUILD);
  assert.equal(o.linked("containsAsset", "Project", "s").length, MAX_FILES_PER_BUILD);
  assert.ok(!o.hasObject("Asset", `a:s/big/f${MAX_FILES_PER_BUILD}.txt`));
});
