// The delivered report must describe the delivered files.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { conjure } from "../src/engine.js";

const plan = { name: "Thing", summary: "s", kind: "node-script", files: [{ path: "a.js", purpose: "p" }], acceptance: [] };
let id = 0;
const tools = (...calls) => ({ content: calls.map(([name, input]) => ({ type: "tool_use", id: `t${++id}`, name, input })), stop_reason: "tool_use" });
const write = (contents) => ["write_file", { path: "a.js", contents }];
const finish = ["finish", { summary: "done" }];

function scripted(turns) {
  const queue = [{ content: [{ type: "text", text: JSON.stringify(plan) }], stop_reason: "end_turn" }, ...turns];
  return { name: "scripted", model: "scripted", turn: async () => queue.shift() };
}

const run = (turns, opts) => conjure({ intent: "a thing", provider: scripted(turns), outDir: fs.mkdtempSync(path.join(os.tmpdir(), "conjure-final-")), ...opts });

test("a fix written after a failed finish is checked when the turns run out", async () => {
  const r = await run([tools(write("const = ;"), finish), tools(write("console.log(1);\n"))], { maxTurns: 2 });
  assert.equal(r.verification.ok, true);
});

test("a file broken after a passing finish is not reported as verified", async () => {
  const r = await run([tools(write("console.log(1);\n"), finish, write("const = ;"))]);
  assert.equal(r.verification.ok, false);
});
