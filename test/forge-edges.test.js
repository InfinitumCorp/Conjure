// Things a model (especially a small open-weight one) does that must not break a build.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { conjure } from "../src/engine.js";
import { Workspace } from "../src/workspace.js";
import { verifyWorkspace } from "../src/verify.js";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "conjure-edge-"));
const page = (body) => `<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>t</title></head><body>${body}</body></html>`;

/** A provider that plans, makes the given tool calls, then finishes. Records what the tools answered. */
function scripted(calls) {
  let turn = 0;
  const seen = [];
  const use = (list) => ({ stop_reason: "tool_use", usage: {}, content: list.map(([name, input], i) => ({ type: "tool_use", id: `t${turn}_${i}`, name, input })) });
  return {
    name: "scripted", model: "scripted", seen,
    async turn({ messages }) {
      turn++;
      if (turn === 1) return { usage: {}, content: [{ type: "text", text: JSON.stringify({ name: "edge", files: [] }) }] };
      if (turn === 2) return use(calls);
      if (turn === 3) seen.push(...messages.at(-1).content);
      return use([["finish", { summary: "done" }]]);
    },
  };
}

describe("a bad path from the model is a tool error, not a failed build", () => {
  for (const [label, calls] of [
    ["reading a folder", [["write_file", { path: "a/b.txt", contents: "x" }], ["read_file", { path: "a" }]]],
    ["writing under a file", [["write_file", { path: "a", contents: "x" }], ["write_file", { path: "a/b.txt", contents: "x" }]]],
    ["a name too long for the disk", [["write_file", { path: "ok.txt", contents: "x" }], ["write_file", { path: `${"n".repeat(300)}.txt`, contents: "x" }]]],
    ["a null byte", [["write_file", { path: "ok.txt", contents: "x" }], ["write_file", { path: "a\u0000b", contents: "x" }]]],
  ]) {
    test(label, async () => {
      const out = await tmp();
      const provider = scripted(calls);
      const result = await conjure({ intent: "edge", provider, outDir: out });
      assert.equal(result.verification.ok, true);
      const failed = provider.seen.at(-1);
      assert.equal(failed.is_error, true);
      assert.ok(!failed.content.includes(result.workspace), "the server's directory is not shown to the model");
    });
  }
});

test("Conjure's own files can't be written under another spelling", async () => {
  const spellings = ["conjure.json", "./conjure.json", "././transcript.jsonl", "x/../transcript.jsonl", ".\\conjure.json", "Transcript.JSONL"];
  const provider = scripted([["write_file", { path: "ok.txt", contents: "x" }], ...spellings.map((p) => ["write_file", { path: p, contents: "forged" }])]);
  const result = await conjure({ intent: "edge", provider, outDir: await tmp() });
  assert.deepEqual(provider.seen.slice(1).map((r) => r.is_error), spellings.map(() => true));
  assert.deepEqual(result.files, ["ok.txt"]);
  assert.doesNotMatch(await fs.readFile(path.join(result.workspace, "transcript.jsonl"), "utf8"), /^forged/);
});

describe("verification", () => {
  const verify = async (html) => {
    const ws = new Workspace(await tmp());
    await ws.write("index.html", html);
    return verifyWorkspace(ws);
  };

  test("accepts script types written without quotes", async () => {
    const r = await verify(page(`<script type=module>export const a = 1;</script><script type=importmap>{"imports":{}}</script><script type=application/ld+json>{"a":1}</script>`));
    assert.equal(r.ok, true, JSON.stringify(r.results));
  });

  test("still checks classic scripts, including ones with data- attributes", async () => {
    for (const attrs of ["", ' data-type="widget"', ' data-src="x"', ' type="text/javascript"']) {
      assert.equal((await verify(page(`<script${attrs}>let = ;</script>`))).ok, false, attrs);
    }
  });

  test("checks inline scripts in a deliverable that is at the file limit", async () => {
    const ws = new Workspace(await tmp());
    for (let i = 0; i < 59; i++) await ws.write(`f${i}.txt`, "x");
    await ws.write("index.html", page("<script>let a = 1;</script>"));
    const r = await verifyWorkspace(ws);
    assert.equal(r.ok, true);
    assert.equal((await ws.list()).length, 60, "temp files are cleaned up");
  });
});
