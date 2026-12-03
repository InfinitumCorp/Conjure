// Saving a prediction run record must survive overlapping saves of the same record. Two interview
// answers (or a run's progress save and its final save) can finish at the same moment; before the
// fix they shared one temp file, so the second rename failed with ENOENT and the answer was lost.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PredictionService } from "../src/predict/service.js";

function record(id, n) {
  return { id, product: "test", question: "q", status: "done", createdAt: new Date().toISOString(), n };
}

test("40 overlapping saves of one record all succeed and the file holds the newest state", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-predict-save-"));
  try {
    const svc = new PredictionService({ dir, concurrency: 1 });
    const rec = record("pr_overlap", 0);
    const saves = [];
    for (let i = 1; i <= 40; i++) {
      rec.n = i;
      saves.push(svc.save(rec));
    }
    const results = await Promise.allSettled(saves);
    const failed = results.filter((r) => r.status === "rejected").map((r) => String(r.reason?.code || r.reason?.message));
    assert.deepEqual(failed, [], "no overlapping save may fail");

    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, "pr_overlap.json"), "utf8"));
    assert.equal(onDisk.n, 40, "the file must hold the newest state, not an earlier snapshot");
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")), [], "no temp file may be left behind");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed save leaves no temp file and the next save still works", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-predict-save-"));
  try {
    const svc = new PredictionService({ dir, concurrency: 1 });
    const bad = record("pr_bad", 1);
    bad.huge = 1n; // JSON.stringify throws on BigInt, so this save must reject
    await assert.rejects(svc.save(bad));
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")), [], "no temp file may be left behind");

    delete bad.huge;
    bad.n = 2;
    await svc.save(bad);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "pr_bad.json"), "utf8")).n, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a corrupt run record is skipped on load, named in the warning, and the good records still load", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-predict-load-"));
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const good = record("pr_good", 7);
    fs.writeFileSync(path.join(dir, "pr_good.json"), JSON.stringify(good));
    fs.writeFileSync(path.join(dir, "pr_cut.json"), '{"id":"pr_cut","status":"do');
    const svc = new PredictionService({ dir, concurrency: 1 });
    await svc.load();
    assert.equal(svc.records.get("pr_good")?.n, 7, "a valid record still loads");
    assert.equal(svc.records.has("pr_cut"), false, "a corrupt record is not shown");
    assert.deepEqual(svc.skipped, ["pr_cut.json"]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /pr_cut\.json is not valid JSON/);
    assert.equal(fs.readFileSync(path.join(dir, "pr_cut.json"), "utf8"), '{"id":"pr_cut","status":"do', "the corrupt file is left as it is");
  } finally {
    console.warn = realWarn;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
