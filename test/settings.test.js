import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SettingsStore } from "../src/settings.js";

async function tempFile(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-settings-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return path.join(dir, "nested", "settings.json");
}

test("a missing, broken or wrongly typed settings file means the defaults", async (t) => {
  const file = await tempFile(t);
  assert.deepEqual((await new SettingsStore(file).load()).view(), { geoRouting: false });
  await fs.mkdir(path.dirname(file), { recursive: true });
  for (const text of ["{oops", "null", '{"geoRouting":"true"}', '{"geoRouting":1}']) {
    await fs.writeFile(file, text);
    assert.equal((await new SettingsStore(file).load()).geoRouting, false, text);
  }
});

test("a saved setting survives a reload; only true turns it on", async (t) => {
  const file = await tempFile(t);
  const store = new SettingsStore(file);
  assert.equal(await store.setGeoRouting(true), true);
  assert.equal((await new SettingsStore(file).load()).geoRouting, true);
  assert.equal(await store.setGeoRouting("yes"), false);
  assert.equal((await new SettingsStore(file).load()).geoRouting, false);
});
