import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeAtomic } from "../src/atomic-write.js";

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-atomic-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

test("writeAtomic replaces the file and leaves no temp file", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "a.json");
  await writeAtomic(file, "one");
  await writeAtomic(file, "two");
  assert.equal(await fs.readFile(file, "utf8"), "two");
  assert.deepEqual(await fs.readdir(dir), ["a.json"]);
});

test("writes queued at once all succeed and the last one wins", async (t) => {
  const file = path.join(await tempDir(t), "a.json");
  await Promise.all(Array.from({ length: 20 }, (_, i) => writeAtomic(file, String(i))));
  assert.equal(await fs.readFile(file, "utf8"), "19");
});

test("a failed rename removes the temp file, and later writes still run", async (t) => {
  const dir = await tempDir(t);
  const file = path.join(dir, "a.json");
  await fs.mkdir(file); // renaming a file over a directory fails
  await assert.rejects(writeAtomic(file, "private"));
  assert.deepEqual(await fs.readdir(dir), ["a.json"]);
  await fs.rmdir(file);
  await writeAtomic(file, "ok");
  assert.equal(await fs.readFile(file, "utf8"), "ok");
});

test("a leftover temp file does not pass its permissions to the new file", { skip: process.platform === "win32" }, async (t) => {
  const file = path.join(await tempDir(t), "a.json");
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, "stale");
  await fs.chmod(tmp, 0o644);
  await writeAtomic(file, "private", { mode: 0o600 });
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});
