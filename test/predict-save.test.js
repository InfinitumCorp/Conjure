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
