// A model may not turn one of Conjure's records into a folder, or reach it by a Windows stream name.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { conjure, isReservedPath } from "../src/engine.js";

test("paths inside or behind a record's name are reserved", () => {
  for (const p of ["conjure.json/a.txt", "./Transcript.jsonl/a", "conjure.json./a", "conjure.json\\a", "conjure.json::$DATA", "transcript.jsonl:x"]) {
    assert.equal(isReservedPath(p), true, p);
  }
  for (const p of ["sub/conjure.json/a.txt", "conjure.json.bak/a", "my-conjure.json", "transcript.jsonl-notes/a.md"]) {
    assert.equal(isReservedPath(p), false, p);
  }
});

test("a build that tries to make folders of the records still delivers, with both records intact", async (t) => {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-reserved-"));
  t.after(() => fs.rm(out, { recursive: true, force: true }));
  const use = (id, name, input) => ({ type: "tool_use", id, name, input });
  const provider = {
    name: "stub", model: "stub",
    async turn({ phase }) {
      if (phase === "plan") {
        const plan = { name: "x", summary: "s", kind: "document", files: [{ path: "a.md", purpose: "p" }, { path: "transcript.jsonl/b.md", purpose: "p" }], acceptance: [] };
        return { content: [{ type: "text", text: JSON.stringify(plan) }], stop_reason: "end_turn", usage: {} };
      }
      return {
        content: [
          use("1", "write_file", { path: "conjure.json/a.md", contents: "x" }),
          use("2", "write_file", { path: "transcript.jsonl/b.md", contents: "x" }),
          use("3", "write_file", { path: "a.md", contents: "# A\n" }),
          use("4", "finish", { summary: "done" }),
        ],
        stop_reason: "tool_use", usage: {},
      };
    },
  };
  const result = await conjure({ intent: "x", provider, outDir: out, maxTurns: 2 });
  assert.equal(result.verification.ok, true);
  assert.deepEqual(result.files, ["a.md"]);
  for (const record of ["conjure.json", "transcript.jsonl"]) {
    assert.ok((await fs.stat(path.join(result.workspace, record))).isFile(), record);
  }
});
