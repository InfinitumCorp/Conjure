// A build that fails because of the model server says why, instead of "unexpected error".
import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenWeightsProvider, ModelServerError } from "../src/providers.js";
import { spawnServer } from "./helpers.mjs";
import http from "node:http";

process.env.CONJURE_OPEN_WEIGHTS_RETRIES = "0";
const ask = { system: "s", messages: [{ role: "user", content: "hi" }] };
const provider = (baseUrl, fetchImpl) => new OpenWeightsProvider({ baseUrl, google: null, custom: [], fetchImpl });

test("the model server's own message comes through", async () => {
  const p = provider("http://one.test/v1", async () => new Response(JSON.stringify({ error: { message: "daily allocation used up" } }), { status: 429 }));
  await assert.rejects(p.turn(ask), (e) => e instanceof ModelServerError && e.status === 429 && e.message === "daily allocation used up");
});

test("an unreachable server or a non-JSON reply reads as such, without internal addresses", async () => {
  const down = provider("http://two.test/v1", async () => { throw new TypeError("fetch failed: connect ECONNREFUSED 10.0.0.7:11434"); });
  await assert.rejects(down.turn(ask), (e) => e instanceof ModelServerError && /could not be reached/.test(e.message) && !e.message.includes("10.0.0.7"));
  const html = provider("http://three.test/v1", async () => new Response("<html>gateway</html>", { status: 200 }));
  await assert.rejects(html.turn(ask), /wasn't JSON/);
});

test("a cancelled call is still a cancellation", async () => {
  const controller = new AbortController();
  controller.abort(new Error("stopped"));
  const p = provider("http://four.test/v1", async () => new Response("{}"));
  await assert.rejects(p.turn({ ...ask, signal: controller.signal }), (e) => !(e instanceof ModelServerError));
});

test("the web UI is told what the model server said", async () => {
  const model = http.createServer((req, res) => {
    req.resume();
    res.writeHead(402, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "the free allowance is used up" } }));
  });
  await new Promise((r) => model.listen(0, "127.0.0.1", r));
  const server = await spawnServer({
    CONJURE_MOCK: "", GEMINI_API_KEY: "", GOOGLE_API_KEY: "", AI_PROVIDERS_JSON: "", AI_PROVIDERS_FILE: "", CONJURE_LLM_URL: "", CONJURE_ACCESS_TOKEN: "",
    CONJURE_PROVIDER: "open-weights", CONJURE_OPEN_WEIGHTS_URL: `http://127.0.0.1:${model.address().port}/v1`,
  });
  try {
    const res = await fetch(`${server.base}/api/conjure`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ intent: "a timer" }) });
    assert.match(await res.text(), /"type":"error","message":"the free allowance is used up"/);
  } finally {
    server.stop();
    model.close();
  }
});

test("a reply with no answer in it is an error, not an empty turn", async () => {
  const p = provider("http://five.test/v1", async () => new Response(JSON.stringify({ error: { message: "model is loading" } })));
  await assert.rejects(p.turn(ask), (e) => e instanceof ModelServerError && e.message === "model is loading");
  const empty = provider("http://six.test/v1", async () => new Response(JSON.stringify({ choices: [] })));
  await assert.rejects(empty.turn(ask), /empty reply/);
});
