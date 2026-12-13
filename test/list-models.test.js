import { test } from "node:test";
import assert from "node:assert/strict";
import { listModels } from "../src/llm-adapters.js";

function fakeRes(status, body) {
  let cancelled = false;
  const res = {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    body: { cancel: async () => { cancelled = true; } },
    json: async () => body,
  };
  return { res, wasCancelled: () => cancelled };
}

test("listModels releases the body of a non-ok reply and returns []", async () => {
  const { res, wasCancelled } = fakeRes(401, null);
  const out = await listModels("openai", { baseUrl: "https://example.test/v1", key: "k", fetchImpl: async () => res });
  assert.deepEqual(out, []);
  assert.equal(wasCancelled(), true);
});

test("listModels does not throw when a body cannot be cancelled", async () => {
  const res = { ok: false, status: 500, body: { cancel() { throw new TypeError("locked"); } } };
  const out = await listModels("openai", { baseUrl: "https://example.test/v1", fetchImpl: async () => res });
  assert.deepEqual(out, []);
});

test("listModels reads OpenAI and Anthropic list shapes", async () => {
  const a = fakeRes(200, { data: [{ id: "m1" }, { id: "m2" }] }).res;
  assert.deepEqual(await listModels("openai", { baseUrl: "https://x.test", fetchImpl: async () => a }), ["m1", "m2"]);
  const b = fakeRes(200, { models: [{ name: "n1" }] }).res;
  assert.deepEqual(await listModels("anthropic", { baseUrl: "https://x.test", key: "k", fetchImpl: async () => b }), ["n1"]);
});

test("listModels returns [] for a non-array list instead of throwing", async () => {
  for (const body of [{ data: "nope" }, { models: { id: "x" } }, { data: 3 }, null, "text"]) {
    const { res } = fakeRes(200, body);
    assert.deepEqual(await listModels("openai", { baseUrl: "https://x.test", fetchImpl: async () => res }), []);
  }
});
