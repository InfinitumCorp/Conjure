import assert from "node:assert/strict";
import { test } from "node:test";
import { passages } from "../src/search/research.js";

test("a long run of text with no full stops is still cut into passages", () => {
  const words = Array.from({ length: 5000 }, (_, i) => `cell${i}`);
  const out = passages(words.join(" "));
  assert.ok(out.length > 20);
  assert.ok(out.every((p) => p.length <= 1800), `longest passage ${Math.max(...out.map((p) => p.length))}`);
  // Cut between words, and nothing lost.
  assert.deepEqual(out.join(" ").split(/\s+/), words);
});

test("even a run with no spaces is cut", () => {
  const out = passages("x".repeat(10_000));
  assert.ok(out.every((p) => p.length <= 1800));
  assert.equal(out.join("").replace(/\s/g, "").length, 10_000);
});
