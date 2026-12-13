// Config-added LLMs: a 429 Retry-After benches only that model, for a sane, capped time. Mocked fetch only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CustomProvider } from "../src/llm-custom.js";

const MISTRAL = { name: "mistral", kind: "openai", baseUrl: "https://api.mistral.ai/v1", apiKeyEnv: "MISTRAL_API_KEY", smart: ["m-large"], fast: ["m-small"], priority: 20 };
const T0 = Date.parse("2026-12-13T07:00:00Z");
const busy = (retryAfter) => new Response("slow down", { status: 429, headers: retryAfter == null ? {} : { "retry-after": retryAfter } });

async function coolFor(retryAfter) {
  const p = new CustomProvider(MISTRAL, { env: { MISTRAL_API_KEY: "k" }, now: () => T0, fetchImpl: async () => busy(retryAfter) });
  await assert.rejects(p.chat({ messages: [{ role: "user", content: "hi" }] }, { tier: "smart" }));
  return p.cool.get("m-large") - T0;
}

test("429 delta-seconds Retry-After is honoured", async () => {
  assert.equal(await coolFor("120"), 120_000);
});

test("429 Retry-After is capped at one hour", async () => {
  assert.equal(await coolFor("999999999"), 3600_000);
});

test("429 HTTP-date Retry-After is understood, relative to the provider clock", async () => {
  assert.equal(await coolFor(new Date(T0 + 300_000).toUTCString()), 300_000);
  assert.equal(await coolFor(new Date(T0 + 30 * 86400_000).toUTCString()), 3600_000);
});

test("429 with junk, negative, past or missing Retry-After falls back to 60 s", async () => {
  for (const v of ["soon", "-5", "0", new Date(T0 - 60_000).toUTCString(), null]) assert.equal(await coolFor(v), 60_000, String(v));
});

test("429 zero-quota text still benches for a day regardless of Retry-After", async () => {
  const p = new CustomProvider(MISTRAL, { env: { MISTRAL_API_KEY: "k" }, now: () => T0, fetchImpl: async () => new Response("insufficient_quota", { status: 429, headers: { "retry-after": "5" } }) });
  await assert.rejects(p.chat({ messages: [{ role: "user", content: "hi" }] }, { tier: "smart" }));
  assert.equal(p.cool.get("m-large") - T0, 24 * 3600_000);
});
