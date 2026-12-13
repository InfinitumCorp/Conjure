// A write that fails leaves no folders behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Workspace } from "../src/workspace.js";

const TOO_LONG = "n".repeat(300);

async function fresh(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-write-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return new Workspace(dir);
}

test("an over-long file name leaves none of the folders made for it", async (t) => {
  const ws = await fresh(t);
  await assert.rejects(ws.write(`a/b/${TOO_LONG}`, "x"), { code: "ENAMETOOLONG" });
  assert.deepEqual((await ws.entries()).folders, []);
  // The name is free for a file afterwards.
  assert.equal(await ws.write("a", "x"), "a");
});

test("an over-long folder name part way down leaves none of the folders above it", async (t) => {
  const ws = await fresh(t);
  await assert.rejects(ws.write(`a/b/${TOO_LONG}/c.md`, "x"), { code: "ENAMETOOLONG" });
  assert.deepEqual((await ws.entries()).folders, []);
});

test("folders that were there before a failed write stay", async (t) => {
  const ws = await fresh(t);
  await fs.mkdir(path.join(ws.root, "keep", "empty"), { recursive: true });
  await assert.rejects(ws.write(`keep/empty/new/${TOO_LONG}`, "x"), { code: "ENAMETOOLONG" });
  assert.deepEqual((await ws.entries()).folders, ["keep", "keep/empty"]);
});
