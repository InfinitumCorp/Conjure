// limitFromEnv: a bad env value must fall back to the default. NaN or 0 would make AbortSignal.timeout
// fire at once, so every outbound call would fail. The model-call timeout and the prediction queue's
// concurrency both read env values this way.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { limitFromEnv } from "../src/timeout-signal.js";
import { PredictionService } from "../src/predict/service.js";

function withEnv(name, value, fn) {
  const saved = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return fn();
  } finally {
    if (saved === undefined) delete process.env[name];
    else process.env[name] = saved;
  }
}

test("limitFromEnv takes a positive whole number and falls back on anything else", () => {
  assert.equal(limitFromEnv("120000", 600_000), 120_000);
  assert.equal(limitFromEnv(" 4 ", 2), 4);
  for (const bad of [undefined, null, "", "10m", "two", "0", "-5", "2.5", "Infinity", "NaN"]) {
    assert.equal(limitFromEnv(bad, 600_000), 600_000, `expected ${JSON.stringify(bad)} to fall back`);
  }
});

test("a bad CONJURE_LLM_TIMEOUT_MS does not abort every model call at once", async () => {
  // A fresh module instance reads the env value when it loads.
  const { openaiComplete } = await withEnvAsync("CONJURE_LLM_TIMEOUT_MS", "10m", () =>
    import("../src/predict/openai.js?bad-timeout-env"),
  );
  let seenAborted = null;
  const fetchImpl = async (url, init) => {
    seenAborted = init.signal.aborted;
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }), { status: 200 });
  };
  const complete = openaiComplete({ baseUrl: "http://m/v1", model: "m", apiKey: "", fetchImpl });
  assert.equal(await complete("s", "u", { maxTokens: 5 }), "ok");
  assert.equal(seenAborted, false, "the time limit must not be zero for a bad env value");
});

async function withEnvAsync(name, value, fn) {
  const saved = process.env[name];
  process.env[name] = value;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env[name];
    else process.env[name] = saved;
  }
}

test("CONJURE_PREDICT_CONCURRENCY comes from the env and falls back to 2 on a bad value", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-conc-"));
  try {
    const concurrency = (value) => withEnv("CONJURE_PREDICT_CONCURRENCY", value, () => new PredictionService({ dir }).stats().concurrency);
    assert.equal(concurrency(undefined), 2);
    assert.equal(concurrency("5"), 5);
    // NaN here would stop the queue: `running < NaN` is never true, so no queued run would start.
    for (const bad of ["two", "", "0", "-3", "2.5"]) {
      assert.equal(concurrency(bad), 2, `CONJURE_PREDICT_CONCURRENCY=${JSON.stringify(bad)} must fall back to 2`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
