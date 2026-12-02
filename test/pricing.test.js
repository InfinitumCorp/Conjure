// Token accounting and cost estimates (src/pricing.js). Every run's cost shown to the user
// comes from here, so the rates and the cache-write multiplier are pinned directly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyUsage, addUsage, estimateCost } from "../src/pricing.js";

const MILLION = 1_000_000;

test("emptyUsage has every counter the engine accumulates, all zero", () => {
  assert.deepEqual(emptyUsage(), {
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  });
});

test("addUsage sums counters and ignores missing or non-numeric fields", () => {
  const total = emptyUsage();
  addUsage(total, { input_tokens: 10, output_tokens: 5 });
  addUsage(total, { input_tokens: 3, cache_read_input_tokens: "7", output_tokens: undefined });
  addUsage(total, null);
  addUsage(total, undefined);
  assert.deepEqual(total, {
    input_tokens: 13,
    output_tokens: 5,
    cache_read_input_tokens: 7,
    cache_creation_input_tokens: 0,
  });
});

test("addUsage returns the same total object it was given", () => {
  const total = emptyUsage();
  assert.equal(addUsage(total, { output_tokens: 1 }), total);
});

test("cache writes are billed at 1.25x the input rate and cache reads at the read rate", () => {
  const writes = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: MILLION };
  const reads = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: MILLION, cache_creation_input_tokens: 0 };
  // claude-sonnet-5-5: input $2 per million, cache read $0.2 per million.
  assert.equal(estimateCost("claude-sonnet-5-5", writes), 2.5);
  assert.equal(estimateCost("claude-sonnet-5-5", reads), 0.2);
});

test("zero usage costs zero, and output is priced separately from input", () => {
  assert.equal(estimateCost("claude-haiku-5-5", emptyUsage()), 0);
  const out = { ...emptyUsage(), output_tokens: MILLION };
  const inp = { ...emptyUsage(), input_tokens: MILLION };
  assert.equal(estimateCost("claude-haiku-5-5", out), 0.5);
  assert.equal(estimateCost("claude-haiku-5-5", inp), 0.1);
});

test("unknown models have no price, so the cost is null rather than a guess", () => {
  assert.equal(estimateCost("qwen3:8b", { ...emptyUsage(), input_tokens: MILLION }), null);
  assert.equal(estimateCost(undefined, emptyUsage()), null);
});

test("costs are rounded to four decimal places", () => {
  const usage = { ...emptyUsage(), input_tokens: 1 };
  // 1 token at $0.1 per million is $0.0000001, which rounds to zero at four places.
  assert.equal(estimateCost("claude-haiku-5-5", usage), 0);
  const cost = estimateCost("claude-opus-5-5", { ...emptyUsage(), output_tokens: 12_345 });
  assert.equal(cost, 0.2469);
});
