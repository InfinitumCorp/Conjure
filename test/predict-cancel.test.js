// Stop on a prediction run must end an in-flight model call, not wait for the model server.
// The server here accepts the request and never answers, as a hung open-weights server would.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PredictionService } from "../src/predict/service.js";

const saved = { CONJURE_LLM_URL: process.env.CONJURE_LLM_URL, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, CONJURE_MOCK: process.env.CONJURE_MOCK };
const arrived = [];
let server;
let dir;

async function waitFor(check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return check();
}

before(async () => {
  server = http.createServer((req) => {
    req.resume();
    arrived.push(req.url);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.CONJURE_LLM_URL = `http://127.0.0.1:${server.address().port}/v1`;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.CONJURE_MOCK;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-predict-cancel-"));
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  server?.closeAllConnections();
  server?.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("Stop ends a run whose model call is still waiting on the server", async () => {
  const svc = new PredictionService({ dir, concurrency: 1 });
  const rec = await svc.create({ product: "test", question: "Will the sensor ship in June?", agents: 4, rounds: 1 });
  assert.ok(await waitFor(() => arrived.length > 0, 5000), "the model request reached the server");
  assert.equal(rec.status, "running");

  svc.cancel(rec);

  const ended = await waitFor(() => rec.status !== "running", 3000);
  assert.ok(ended, "the run stopped within 3 seconds of Stop, without waiting for the model server");
  assert.equal(rec.status, "cancelled");
});
