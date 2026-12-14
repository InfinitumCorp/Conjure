// The product client keeps its time limit, and an unreachable server is an answer, not a crash.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createConjure, createConjureRoutes } from "../client/conjure.mjs";

/** A fetch whose connection never answers; it ends only when aborted. */
const hung = (_url, { signal }) => new Promise((_resolve, reject) => {
  const keep = setInterval(() => {}, 1000);
  signal?.addEventListener("abort", () => { clearInterval(keep); reject(signal.reason); }, { once: true });
});

test("wait() gives up on time even when a poll never answers", async () => {
  const conjure = createConjure({ url: "http://conjure.test", key: "k", fetch: hung, pollMs: 1 });
  const started = Date.now();
  await assert.rejects(conjure.wait("pr_1", { timeoutMs: 100 }), (e) => e.status === 504);
  assert.ok(Date.now() - started < 3000);
});

test("wait() can still be cancelled while a poll is in flight", async () => {
  const conjure = createConjure({ url: "http://conjure.test", key: "k", fetch: hung });
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("stop")), 20);
  await assert.rejects(conjure.wait("pr_1", { signal: controller.signal, timeoutMs: 60_000 }), /stop/);
});

test("the routes answer 502 when the server can't be reached", async () => {
  const conjure = createConjure({ url: "http://conjure.test", key: "k", fetch: async () => { throw new TypeError("fetch failed"); } });
  const handle = createConjureRoutes({ conjure, secret: "s" });
  const res = await handle(new Request("http://product.test/api/conjure", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "@conjure will it rain?" }),
  }), { user: "u1" });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /couldn't be reached/);
});

test("a single request gives up when the server never answers, with or without a caller's signal", async () => {
  const conjure = createConjure({ url: "http://conjure.test", key: "k", fetch: hung, requestTimeoutMs: 50 });
  const signal = new AbortController().signal;
  for (const run of [
    () => conjure.start({ question: "will it rain?" }),
    () => conjure.get("pr_1"),
    () => conjure.list(signal),
    () => conjure.handleMention("@conjure will it rain?", { wait: false }),
  ]) {
    await assert.rejects(run(), (e) => e.status === 504);
  }
});

test("a caller can still cancel a single request", async () => {
  const conjure = createConjure({ url: "http://conjure.test", key: "k", fetch: hung });
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("stop")), 20);
  await assert.rejects(conjure.start({ question: "will it rain?" }, controller.signal), /stop/);
});

test("the routes answer 502 instead of hanging when the server stalls", async () => {
  const conjure = createConjure({ url: "http://conjure.test", key: "k", fetch: hung, requestTimeoutMs: 50 });
  const handle = createConjureRoutes({ conjure, secret: "s" });
  const res = await handle(new Request("http://product.test/api/conjure", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: "@conjure will it rain?" }),
  }), { user: "u1" });
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /Timed out/);
});
