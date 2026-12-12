import test from "node:test";
import assert from "node:assert/strict";
import { EndpointPool } from "../src/resilience.js";

function reply(status, headers = {}) {
  const res = new Response("x", { status, headers });
  res.cancelled = false;
  const orig = res.body.cancel.bind(res.body);
  res.body.cancel = (...a) => {
    res.cancelled = true;
    return orig(...a);
  };
  return res;
}

test("EndpointPool: a cancel during the back-off ends the wait and sends nothing more", async () => {
  const pool = new EndpointPool(["http://model"], { retries: 2, baseMs: 30_000, maxMs: 30_000, random: () => 1 });
  const ac = new AbortController();
  let calls = 0;
  let first;
  const fetchImpl = async () => {
    calls++;
    first = reply(503, { "retry-after": "30" });
    setTimeout(() => ac.abort(new Error("stop")), 20);
    return first;
  };
  const started = Date.now();
  await assert.rejects(pool.fetch("/v1", { signal: ac.signal }, { fetchImpl }), /stop/);
  assert.ok(Date.now() - started < 5000, "did not wait out the back-off");
  assert.equal(calls, 1);
  assert.equal(first.cancelled, true, "the discarded reply's body was released");
  // A cancel says nothing about the server: it stays usable.
  assert.equal(pool.health()[0].state, "closed");
});

test("EndpointPool: replaced retryable replies are released; the last one is returned intact", async () => {
  const pool = new EndpointPool(["http://a", "http://b"], { retries: 1, sleep: async () => {} });
  const seen = [];
  const fetchImpl = async () => {
    const r = reply(502);
    seen.push(r);
    return r;
  };
  const res = await pool.fetch("/v1", {}, { fetchImpl });
  assert.equal(seen.length, 4);
  assert.equal(res, seen[3]);
  assert.equal(res.cancelled, false);
  assert.equal(await res.text(), "x");
  assert.deepEqual(seen.slice(0, 3).map((r) => r.cancelled), [true, true, true]);
});

test("EndpointPool: a retryable reply followed by success releases the error reply", async () => {
  const pool = new EndpointPool(["http://model"], { retries: 1, sleep: async () => {} });
  const seen = [];
  const fetchImpl = async () => {
    const r = reply(seen.length ? 200 : 429);
    seen.push(r);
    return r;
  };
  const res = await pool.fetch("/v1", {}, { fetchImpl });
  assert.equal(res.status, 200);
  assert.equal(seen[0].cancelled, true);
  assert.equal(res.cancelled, false);
});

test("EndpointPool: a custom sleep that ignores the signal still stops before the next send", async () => {
  const ac = new AbortController();
  const pool = new EndpointPool(["http://model"], { retries: 2, sleep: async () => ac.abort(new Error("cancelled")) });
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return reply(503);
  };
  await assert.rejects(pool.fetch("/v1", { signal: ac.signal }, { fetchImpl }), /cancelled/);
  assert.equal(calls, 1);
});
