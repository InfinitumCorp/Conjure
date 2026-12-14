import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PredictionService } from "../src/predict/service.js";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "conjure-usage-"));

test("a forecast cancelled while still queued is reported as finished, once", async () => {
  const dir = await tmp();
  const finished = [];
  const service = new PredictionService({ dir, onFinish: (r) => finished.push(r) });
  try {
    await service.load();
    service.pump = () => {}; // every slot busy: the run stays queued
    const rec = await service.create({ product: "p", question: "Will it rain?", mock: true });
    assert.equal(service.cancel(rec), true);
    assert.equal(service.cancel(rec), false);
    assert.deepEqual(finished.map((r) => [r.id, r.status, r.ms]), [[rec.id, "cancelled", 0]]);
    // cancel() saves in the background; wait for it before removing the folder.
    const file = path.join(dir, `${rec.id}.json`);
    while (JSON.parse(await fs.readFile(file, "utf8")).status !== "cancelled") await new Promise((r) => setTimeout(r, 5));
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("a run cut off by a restart is reported as finished, once", async () => {
  const dir = await tmp();
  try {
    const rec = { id: "pr_cut", product: "p", question: "q", status: "running", createdAt: "2026-01-01T00:00:00.000Z", startedAt: "2026-01-01T00:00:01.000Z" };
    await fs.writeFile(path.join(dir, "pr_cut.json"), JSON.stringify(rec));
    const finished = [];
    const onFinish = (r) => finished.push([r.id, r.status]);
    await new PredictionService({ dir, onFinish }).load();
    await new PredictionService({ dir, onFinish }).load();
    assert.deepEqual(finished, [["pr_cut", "failed"]]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
