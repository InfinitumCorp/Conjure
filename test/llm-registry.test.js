// Config-added LLMs: parsing, key safety, ordering, adapters, failover. Mocked fetch only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseProviders, validateEntry } from "../src/llm-registry.js";
import { CustomProvider, orderProviders, sharedCustom, resetSharedCustom } from "../src/llm-custom.js";
import { toAnthropic, fromAnthropic } from "../src/llm-adapters.js";
import { OpenWeightsProvider } from "../src/providers.js";

const MISTRAL = { name: "mistral", kind: "openai", baseUrl: "https://api.mistral.ai/v1", apiKeyEnv: "MISTRAL_API_KEY", smart: ["m-large"], fast: ["m-small"], priority: 20 };
const CLAUDE = { name: "claude", kind: "anthropic", baseUrl: "https://api.anthropic.com/v1", apiKeyEnv: "ANTHROPIC_KEY", smart: ["claude-x"], priority: 30 };
const OLLAMA = { name: "ollama", kind: "openai", baseUrl: "http://localhost:11434/v1", smart: "auto", priority: 40 };
const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
const oai = (text) => json({ choices: [{ message: { role: "assistant", content: text } }] });

test("parse: JSON env + file, valid entries kept, bad ones skipped with one warning each", () => {
  const env = { AI_PROVIDERS_JSON: JSON.stringify([MISTRAL, { name: "x", kind: "nope" }, "junk"]), AI_PROVIDERS_FILE: "/p.json" };
  const { entries, warnings } = parseProviders(env, { readFile: () => JSON.stringify([CLAUDE, { ...OLLAMA, enabled: false }]) });
  assert.deepEqual(entries.map((e) => e.name), ["mistral", "claude"]);
  assert.equal(warnings.length, 2);
  assert.equal(parseProviders({ AI_PROVIDERS_JSON: "{not json" }).warnings.length, 1);
  assert.equal(parseProviders({ AI_PROVIDERS_FILE: "/nope" }, { readFile: () => { throw Object.assign(new Error("x"), { code: "ENOENT" }); } }).warnings.length, 1);
});

test("a literal key is rejected and never echoed", () => {
  const secret = "sk-live-SECRET123456";
  for (const bad of [{ ...MISTRAL, apiKey: secret }, { ...MISTRAL, apiKeyEnv: secret }, { ...MISTRAL, headers: { Authorization: `Bearer ${secret}` } }, { ...MISTRAL, token: secret }]) {
    const r = validateEntry(bad);
    assert.ok(r.error, JSON.stringify(bad));
    assert.ok(!r.error.includes(secret));
  }
  assert.ok(validateEntry(MISTRAL).entry);
  assert.ok(validateEntry(OLLAMA).entry); // keyless local server is fine
  assert.ok(validateEntry({ ...CLAUDE, apiKeyEnv: undefined }).error); // anthropic needs a key
});

test("priority: Google at 10, custom by priority, AI_PROVIDER_ORDER overrides", () => {
  const google = { available: true, chat: async () => ({}) };
  const mk = (e) => new CustomProvider(e, { env: { MISTRAL_API_KEY: "k", ANTHROPIC_KEY: "k" } });
  const customs = [mk({ ...CLAUDE, priority: 30 }), mk({ ...MISTRAL, priority: 20 }), mk({ ...OLLAMA, priority: 5 })];
  assert.deepEqual(orderProviders(google, customs, {}).map((p) => p.name), ["ollama", "google", "mistral", "claude"]);
  assert.deepEqual(orderProviders(google, [mk({ ...MISTRAL, priority: 10 })], {}).map((p) => p.name), ["google", "mistral"]);
  assert.deepEqual(orderProviders(google, customs, { AI_PROVIDER_ORDER: "claude, google" }).map((p) => p.name), ["claude", "google", "ollama", "mistral"]);
  assert.deepEqual(orderProviders(null, customs, {}).map((p) => p.name), ["ollama", "mistral", "claude"]);
});

test("openai adapter: bearer key from env, tier model list, model discovery for auto", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return url.endsWith("/models") ? json({ data: [{ id: "llama3" }, { id: "text-embedding-3" }] }) : oai("hi"); };
  const p = new CustomProvider(MISTRAL, { env: { MISTRAL_API_KEY: "kk" }, fetchImpl });
  const out = await p.chat({ messages: [{ role: "user", content: "x" }] }, { tier: "fast" });
  assert.equal(out.model, "m-small");
  assert.equal(calls[0].url, "https://api.mistral.ai/v1/chat/completions");
  assert.equal(calls[0].init.headers.authorization, "Bearer kk");
  const o = new CustomProvider(OLLAMA, { env: {}, fetchImpl });
  assert.equal((await o.chat({ messages: [] })).model, "llama3"); // embedding model filtered out
  assert.equal(calls.at(-1).init.headers.authorization, undefined);
});

test("anthropic adapter: Messages API headers, system/tool mapping both ways", async () => {
  const body = { messages: [{ role: "system", content: "sys" }, { role: "user", content: "go" },
    { role: "assistant", content: "", tool_calls: [{ id: "t1", function: { name: "ls", arguments: "{\"p\":1}" } }] },
    { role: "tool", tool_call_id: "t1", content: "out" }], tools: [{ type: "function", function: { name: "ls", description: "d", parameters: { type: "object" } } }] };
  const a = toAnthropic(body, "claude-x");
  assert.equal(a.system, "sys");
  assert.deepEqual(a.messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.deepEqual(a.messages[1].content[0], { type: "tool_use", id: "t1", name: "ls", input: { p: 1 } });
  assert.equal(a.messages[2].content[0].type, "tool_result");
  assert.equal(a.tools[0].input_schema.type, "object");
  const r = fromAnthropic({ content: [{ type: "text", text: "ok" }, { type: "tool_use", id: "t2", name: "ls", input: { p: 2 } }], usage: { input_tokens: 3, output_tokens: 4 } }, "claude-x");
  assert.equal(r.choices[0].message.tool_calls[0].function.arguments, "{\"p\":2}");
  assert.equal(r.usage.completion_tokens, 4);
  let seen;
  const p = new CustomProvider(CLAUDE, { env: { ANTHROPIC_KEY: "ak" }, fetchImpl: async (u, i) => { seen = { u, i }; return json({ content: [{ type: "text", text: "yo" }] }); } });
  assert.equal((await p.chat(body)).choices[0].message.content, "yo");
  assert.equal(seen.u, "https://api.anthropic.com/v1/messages");
  assert.equal(seen.i.headers["x-api-key"], "ak");
  assert.ok(seen.i.headers["anthropic-version"]);
});

test("failover: a failing custom provider hands over to the next one, then to `next`", async () => {
  resetSharedCustom();
  const bad = new CustomProvider({ ...MISTRAL, priority: 5 }, { env: { MISTRAL_API_KEY: "k" }, fetchImpl: async () => new Response("overloaded", { status: 503 }) });
  const good = new CustomProvider(OLLAMA, { env: {}, fetchImpl: async (u) => (u.endsWith("/models") ? json({ data: [{ id: "q" }] }) : oai("from ollama")) });
  const t = new OpenWeightsProvider({ google: null, custom: [bad, good], next: { turn: async () => "NEXT" } });
  const res = await t.turn({ system: "s", messages: [{ role: "user", content: "hi" }] });
  assert.equal(res.content[0].text, "from ollama");
  const t2 = new OpenWeightsProvider({ google: null, custom: [bad], next: { turn: async () => "NEXT" } });
  assert.equal(await t2.turn({ system: "s", messages: [{ role: "user", content: "hi" }] }), "NEXT");
});

test("sharedCustom: missing key var warns once and skips; no log contains a key", () => {
  resetSharedCustom();
  const msgs = [];
  const env = { AI_PROVIDERS_JSON: JSON.stringify([MISTRAL, { ...CLAUDE, apiKeyEnv: "sk-leak-123456" }]) };
  assert.deepEqual(sharedCustom(env, { warn: (m) => msgs.push(m) }), []);
  assert.equal(msgs.length, 2);
  assert.ok(!msgs.join().includes("sk-leak-123456"));
  resetSharedCustom();
});
