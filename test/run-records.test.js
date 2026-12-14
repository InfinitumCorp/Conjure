// Conjure's own records: a disk problem while saving them must not damage a build or hide what happened.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { conjure, refine } from "../src/engine.js";
import { MockProvider } from "../src/providers.js";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "conjure-records-"));
const build = async (onEvent) => conjure({ intent: "a coin flipper", provider: new MockProvider(), outDir: await tmp(), onEvent });
const manifestOf = (dir) => fs.readFile(path.join(dir, "conjure.json"), "utf8");

/** A folder where the log should be, so appending to it fails. */
function blockTranscript(root) {
  const file = path.join(root, "transcript.jsonl");
  rmSync(file, { force: true });
  mkdirSync(file);
}

describe("saving a run's records", () => {
  test("a build still succeeds when its log can't be written", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const result = await build((e) => e.type === "phase" && e.phase === "forge" && blockTranscript(e.workspace));
    assert.equal(JSON.parse(await manifestOf(result.workspace)).intent, "a coin flipper");
    assert.match(logged.mock.calls[0].arguments[0], /transcript not saved/);
  });

  test("a failed refine reports its own error, not the log's", async (t) => {
    t.mock.method(console, "error", () => {});
    const { workspace: dir } = await build();
    blockTranscript(dir);
    const provider = { name: "x", model: "x", async turn() { throw new Error("model server went away"); } };
    await assert.rejects(refine({ dir, change: "add sound", provider }), /went away/);
  });

  test("a disk that fills while conjure.json is rewritten leaves the old one", async (t) => {
    const { workspace: dir } = await build();
    const before = await manifestOf(dir);
    const writeFile = fs.writeFile;
    t.mock.method(fs, "writeFile", async (file, data, options) => {
      if (!path.basename(String(file)).startsWith("conjure.json")) return writeFile(file, data, options);
      await writeFile(file, String(data).slice(0, 20), options);
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    });
    await assert.rejects(refine({ dir, change: "add sound", provider: new MockProvider() }), /ENOSPC/);
    assert.equal(await manifestOf(dir), before);
    assert.deepEqual((await fs.readdir(dir)).filter((f) => f.endsWith(".tmp")), []);
  });

  test("a long history doesn't stop a build from being refined", async () => {
    const { workspace: dir } = await build();
    const manifest = JSON.parse(await manifestOf(dir));
    manifest.history = Array.from({ length: 140 }, () => ({ change: "x".repeat(4000) }));
    await fs.writeFile(path.join(dir, "conjure.json"), JSON.stringify(manifest));
    const result = await refine({ dir, change: "add sound", provider: new MockProvider() });
    assert.equal(result.history.length, 141);
  });
});
