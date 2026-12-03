// Direct tests for the CLI's argument handling and its offline commands (help, list, zip).
// These run the real script in a child process with a temp data dir, so no model is called.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function cli(args, { out } = {}) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "cli-data-"));
  const env = { ...process.env, CONJURE_DATA: data, INFINITUM_GEO_ENABLED: "", ANTHROPIC_API_KEY: "", CONJURE_OUT: out ?? "" };
  return spawnSync(process.execPath, ["src/cli.js", ...args], { cwd: root, env, encoding: "utf8" });
}

/** A fake finished deliverable: a folder with conjure.json and a few files. */
function fakeDeliverable(base, name, { ok = true, at, intent = "a thing" } = {}) {
  const dir = path.join(base, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>x</title>");
  fs.writeFileSync(
    path.join(dir, "conjure.json"),
    JSON.stringify({ intent, provider: "mock", createdAt: at, verification: { ok }, costUsd: 0.0123, history: [] }),
  );
  return dir;
}

describe("cli argument handling", () => {
  test("no arguments prints the usage and exits 1", () => {
    const r = cli([]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /Usage:/);
    assert.match(r.stdout, /conjure refine <dir>/);
  });

  test("--help prints the usage and exits 0", () => {
    const r = cli(["--help"]);
    assert.equal(r.status, 0);
    assert.match(r.stdout, /--mock/);
    assert.match(r.stdout, /-q/);
  });

  test("refine without both a folder and a change prints the usage and exits 1", () => {
    const r = cli(["refine", "somewhere"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /Usage:/);
  });

  test("zip without exactly one folder prints the usage and exits 1", () => {
    const r = cli(["zip"]);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /Usage:/);
  });
});

describe("cli zip", () => {
  test("refuses a folder Conjure did not create (no conjure.json)", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-plain-"));
    fs.writeFileSync(path.join(dir, "index.html"), "hi");
    const r = cli(["zip", dir]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /no conjure\.json/);
  });

  test("packages a deliverable into a zip at --out and reports the file count", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cli-zip-"));
    const dir = fakeDeliverable(base, "pomodoro");
    const target = path.join(base, "out.zip");
    const r = cli(["zip", dir, "--out", target]);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /2 files/);
    const bytes = fs.readFileSync(target);
    assert.equal(bytes.readUInt32LE(0), 0x04034b50, "starts with a local file header");
    assert.ok(bytes.includes(Buffer.from("pomodoro/index.html")), "entries are under the folder name");
  });
});

describe("cli list", () => {
  test("says so when the output folder has no deliverables", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cli-empty-"));
    const r = cli(["list"], { out: base });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /No deliverables in/);
  });

  test("lists deliverables newest first, with pass/fail marks, provider, cost and intent", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cli-list-"));
    fakeDeliverable(base, "older", { at: "2026-01-01T10:00:00.000Z", intent: "old one" });
    fakeDeliverable(base, "newer", { at: "2026-06-01T10:00:00.000Z", ok: false, intent: "new one" });
    fs.mkdirSync(path.join(base, "not-a-build")); // no conjure.json: skipped without error
    const r = cli(["list"], { out: base });
    assert.equal(r.status, 0, r.stderr);
    const newer = r.stdout.indexOf("newer");
    const older = r.stdout.indexOf("older");
    assert.ok(newer >= 0 && older > newer, "newer listed first");
    assert.match(r.stdout, /✗ newer/);
    assert.match(r.stdout, /✓ older/);
    assert.match(r.stdout, /mock ~\$0\.0123/);
    assert.match(r.stdout, /new one/);
    assert.doesNotMatch(r.stdout, /not-a-build/);
  });

  test("a hand-edited cost that is not a number is left out, and the other deliverables still list", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cli-badcost-"));
    fakeDeliverable(base, "good", { at: "2026-06-01T10:00:00.000Z", intent: "good one" });
    const bad = path.join(base, "badcost");
    fs.mkdirSync(bad);
    fs.writeFileSync(
      path.join(bad, "conjure.json"),
      JSON.stringify({ intent: "bad cost", provider: "mock", createdAt: "2026-05-01T10:00:00.000Z", verification: { ok: true }, costUsd: "0.5", history: [] }),
    );
    const r = cli(["list"], { out: base });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /good one/);
    assert.match(r.stdout, /bad cost/);
    assert.doesNotMatch(r.stderr, /toFixed/);
  });

  test("a truncated conjure.json is left out and named on stderr, and its bytes are not touched", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cli-truncated-"));
    fakeDeliverable(base, "good", { at: "2026-06-01T10:00:00.000Z", intent: "good one" });
    const bad = path.join(base, "cut-off");
    fs.mkdirSync(bad);
    const truncated = '{"intent": "cut off mid-wri';
    fs.writeFileSync(path.join(bad, "conjure.json"), truncated);
    const r = cli(["list"], { out: base });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /good one/);
    assert.doesNotMatch(r.stdout, /cut-off/);
    assert.match(r.stderr, /cut-off\/conjure\.json is not readable/);
    assert.equal(fs.readFileSync(path.join(bad, "conjure.json"), "utf8"), truncated);
  });

  test("a folder with no conjure.json is skipped without a warning", () => {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), "cli-nomanifest-"));
    fakeDeliverable(base, "good", { at: "2026-06-01T10:00:00.000Z", intent: "good one" });
    fs.mkdirSync(path.join(base, "not-a-build"));
    const r = cli(["list"], { out: base });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /good one/);
    assert.equal(r.stderr, "");
  });
});
