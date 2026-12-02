// Direct tests for the sandboxed workspace (src/workspace.js). Every path the model supplies
// goes through Workspace.resolve before a read or write, and the file count and size limits
// bound what a run can leave on disk, so both are pinned here.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Workspace, WorkspaceError } from "../src/workspace.js";

async function tempWorkspace() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-ws-"));
  const ws = await new Workspace(path.join(dir, "deliverable")).init();
  return { ws, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

test("init creates the root directory and is chainable", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    const stat = await fs.stat(ws.root);
    assert.ok(stat.isDirectory());
    assert.equal(path.isAbsolute(ws.root), true);
  } finally {
    await cleanup();
  }
});

test("resolve accepts nested relative paths and keeps them inside the root", () => {
  const ws = new Workspace("/tmp/conjure-root-check");
  assert.equal(ws.resolve("a/b/c.txt"), path.join(ws.root, "a", "b", "c.txt"));
  assert.equal(ws.resolve("./index.html"), path.join(ws.root, "index.html"));
  // A path that goes up and comes back down stays inside, so it is allowed.
  assert.equal(ws.resolve("a/../b.txt"), path.join(ws.root, "b.txt"));
});

test("resolve refuses empty, non-string, rooted, drive-letter and escaping paths", () => {
  const ws = new Workspace("/tmp/conjure-root-check");
  const bad = ["", "   ", "/etc/passwd", "C:/x", "c:\\x", "../outside.txt", "..\\outside.txt", "a/../../outside.txt", ".", "./"];
  for (const p of bad) {
    assert.throws(() => ws.resolve(p), WorkspaceError, `should refuse ${JSON.stringify(p)}`);
  }
  assert.throws(() => ws.resolve(undefined), WorkspaceError);
  assert.throws(() => ws.resolve(42), WorkspaceError);
});

test("write then read round-trips UTF-8 contents and reports the relative path", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    const rel = await ws.write("pages\\note.md", "héllo 🌍");
    assert.equal(rel, "pages/note.md", "backslashes are stored as forward slashes");
    assert.equal(await ws.read("pages/note.md"), "héllo 🌍");
  } finally {
    await cleanup();
  }
});

test("write refuses non-string contents", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await assert.rejects(ws.write("a.txt", Buffer.from("x")), WorkspaceError);
    await assert.rejects(ws.write("a.txt", 5), WorkspaceError);
    assert.deepEqual(await ws.list(), [], "nothing is written on refusal");
  } finally {
    await cleanup();
  }
});

test("write enforces the per-file size limit at exactly 512 KiB", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    const max = 512 * 1024;
    await ws.write("ok.txt", "a".repeat(max));
    await assert.rejects(ws.write("big.txt", "a".repeat(max + 1)), /file too large/);
    // The byte count is UTF-8 bytes, not characters: 3 bytes per "€" here.
    await assert.rejects(ws.write("euro.txt", "€".repeat(Math.floor(max / 3) + 1)), /file too large/);
    assert.deepEqual(await ws.list(), ["ok.txt"]);
  } finally {
    await cleanup();
  }
});

test("write enforces the 60-file limit for new files but still allows overwrites", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    for (let i = 0; i < 60; i++) await ws.write(`f${String(i).padStart(2, "0")}.txt`, "x");
    await assert.rejects(ws.write("one-too-many.txt", "x"), /too many files \(max 60\)/);
    // Overwriting an existing file is not a new file and must still work at the limit.
    await ws.write("f00.txt", "changed");
    assert.equal(await ws.read("f00.txt"), "changed");
    assert.equal((await ws.list()).length, 60);
  } finally {
    await cleanup();
  }
});

test("list walks nested directories, returns sorted relative paths and ignores a missing root", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("z.js", "1");
    await ws.write("css/site.css", "2");
    await ws.write("a/b/deep.html", "3");
    assert.deepEqual(await ws.list(), ["a/b/deep.html", "css/site.css", "z.js"]);

    const missing = new Workspace(path.join(os.tmpdir(), "conjure-never-created-" + process.pid));
    assert.deepEqual(await missing.list(), []);
  } finally {
    await cleanup();
  }
});

test("read of a path outside the root is refused before touching the disk", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await assert.rejects(ws.read("../../etc/passwd"), WorkspaceError);
  } finally {
    await cleanup();
  }
});

test("WorkspaceError is an Error subclass so callers can catch it by type", () => {
  const e = new WorkspaceError("boom");
  assert.ok(e instanceof Error);
  assert.ok(e instanceof WorkspaceError);
  assert.equal(e.message, "boom");
});
