// When the open-weight server can't answer, a build goes on with Claude if there are credentials.
import assert from "node:assert/strict";
import { test } from "node:test";
import { OpenWeightsProvider, ModelServerError } from "../src/providers.js";

process.env.CONJURE_OPEN_WEIGHTS_RETRIES = "0";

const ask = { system: "s", messages: [{ role: "user", content: "hi" }] };
const claude = { turn: async () => "CLAUDE" };
const reply = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
let port = 0;
// A different address each time: servers share a circuit breaker per address.
const provider = (fetchImpl, next) => new OpenWeightsProvider({ baseUrl: `http://fallback-${++port}.invalid/v1`, google: null, custom: [], fetchImpl, next });

const failures = {
  "refuses": reply(401, { error: { message: "no" } }),
  "is out of allowance": reply(429, { error: { message: "daily limit" } }),
  "can't be reached": async () => { throw new TypeError("fetch failed"); },
  "answers 200 with only an error": reply(200, { error: { message: "overloaded" } }),
};

for (const [what, fetchImpl] of Object.entries(failures)) {
  test(`Claude takes the turn when the server ${what}`, async () => {
    assert.equal(await provider(fetchImpl, claude).turn(ask), "CLAUDE");
  });
  test(`with no Claude, a server that ${what} is still an error`, async () => {
    await assert.rejects(provider(fetchImpl).turn(ask), ModelServerError);
  });
}

test("a server that answers is used, not Claude", async () => {
  const out = await provider(reply(200, { choices: [{ message: { content: "local" } }] }), claude).turn(ask);
  assert.equal(out.content[0].text, "local");
});

test("a cancelled turn isn't handed to Claude", async () => {
  const stop = new AbortController();
  let asked = 0;
  const p = provider(async () => { stop.abort(); throw new Error("aborted"); }, { turn: async () => ++asked });
  await assert.rejects(p.turn({ ...ask, signal: stop.signal }));
  assert.equal(asked, 0);
});
