import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { attempts, totals, estimateCost, addUsage, emptyUsage } from "../src/pricing.js";
import { conjure } from "../src/engine.js";
import { MockProvider } from "../src/providers.js";

const M = 1_000_000;

test("a reply is priced at the model that answered, not the one asked for", () => {
  const msg = { model: "claude-sonnet-5-5", usage: { input_tokens: M, output_tokens: 0 } };
  assert.equal(totals(attempts(msg, "claude-opus-5-5")).costUsd, 2);
});

test("every fallback attempt is counted at its own model's rate", () => {
  const msg = {
    model: "claude-opus-5-5",
    usage: {
      input_tokens: M,
      output_tokens: 0,
      iterations: [
        { type: "message", model: "claude-fable-5-1", input_tokens: M, output_tokens: 0 },
        { type: "fallback_message", model: "claude-opus-5-5", input_tokens: M, output_tokens: 0 },
      ],
    },
  };
  const t = totals(attempts(msg, "claude-fable-5-1"));
  assert.equal(t.usage.input_tokens, 2 * M);
  assert.equal(t.costUsd, 10 + 4);
});

test("an unnamed reply is priced at the requested model", () => {
  const t = totals(attempts({ usage: { input_tokens: M, output_tokens: M } }, "claude-haiku-5-5"));
  assert.equal(t.costUsd, 0.6);
});

test("one attempt without a known price leaves the cost unknown, but keeps the tokens", () => {
  const bill = [
    ...attempts({ model: "some-other-model", usage: { input_tokens: 5 } }, "claude-opus-5-5"),
    ...attempts({ usage: { input_tokens: 7 } }, "claude-opus-5-5"),
  ];
  const t = totals(bill);
  assert.equal(t.costUsd, null);
  assert.equal(t.usage.input_tokens, 12);
});

test("small turns are summed before rounding", () => {
  const turn = attempts({ usage: { output_tokens: 2 } }, "claude-opus-5-5"); // $0.00004
  assert.equal(totals([...turn, ...turn, ...turn]).costUsd, 0.0001);
});

test("dated snapshot ids are priced; inherited object names are not models", () => {
  const usage = addUsage(emptyUsage(), { input_tokens: M });
  assert.equal(estimateCost("claude-haiku-5-5-20261001", usage), 0.1);
  assert.equal(estimateCost("constructor", usage), null);
});

test("a build's manifest records the cost of the models that answered", async () => {
  const mock = new MockProvider();
  let turns = 0;
  const provider = {
    name: "claude",
    model: "claude-opus-5-5",
    async turn(args) {
      turns++;
      const msg = await mock.turn(args);
      return { ...msg, model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: 0 } };
    },
  };
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-price-"));
  try {
    const r = await conjure({ intent: "a priced app", provider, outDir });
    assert.equal(r.usage.input_tokens, turns * 1000);
    assert.equal(r.costUsd, (turns * 20) / 10000); // $2 per million
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});
