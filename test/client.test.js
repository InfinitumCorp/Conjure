// The product-side client waiting on a forecast.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { createConjure, ConjureApiError } from "../client/conjure.mjs";

const reply = (status, body) => new Response(JSON.stringify(body), { status });

/** A client whose polls get these answers in turn (the last one repeats). */
function client(answers) {
  let n = 0;
  const fetch = async () => {
    const a = answers[Math.min(n++, answers.length - 1)];
    if (a instanceof Error) throw a;
    return reply(...a);
  };
  return { conjure: createConjure({ url: "http://conjure.invalid", key: "cjp_test", fetch, pollMs: 1 }), polls: () => n };
}

const running = [200, { id: "pr_1", status: "running", round: 1 }];
const done = [200, { id: "pr_1", status: "done", round: 3 }];

test("waiting rides out a dropped connection and a bad gateway", async () => {
  const c = client([running, new TypeError("fetch failed"), [502, {}], [429, {}], done]);
  assert.equal((await c.conjure.wait("pr_1")).status, "done");
});

test("it gives up when the server stays down", async () => {
  const c = client([[503, { error: "down" }]]);
  await assert.rejects(c.conjure.wait("pr_1"), (e) => e instanceof ConjureApiError && e.status === 503);
  assert.equal(c.polls(), 6);
});

test("a refused request fails at once", async () => {
  for (const status of [401, 403, 404]) {
    const c = client([[status, { error: "no" }]]);
    await assert.rejects(c.conjure.wait("pr_1"), { status });
    assert.equal(c.polls(), 1);
  }
});

test("a long wait doesn't pile listeners onto the caller's signal", async () => {
  const c = client([...Array(30).fill(0).map((_, i) => [200, { status: "running", round: i }]), done]);
  const { signal } = new AbortController();
  await c.conjure.wait("pr_1", { signal });
  assert.equal(getEventListeners(signal, "abort").length, 0);
});
