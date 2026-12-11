// A local server (no access token) keeps its builds across restarts.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AccessStore } from "../src/access.js";
import { spawnServer } from "./helpers.mjs";

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "conjure-restart-"));

test("the local account's build folder is the same after a restart", async () => {
  const file = path.join(tmpDir(), "access.json");
  const space = async () => (await new AccessStore({ file }).load()).spaceFor({ id: "local" });
  assert.equal(await space(), await space());
});

test("two fresh servers don't share a build folder", async () => {
  const space = async () => (await new AccessStore({ file: path.join(tmpDir(), "access.json") }).load()).spaceFor({ id: "local" });
  assert.notEqual(await space(), await space());
});

test("a key file cut short is replaced, not used", async () => {
  const dir = tmpDir();
  const file = path.join(dir, "access.json");
  fs.writeFileSync(path.join(dir, "local-secret"), "");
  const space = async () => (await new AccessStore({ file }).load()).spaceFor({ id: "local" });
  const first = await space();
  assert.match(fs.readFileSync(path.join(dir, "local-secret"), "utf8"), /^[0-9a-f]{64}$/);
  assert.equal(await space(), first);
});

test("a build made before a restart is still in history after it", async () => {
  const root = tmpDir();
  const env = { CONJURE_OUT: path.join(root, "out"), CONJURE_DATA: path.join(root, "data"), CONJURE_ACCESS_TOKEN: "" };
  // A build from the CLI, directly in the output folder: the server takes it into the local account.
  const dir = path.join(env.CONJURE_OUT, "timer-abc");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "conjure.json"), JSON.stringify({ intent: "a timer", plan: { name: "Timer" }, files: [], createdAt: new Date().toISOString() }));
  for (let start = 1; start <= 2; start++) {
    const server = await spawnServer(env);
    try {
      const builds = await (await fetch(`${server.base}/api/history`)).json();
      assert.deepEqual(builds.map((b) => b.dir), ["timer-abc"], `start ${start}`);
    } finally {
      server.stop();
    }
  }
});
