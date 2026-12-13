// Refusals that are never read must still release their connection.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { modelUsage } from "../src/predict/openai.js";
import { authHeaders, resetTokenCache } from "../src/llm-auth.js";

// A Response whose stream records whether it was cancelled.
function tracked(status, text = "nope") {
  const state = { cancelled: false };
  const stream = new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode(text)); },
    cancel() { state.cancelled = true; },
  });
  return { res: new Response(stream, { status }), state };
}

const saved = process.env.CONJURE_LLM_AUTH;
afterEach(() => {
  resetTokenCache();
  if (saved === undefined) delete process.env.CONJURE_LLM_AUTH;
  else process.env.CONJURE_LLM_AUTH = saved;
});

test("modelUsage releases a non-ok /usage reply and returns null", async () => {
  delete process.env.CONJURE_LLM_AUTH;
  const { res, state } = tracked(503);
  assert.equal(await modelUsage({ baseUrl: "http://g/v1", apiKey: "k", fetchImpl: async () => res }), null);
  assert.equal(state.cancelled, true);
});

test("modelUsage still reads an ok reply", async () => {
  delete process.env.CONJURE_LLM_AUTH;
  const u = await modelUsage({ baseUrl: "http://g/v1", apiKey: "k", fetchImpl: async () => new Response(JSON.stringify({ day: "d", used: 1, limit: 5, remaining: 4 })) });
  assert.equal(u.remaining, 4);
});

test("the VM token fetch releases a refused metadata reply and still reports the status", async () => {
  process.env.CONJURE_LLM_AUTH = "yandex-vm";
  resetTokenCache();
  const { res, state } = tracked(403);
  await assert.rejects(authHeaders("", { fetchImpl: async () => res }), /answered 403/);
  assert.equal(state.cancelled, true);
});
