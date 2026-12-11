// The command line accepts what the README documents, and explains what it doesn't.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));

async function run(t, ...args) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-cli-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const env = { ...process.env, CONJURE_DATA: path.join(dir, "data") };
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args, "--out", path.join(dir, "out")], { cwd: dir, env }, (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr }));
  });
}

test("--flaw shows the verify and repair loop", async (t) => {
  const r = await run(t, "a click counter", "--mock", "--flaw", "-q");
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /check\(s\) failed/);
  assert.match(r.stdout, /1 repair/);
});

test("an unknown option is named, with the usage, and no stack trace", async (t) => {
  const r = await run(t, "a click counter", "--nonsense");
  assert.equal(r.code, 1);
  assert.match(r.stderr, /--nonsense/);
  assert.match(r.stderr, /Usage:/);
  assert.doesNotMatch(r.stderr, /\n\s+at /);
});
