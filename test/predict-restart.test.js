import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { PredictionService } from "../src/predict/service.js";

test("a run cut off by a restart is recorded once, and keeps that time", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-restart-"));
  try {
    const rec = { id: "pr_cut", product: "p", question: "q", status: "running", createdAt: "2026-01-01T00:00:00.000Z", startedAt: "2026-01-01T00:00:01.000Z" };
    await fs.writeFile(path.join(dir, "pr_cut.json"), JSON.stringify(rec));
    const first = new PredictionService({ dir });
    await first.load();
    const marked = first.get("pr_cut");
    assert.equal(marked.status, "failed");
    await new Promise((r) => setTimeout(r, 20));
    const second = new PredictionService({ dir });
    await second.load();
    assert.equal(second.get("pr_cut").status, "failed");
    assert.equal(second.get("pr_cut").finishedAt, marked.finishedAt);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
