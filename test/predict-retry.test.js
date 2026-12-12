import { test } from "node:test";
import assert from "node:assert/strict";
import { sendWithRetry } from "../src/retry.js";
import { openaiComplete } from "../src/predict/openai.js";
import { claudeComplete } from "../src/predict/anthropic.mjs";

const reply = (status, body = {}, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const said = (text) => reply(200, { choices: [{ message: { content: text } }] });

/** Answers from a list, one per call. An Error in the list is thrown. */
function script(...answers) {
  const send = async () => {
    send.calls++;
    const a = answers.shift();
    if (a instanceof Error) throw a;
    return a;
  };
  send.calls = 0;
  return send;
}

test("a rate limit, an overload and a dropped connection are tried again", async () => {
  for (const first of [reply(429), reply(529), reply(503), new TypeError("fetch failed")]) {
    const send = script(first, reply(200));
    assert.equal((await sendWithRetry(send, { baseMs: 1 })).status, 200);
    assert.equal(send.calls, 2);
  }
});

test("it gives up after two retries and hands back the server's answer", async () => {
  const send = script(reply(503), reply(503), reply(503), reply(200));
  assert.equal((await sendWithRetry(send, { baseMs: 1 })).status, 503);
  assert.equal(send.calls, 3);
});

test("refusals, long waits and timeouts are not retried", async () => {
  for (const first of [reply(401), reply(400), reply(429, {}, { "retry-after": "3600" })]) {
    const send = script(first);
    assert.equal(await sendWithRetry(send, { baseMs: 1 }), first);
    assert.equal(send.calls, 1);
  }
  const send = script(Object.assign(new Error("too slow"), { name: "TimeoutError" }));
  await assert.rejects(sendWithRetry(send, { baseMs: 1 }), { name: "TimeoutError" });
  assert.equal(send.calls, 1);
});

test("a forecast step on an open model server survives one 503", async () => {
  const send = script(reply(503), said("a brief"));
  const complete = openaiComplete({ baseUrl: "http://model/v1", model: "m", google: null, fetchImpl: send, retryBaseMs: 1 });
  assert.equal(await complete("write", "something"), "a brief");
});

test("a network failure is not reported as a timeout", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => { throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }); };
  try {
    await assert.rejects(claudeComplete({ apiKey: "x", model: "m", retryBaseMs: 1 })("s", "u"), /did not answer \(ECONNREFUSED\)/);
  } finally {
    globalThis.fetch = real;
  }
});

test("a caller that gives up mid-wait is not kept waiting and nothing more is sent", async () => {
  const send = script(reply(503, {}, { "retry-after": "20" }), reply(200));
  const ctl = new AbortController();
  const started = Date.now();
  setTimeout(() => ctl.abort(), 20);
  await assert.rejects(sendWithRetry(send, { baseMs: 1, signal: ctl.signal }), { name: "AbortError" });
  assert.ok(Date.now() - started < 5000, "the 20 s Retry-After wait should end at the abort");
  assert.equal(send.calls, 1);
});

test("an already-cancelled call is not retried", async () => {
  const ctl = new AbortController();
  ctl.abort();
  const first = reply(503);
  const send = script(first, reply(200));
  assert.equal(await sendWithRetry(send, { baseMs: 1, signal: ctl.signal }), first);
  assert.equal(send.calls, 1);
  const dropped = script(new TypeError("fetch failed"), reply(200));
  await assert.rejects(sendWithRetry(dropped, { baseMs: 1, signal: ctl.signal }), TypeError);
  assert.equal(dropped.calls, 1);
});

test("a response that is retried has its body released", async () => {
  const first = reply(503, { error: "busy" });
  const send = script(first, reply(200));
  assert.equal((await sendWithRetry(send, { baseMs: 1 })).status, 200);
  await new Promise((r) => setImmediate(r));
  assert.ok(first.bodyUsed || first.body?.locked === false, "body is cancelled or consumed");
  await assert.rejects(first.text(), TypeError);
});

test("a forecast step cancelled during a back-off stops without a second request", async () => {
  const send = script(reply(429, {}, { "retry-after": "20" }), said("late"));
  const complete = openaiComplete({ baseUrl: "http://model/v1", model: "m", google: null, fetchImpl: send, retryBaseMs: 1 });
  const ctl = new AbortController();
  setTimeout(() => ctl.abort(), 20);
  await assert.rejects(complete("write", "something", { signal: ctl.signal }));
  assert.equal(send.calls, 1);
});
