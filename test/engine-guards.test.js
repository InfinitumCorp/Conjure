import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { conjure, isReservedPath } from "../src/engine.js";

test("isReservedPath catches alternate spellings of Conjure-owned files", () => {
  for (const p of ["conjure.json", "./conjure.json", "a/../conjure.json", "Conjure.JSON", "transcript.jsonl", "."+String.fromCharCode(92)+"transcript.jsonl"]) {
    assert.equal(isReservedPath(p), true, p);
  }
  for (const p of ["sub/conjure.json", "index.html", "", null]) assert.equal(isReservedPath(p), false, String(p));
});

test("a plan without a file list fails cleanly instead of a TypeError", async () => {
  const provider = {
    name: "bad", model: "bad",
    async turn() {
      return { role: "assistant", content: [{ type: "text", text: JSON.stringify({ name: "x", summary: "s" }) }], stop_reason: "end_turn", usage: {} };
    },
  };
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-test-"));
  await assert.rejects(conjure({ intent: "x", provider, outDir: out }), /valid file list/);
});
