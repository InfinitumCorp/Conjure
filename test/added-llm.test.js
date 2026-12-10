// An LLM added by configuration (AI_PROVIDERS_JSON) runs builds and forecasts, with nothing else set.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

// Hermetic: no ambient model credentials. Each test file runs in its own process.
for (const k of Object.keys(process.env)) {
  if (/^(ANTHROPIC_|GEMINI_|GOOGLE_|CONJURE_|AI_PROVIDER)/.test(k)) delete process.env[k];
}

const seen = [];
let server;
let modules;

before(async () => {
  server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    seen.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "from the added model" } }] }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.AI_PROVIDERS_JSON = JSON.stringify([{ name: "local", kind: "openai", baseUrl: `http://127.0.0.1:${server.address().port}/v1`, smart: ["big"], fast: ["small"] }]);
  modules = {
    config: await import("../src/config.js"),
    predict: await import("../src/predict/service.js"),
    openai: await import("../src/predict/openai.js"),
  };
});
after(() => server.close());

test("the server counts as live and builds on the added model", async () => {
  const { liveModelConfigured, makeProvider } = modules.config;
  assert.equal(liveModelConfigured(), true);
  const provider = makeProvider();
  assert.equal(provider.model, "local-auto");
  const msg = await provider.turn({ system: "s", messages: [{ role: "user", content: "hi" }] });
  assert.equal(msg.content[0].text, "from the added model");
  assert.equal(seen.at(-1).body.model, "big");
});

test("a Claude key doesn't push the added model aside, unless CONJURE_PROVIDER=claude", () => {
  const { makeProvider } = modules.config;
  const { modelSetup } = modules.predict;
  process.env.ANTHROPIC_API_KEY = "test-key";
  try {
    assert.equal(makeProvider().name, "open-weights");
    assert.equal(modelSetup().model, "local-auto");
    process.env.CONJURE_PROVIDER = "claude";
    assert.equal(makeProvider().name, "claude");
    assert.equal(modelSetup().model, "claude-opus-5-5");
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.CONJURE_PROVIDER;
  }
});

test("forecasts use the added model, with pasted credentials redacted", async () => {
  const setup = modules.predict.modelSetup();
  assert.equal(setup.mode, "live");
  const secret = `AKIA${"ABCDEFGH".repeat(2)}`;
  assert.equal(await setup.complete("sys", `the key is ${secret}`), "from the added model");
  assert.equal(seen.at(-1).body.model, "small");
  assert.ok(!JSON.stringify(seen.at(-1).body).includes(secret));
});

test("when the added model can't answer, a forecast falls back to Claude", async () => {
  const { GoogleUnavailable } = await import("../src/google-ai.js");
  const down = { name: "down", priority: 20, chat: async () => { throw new GoogleUnavailable("down: no model answered"); } };
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ content: [{ type: "text", text: "from Claude" }] }), { status: 200 });
  };
  const complete = modules.openai.openaiComplete({ baseUrl: "", model: "down-auto", apiKey: "", google: null, custom: [down], claude: { apiKey: "k", model: "claude-x" }, fetchImpl });
  assert.equal(await complete("sys", "hi", { maxTokens: 50 }), "from Claude");
  assert.equal(calls[0].url, "https://api.anthropic.com/v1/messages");
  assert.equal(calls[0].headers["x-api-key"], "k");
  assert.equal(calls[0].body.model, "claude-x");
  assert.equal(calls[0].body.system, "sys");
  assert.equal(calls[0].body.max_tokens, 50);

  // With nothing to fall back to, the reason is reported.
  const alone = modules.openai.openaiComplete({ baseUrl: "", model: "down-auto", apiKey: "", google: null, custom: [down], fetchImpl });
  await assert.rejects(alone("sys", "hi"), /down: no model answered/);
});
