import test from "node:test";
import assert from "node:assert/strict";
import { createConjure, formatForecast } from "../client/conjure.mjs";

const cancelled = { id: "pr_1", status: "cancelled", question: "will we ship?", round: 1, rounds: 3 };

test("a cancelled forecast is not described as still running", () => {
  const text = formatForecast(cancelled);
  assert.match(text, /cancelled/);
  assert.match(text, /will we ship\?/);
  assert.doesNotMatch(text, /is forecasting/);
});

test("a queued or running forecast is still described as running", () => {
  for (const status of ["queued", "running"]) {
    assert.match(formatForecast({ ...cancelled, status }), /is forecasting .*round 1 of 3/);
  }
});

test("@conjure replies that the run was cancelled when it is cancelled while waiting", async () => {
  const fetch = async (_url, { method }) =>
    new Response(JSON.stringify(method === "POST" ? { id: "pr_1", status: "queued" } : cancelled), { status: method === "POST" ? 202 : 200 });
  const conjure = createConjure({ url: "http://conjure.test", key: "cjp_test_key", fetch, pollMs: 1 });
  const out = await conjure.handleMention("@conjure will we ship?");
  assert.equal(out.prediction.status, "cancelled");
  assert.match(out.text, /the run was cancelled/);
});
