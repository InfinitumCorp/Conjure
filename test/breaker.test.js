import { test } from "node:test";
import assert from "node:assert/strict";
import { EndpointPool } from "../src/resilience.js";

const ok = async () => new Response("{}", { status: 200 });
const down = async () => { throw new Error("connection refused"); };

/** A pool whose one server has just tripped, with its cool-down already over. */
async function halfOpenPool() {
  let t = 0;
  const pool = new EndpointPool(["http://model"], { retries: 0, breaker: { failures: 1, cooldownMs: 1000, now: () => t } });
  await assert.rejects(pool.fetch("/x", {}, { fetchImpl: down }));
  t = 5000;
  assert.equal(pool.health()[0].state, "half-open");
  return pool;
}

test("cancelling the recovery probe doesn't block the server for good", async () => {
  const pool = await halfOpenPool();
  const c = new AbortController();
  const cancelled = async () => { c.abort(); throw c.signal.reason; };
  await assert.rejects(pool.fetch("/x", { signal: c.signal }, { fetchImpl: cancelled }));
  assert.equal((await pool.fetch("/x", {}, { fetchImpl: ok })).status, 200);
  assert.equal(pool.health()[0].state, "closed");
});

test("a request already cancelled before it is sent doesn't use up the probe", async () => {
  const pool = await halfOpenPool();
  await assert.rejects(pool.fetch("/x", { signal: AbortSignal.abort() }, { fetchImpl: ok }));
  assert.equal((await pool.fetch("/x", {}, { fetchImpl: ok })).status, 200);
});

test("a server that hangs until the timeout counts as failed", async () => {
  const pool = new EndpointPool(["http://model"], { retries: 0, breaker: { failures: 1, cooldownMs: 60_000 } });
  const signal = AbortSignal.timeout(20);
  const hang = (_url, init) => new Promise((_r, reject) => {
    const keep = setTimeout(() => {}, 5000);
    init.signal.addEventListener("abort", () => { clearTimeout(keep); reject(init.signal.reason); });
  });
  await assert.rejects(pool.fetch("/x", { signal }, { fetchImpl: hang }), { name: "TimeoutError" });
  assert.equal(pool.health()[0].state, "open");
});
