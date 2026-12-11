import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { conjure } from "../src/engine.js";

const text = (t) => ({ stop_reason: "end_turn", usage: {}, content: [{ type: "text", text: t }] });
const calls = (...list) => ({ stop_reason: "tool_use", usage: {}, content: list.map(([name, input], i) => ({ type: "tool_use", id: `t${i}`, name, input })) });
const plan = (...paths) => text(JSON.stringify({ name: "p", summary: "s", kind: "other", files: paths.map((p) => ({ path: p, purpose: "x" })), acceptance: [] }));

async function build(turns) {
  const seen = [];
  const provider = { name: "x", model: "x", async turn({ messages }) { seen.push(structuredClone(messages)); return turns.shift() ?? text("done"); } };
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-plan-"));
  const result = await conjure({ intent: "notes", provider, outDir });
  await fs.rm(outDir, { recursive: true, force: true });
  return { result, seen };
}

test("planned paths written another way still count as built", async () => {
  const { result } = await build([
    plan("./a.md", "/b.md", "docs\\c.md", "docs/", "./conjure.json", "docs//d.md"),
    calls(
      ["write_file", { path: "a.md", contents: "a" }],
      ["write_file", { path: "b.md", contents: "b" }],
      ["write_file", { path: "docs/c.md", contents: "c" }],
      ["write_file", { path: "docs/d.md", contents: "d" }],
      ["finish", { summary: "ok" }],
    ),
  ]);
  assert.deepEqual(result.verification.results.filter((r) => !r.ok), []);
  assert.equal(result.verification.repairs, 0);
});

test("a planned file that was never written is still reported", async () => {
  const { result } = await build([plan("a.md"), calls(["write_file", { path: "other.md", contents: "o" }])]);
  assert.equal(result.verification.ok, false);
});

test("an empty model turn doesn't leave an empty message in the history", async () => {
  const empty = { stop_reason: "end_turn", usage: {}, content: [] };
  const { result, seen } = await build([plan("a.md"), empty, calls(["write_file", { path: "a.md", contents: "a" }], ["finish", { summary: "ok" }])]);
  assert.equal(result.verification.ok, true);
  for (const messages of seen) for (const m of messages) assert.ok(m.content.length > 0, `empty ${m.role} message`);
});

test("a planned Windows device name doesn't make the build impossible to pass", async () => {
  const { result } = await build([plan("a.md", "aux.js", "src/CON/b.md"), calls(["write_file", { path: "a.md", contents: "a" }], ["finish", { summary: "ok" }])]);
  assert.deepEqual(result.verification.results.filter((r) => !r.ok), []);
});
