// Retry-After handling on Google 429s: capped, HTTP-date aware, garbage ignored. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GoogleRouter, retryAfterMs } from "../src/google-ai.js";

const LIST = { models: [{ name: "models/gemini-4-hydrogen", supportedGenerationMethods: ["generateContent"] }] };
const ok = () => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "hi" } }] }), { status: 200 });

test("retryAfterMs: seconds, HTTP-date, cap, junk", () => {
  assert.equal(retryAfterMs("30"), 30_000);
  assert.equal(retryAfterMs("999999999"), 3600_000);
  assert.equal(retryAfterMs("0"), null);
  assert.equal(retryAfterMs("-5"), null);
  assert.equal(retryAfterMs("soon"), null);
  assert.equal(retryAfterMs(undefined), null);
  const now = Date.parse("2026-12-13T00:00:00Z");
  assert.equal(retryAfterMs("Sun, 13 Dec 2026 00:02:00 GMT", now), 120_000);
  assert.equal(retryAfterMs("Sun, 20 Dec 2026 00:00:00 GMT", now), 3600_000);
  assert.equal(retryAfterMs("Sat, 12 Dec 2026 00:00:00 GMT", now), null);
});

test("a huge Retry-After cools the model for at most an hour", async () => {
  let t = 1000;
  let fail = true;
  const fetchImpl = async (url) => {
    if (String(url).includes("/models?")) return new Response(JSON.stringify(LIST), { status: 200 });
    return fail ? new Response("RESOURCE_EXHAUSTED", { status: 429, headers: { "retry-after": "999999999" } }) : ok();
  };
  const r = new GoogleRouter({ env: { GEMINI_API_KEY: "k" }, fetchImpl, now: () => t });
  await assert.rejects(r.chat({ messages: [] }));
  fail = false;
  t += 3600_000 + 1;
  const out = await r.chat({ messages: [] });
  assert.equal(out.model, "gemini-4-hydrogen");
});

test("a non-ok model list reply has its body released", async () => {
  let cancelled = false;
  const fetchImpl = async (url) => {
    if (String(url).includes("/models?")) {
      const body = new ReadableStream({ cancel() { cancelled = true; } });
      return new Response(body, { status: 500 });
    }
    return ok();
  };
  const r = new GoogleRouter({ env: { GEMINI_API_KEY: "k" }, fetchImpl });
  await r.chat({ messages: [] });
  assert.equal(cancelled, true);
});
