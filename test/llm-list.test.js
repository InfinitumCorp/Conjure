import { test } from "node:test";
import assert from "node:assert/strict";
import { CustomProvider } from "../src/llm-custom.js";

const entry = { name: "local", kind: "openai", baseUrl: "http://model/v1", smart: "auto", fast: [], priority: 40, headers: {} };
const listing = (ids) => new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }));

test("a model list that failed is asked for again after a minute", async () => {
  let t = 0, up = false;
  const p = new CustomProvider(entry, {
    env: {}, now: () => t,
    fetchImpl: async () => { if (!up) throw new Error("connection refused"); return listing(["qwen3:8b"]); },
  });
  assert.deepEqual(await p.candidates("smart"), []);
  up = true;
  t = 61_000;
  assert.deepEqual(await p.candidates("smart"), ["qwen3:8b"]);
});

test("a failed refresh keeps the models already listed", async () => {
  let t = 0, up = true;
  const p = new CustomProvider(entry, {
    env: {}, now: () => t,
    fetchImpl: async () => { if (!up) throw new Error("connection refused"); return listing(["qwen3:8b"]); },
  });
  assert.deepEqual(await p.candidates("smart"), ["qwen3:8b"]);
  up = false;
  t = 7 * 3600_000;
  assert.deepEqual(await p.candidates("smart"), ["qwen3:8b"]);
});
