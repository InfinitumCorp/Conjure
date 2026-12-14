// Refining a build the user already has: it either lands whole or leaves the build alone.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { conjure, refine, ConjureCancelled } from "../src/engine.js";
import { MockProvider } from "../src/providers.js";
import { Workspace } from "../src/workspace.js";
import { spawnServer } from "./helpers.mjs";

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), "conjure-refine-"));

async function files(dir) {
  const ws = new Workspace(dir);
  const out = {};
  for (const f of await ws.list()) if (f !== "transcript.jsonl") out[f] = await ws.read(f);
  return out;
}

/** Overwrites a file, adds one in a new folder, then fails the way `end` says. */
function breaksHalfway(end) {
  let turn = 0;
  return {
    name: "x", model: "x",
    async turn() {
      if (turn++) return end();
      const write = (p, contents, i) => ({ type: "tool_use", id: `t${i}`, name: "write_file", input: { path: p, contents } });
      return { stop_reason: "tool_use", usage: {}, content: [write("app.js", "broken(", 0), write("extra/new.js", "half", 1)] };
    },
  };
}

describe("a refine that doesn't finish", () => {
  const built = async () => (await conjure({ intent: "a coin flipper", provider: new MockProvider(), outDir: await tmp() })).workspace;

  test("a model error leaves the build as it was", async () => {
    const dir = await built();
    const before = await files(dir);
    const provider = breaksHalfway(() => { throw new Error("model server went away"); });
    await assert.rejects(refine({ dir, change: "add sound", provider }), /went away/);
    assert.deepEqual(await files(dir), before);
  });

  test("so does pressing Stop", async () => {
    const dir = await built();
    const before = await files(dir);
    const stop = new AbortController();
    const provider = breaksHalfway(() => { stop.abort(); throw new Error("aborted"); });
    await assert.rejects(refine({ dir, change: "add sound", provider, signal: stop.signal }), ConjureCancelled);
    assert.deepEqual(await files(dir), before);
  });

  test("folders it created are removed, so their names are free again", async () => {
    const dir = await built();
    const kept = path.join(dir, "assets", "empty");
    await fs.mkdir(kept, { recursive: true });
    let turn = 0;
    const provider = {
      name: "x", model: "x",
      async turn() {
        if (turn++) throw new Error("model server went away");
        const write = (p, i) => ({ type: "tool_use", id: `t${i}`, name: "write_file", input: { path: p, contents: "half" } });
        return { stop_reason: "tool_use", usage: {}, content: [write("extra/deep/new.js", 0), write("assets/more/new.js", 1)] };
      },
    };
    await assert.rejects(refine({ dir, change: "add sound", provider }), /went away/);
    await assert.rejects(fs.stat(path.join(dir, "extra")), { code: "ENOENT" });
    await assert.rejects(fs.stat(path.join(dir, "assets", "more")), { code: "ENOENT" });
    assert.ok((await fs.stat(kept)).isDirectory(), "folders that were already there stay");
    await new Workspace(dir).write("extra", "now a file");
  });

  test("a refine that finishes keeps its changes", async () => {
    const dir = await built();
    await refine({ dir, change: "add sound", provider: new MockProvider() });
    assert.match((await files(dir))["CHANGELOG.md"], /add sound/);
  });
});

test("one build can't be refined by two runs at once", async () => {
  const out = await tmp();
  const s = await spawnServer({ CONJURE_OUT: out, CONJURE_DATA: await tmp(), CONJURE_MOCK_DELAY: "200", CONJURE_STAFF_CONCURRENCY: "3" });
  try {
    const post = (p, body) => fetch(`${s.base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const build = async (intent) => {
      const text = await (await post("/api/conjure", { intent })).text();
      return JSON.parse(text.split("\n\n").find((c) => c.includes('"type":"done"')).slice(6)).dir;
    };
    const one = await build("a coin flipper");
    const two = await build("a dice roller");
    const first = await post("/api/refine", { dir: one, change: "add sound" });
    assert.equal(first.status, 200);
    const again = await post("/api/refine", { dir: one, change: "add colour" });
    assert.equal(again.status, 409);
    const other = await post("/api/refine", { dir: two, change: "add colour" });
    assert.equal(other.status, 200, "a different build is free");
    await Promise.all([first.text(), other.text()]);
    assert.equal((await post("/api/refine", { dir: one, change: "add colour" })).status, 200, "free again once the run ends");
  } finally {
    s.stop();
  }
});
