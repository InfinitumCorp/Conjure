// The offline eval harness (`node eval/run.js --mock`) must keep working: it is the free check that the
// intents in eval/intents.json still build and verify, and it runs without any API key or network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");

test("offline mock eval passes every intent and writes a report", async () => {
  const intents = JSON.parse(await fs.readFile(path.join(root, "eval/intents.json"), "utf8"));
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-eval-test-"));
  try {
    const { stdout } = await execFileAsync(process.execPath, [path.join(root, "eval/run.js"), "--mock", "--out", out], {
      cwd: root,
      timeout: 120_000,
    });
    const summary = JSON.parse(await fs.readFile(path.join(out, "eval-results.json"), "utf8"));
    assert.equal(summary.provider, "mock");
    assert.equal(summary.cases, intents.length);
    assert.equal(summary.passed, intents.length, `every intent passes offline:\n${stdout}`);
    assert.deepEqual(
      summary.rows.map((r) => r.id).sort(),
      intents.map((c) => c.id).sort(),
    );
    assert.equal(summary.costUsd, null, "mock runs cost nothing");
    const report = await fs.readFile(path.join(out, "eval-report.md"), "utf8");
    assert.match(report, new RegExp(`Passed \\*\\*${intents.length}/${intents.length}\\*\\*`));
  } finally {
    await fs.rm(out, { recursive: true, force: true });
  }
});
