// A cancel signal must not switch the timeout off: a server that never answers would hold a run forever.
import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenWeightsProvider } from "../src/providers.js";
import { CustomProvider } from "../src/llm-custom.js";
import { withTimeout } from "../src/deadline.js";

/** A fetch that never answers; it only gives up when its signal does. */
const hung = (_url, { signal }) =>
  new Promise((_resolve, reject) => {
    const keepAlive = setTimeout(() => reject(new Error("the request was never given up")), 5000);
    signal.addEventListener("abort", () => {
      clearTimeout(keepAlive);
      reject(signal.reason);
    }, { once: true });
  });

const messages = [{ role: "user", content: "hi" }];

test("the open-weight provider times out while a cancel signal is attached", async () => {
  const provider = new OpenWeightsProvider({ baseUrl: "http://model.invalid/v1", fetchImpl: hung, timeoutMs: 50, google: null, custom: [] });
  await assert.rejects(provider.turn({ system: "s", messages, signal: new AbortController().signal }), { name: "ModelServerError", message: /did not answer in time/ });
});

test("a config-added provider times out while a cancel signal is attached", async () => {
  const entry = { name: "slow", kind: "openai", baseUrl: "http://model.invalid/v1", smart: ["m"], fast: [], headers: {} };
  const provider = new CustomProvider(entry, { env: {}, fetchImpl: hung, timeoutMs: 50 });
  await assert.rejects(provider.chat({ messages }, { signal: new AbortController().signal }), /no model answered/);
});

test("cancelling still wins over the timeout", async () => {
  const cancel = new AbortController();
  const signal = withTimeout(cancel.signal, 60_000);
  cancel.abort();
  assert.equal(signal.aborted, true);
  assert.equal(withTimeout(undefined, 60_000).aborted, false);
});
