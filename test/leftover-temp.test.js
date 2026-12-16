// A process killed while saving conjure.json leaves a temp copy; it must not ship with the build.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { zipDeliverable } from "../src/zip.js";

test("a leftover conjure.json temp file stays out of the zip", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-tmp-"));
  await fs.mkdir(path.join(dir, "sub"));
  for (const f of ["index.html", "conjure.json", "conjure.json.4242.tmp", "notes.tmp", "sub/conjure.json.1.tmp"]) {
    await fs.writeFile(path.join(dir, f), "x");
  }
  const { files } = await zipDeliverable(dir);
  assert.deepEqual(files, ["conjure.json", "index.html", "notes.tmp", "sub/conjure.json.1.tmp"]);
  await fs.rm(dir, { recursive: true, force: true });
});
