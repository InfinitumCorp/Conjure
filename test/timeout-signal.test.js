// boundedSignal: an outbound request's signal fires on the caller's abort or on the time limit,
// and a caller's signal never switches the time limit off.
import { test } from "node:test";
import assert from "node:assert/strict";
import { boundedSignal } from "../src/timeout-signal.js";

const settled = (signal) =>
  new Promise((resolve) => {
    if (signal.aborted) return resolve("aborted");
    signal.addEventListener("abort", () => resolve("aborted"), { once: true });
  });

test("with no caller signal, it fires after the time limit", async () => {
  const s = boundedSignal(20);
  assert.equal(s.aborted, false);
  assert.equal(await settled(s), "aborted");
  assert.equal(s.reason.name, "TimeoutError");
});

test("with a caller signal that never aborts, it still fires after the time limit", async () => {
  const caller = new AbortController();
  const s = boundedSignal(20, caller.signal);
  assert.equal(await settled(s), "aborted");
  assert.equal(s.reason.name, "TimeoutError");
  assert.equal(caller.signal.aborted, false, "the caller's own signal is untouched");
});

test("a caller's abort fires the signal at once, with the caller's reason", async () => {
  const caller = new AbortController();
  const s = boundedSignal(60_000, caller.signal);
  const reason = new Error("user cancelled");
  caller.abort(reason);
  assert.equal(s.aborted, true);
  assert.equal(s.reason, reason);
});
