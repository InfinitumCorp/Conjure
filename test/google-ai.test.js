// Google free-tier provider: ranking, failover, geo-block, absent without a key. No live calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { rankModels, GoogleRouter, GoogleUnavailable, googleKey, sharedGoogle, resetSharedGoogle } from "../src/google-ai.js";
import { OpenWeightsProvider } from "../src/providers.js";

const m = (name, methods = ["generateContent"]) => ({ name: `models/${name}`, supportedGenerationMethods: methods });
const LIST = [
  m("gemini-2.5-pro"), m("gemini-3-pro-preview"), m("gemini-2.5-flash"), m("gemini-3-flash-preview"),
  m("gemini-2.5-flash-lite"), m("gemma-3-12b-it"), m("gemma-3-27b-it"), m("gemini-embedding-001", ["embedContent"]),
  m("gemini-2.5-flash-preview-tts"), m("gemini-2.5-flash-image"), m("gemini-live-2.5-flash"), m("gemini-robotics-er-1.5-preview"),
  m("gemini-2.5-computer-use-preview"),
];
const ok = (text) => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: text } }] }), { status: 200 });
const err = (status, text = "x", headers = {}) => new Response(text, { status, headers });
const router = (handler, env = { GEMINI_API_KEY: "k" }) => {
  const calls = [];
  let t = 1000;
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (String(url).includes("/models")) return new Response(JSON.stringify({ models: LIST }), { status: 200 });
    return handler(JSON.parse(init.body).model, calls);
  };
  const r = new GoogleRouter({ env, fetchImpl, now: () => t });
  r.advance = (ms) => (t += ms);
  return { r, calls };
};

test("ranking: smart = Pro then Flash then Gemma, fast = Flash-Lite first; non-text models dropped", () => {
  const { smart, fast } = rankModels(LIST);
  assert.deepEqual(smart, ["gemini-2.5-pro", "gemini-3-pro-preview", "gemini-2.5-flash", "gemini-3-flash-preview", "gemma-3-27b-it", "gemma-3-12b-it"]);
  assert.deepEqual(fast, ["gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-3-flash-preview", "gemma-3-27b-it", "gemma-3-12b-it"]);
});

test("no key = provider absent", () => {
  assert.equal(googleKey({}), "");
  resetSharedGoogle();
  assert.equal(sharedGoogle({}), null);
  assert.equal(new GoogleRouter({ env: {} }).available, false);
  assert.equal(googleKey({ GOOGLE_API_KEY: " g " }), "g");
  const p = new OpenWeightsProvider({ google: null });
  assert.equal(p.google, null);
});

test("429 cools the model down and the next ranked model answers; list is cached", async () => {
  const { r, calls } = router((model) => (model === "gemini-2.5-pro" ? err(429, "RESOURCE_EXHAUSTED", { "retry-after": "30" }) : ok(`from ${model}`)));
  const out = await r.chat({ messages: [] }, { tier: "smart" });
  assert.equal(out.model, "gemini-3-pro-preview");
  const chat = calls.filter((c) => c.url.endsWith("/chat/completions"));
  assert.equal(chat[0].init.headers.authorization, "Bearer k");
  assert.equal(chat.length, 2);
  await r.chat({ messages: [] });
  assert.equal(calls.filter((c) => c.url.includes("/models")).length, 1);
  assert.equal(calls.filter((c) => c.url.endsWith("/chat/completions")).length, 3); // pro skipped while cooling
  r.advance(31_000);
  await r.chat({ messages: [] });
  assert.ok(calls.slice(-2).some((c) => c.init.body.includes("gemini-2.5-pro")));
});

test("geo-block cools the host for an hour and throws GoogleUnavailable", async () => {
  const { r, calls } = router(() => err(400, "User location is not supported for the API use."));
  await assert.rejects(r.chat({ messages: [] }), GoogleUnavailable);
  const n = calls.length;
  await assert.rejects(r.chat({ messages: [] }), GoogleUnavailable);
  assert.equal(calls.length, n);
  r.advance(3_700_000);
  await assert.rejects(r.chat({ messages: [] }), GoogleUnavailable);
  assert.ok(calls.length > n);
});

test("list failure uses the static fallback; pins go first", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(String(url));
    if (String(url).includes("/models")) throw new Error("down");
    return ok(JSON.parse(init.body).model);
  };
  const r = new GoogleRouter({ env: { GEMINI_API_KEY: "k" }, fetchImpl });
  assert.equal((await r.chat({ messages: [] })).model, "gemini-flash-latest");
  const pinned = new GoogleRouter({ env: { GEMINI_API_KEY: "k", GEMINI_SMART_MODEL: "models/gemini-x" }, fetchImpl });
  assert.equal((await pinned.chat({ messages: [] })).model, "gemini-x");
});

test("forge provider goes Google first, then falls back to next provider", async () => {
  const { r } = router(() => err(503));
  const next = { turn: async () => ({ role: "assistant", content: [{ type: "text", text: "claude" }], stop_reason: "end_turn", usage: {} }) };
  const p = new OpenWeightsProvider({ google: r, next, baseUrl: "" });
  p.ownServer = false;
  const res = await p.turn({ system: "s", messages: [{ role: "user", content: "hi" }] });
  assert.equal(res.content[0].text, "claude");
  const good = router((model) => ok(`hi from ${model}`));
  const p2 = new OpenWeightsProvider({ google: good.r });
  const res2 = await p2.turn({ system: "s", messages: [{ role: "user", content: "hi" }] });
  assert.match(res2.content[0].text, /^hi from gemini-2\.5-pro/);
});

test("gateway copy is identical to src copy", () => {
  assert.equal(
    fs.readFileSync(new URL("../deploy/cloudflare/llm-gateway/src/google-ai.js", import.meta.url), "utf8"),
    fs.readFileSync(new URL("../src/google-ai.js", import.meta.url), "utf8"),
  );
});
