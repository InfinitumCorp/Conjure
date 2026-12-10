import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

for (const k of ["CONJURE_MOCK", "GEMINI_API_KEY", "GOOGLE_API_KEY", "ANTHROPIC_API_KEY", "CONJURE_LLM_AUTH"]) delete process.env[k];

test("cancelling a forecast aborts the model request in flight", async () => {
  let asked, hungUp;
  const received = new Promise((r) => (asked = r));
  const closed = new Promise((r) => (hungUp = r));
  // A model server that never answers.
  const model = http.createServer((_req, res) => {
    res.on("close", hungUp);
    asked();
  });
  await new Promise((r) => model.listen(0, "127.0.0.1", r));
  process.env.CONJURE_LLM_URL = `http://127.0.0.1:${model.address().port}/v1`;
  try {
    const { PredictionService } = await import("../src/predict/service.js");
    const service = new PredictionService({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "conjure-cancel-")) });
    await service.load();
    const finished = new Promise((r) => (service.onFinish = r));
    const rec = await service.create({ product: "p", question: "Will it rain?" });
    await received;
    assert.equal(service.cancel(rec), true);
    await closed;
    assert.equal((await finished).status, "cancelled");
    await new Promise((r) => setImmediate(r));
    assert.equal(service.stats().running, 0);
  } finally {
    model.closeAllConnections();
    model.close();
  }
}, { timeout: 45_000 });
