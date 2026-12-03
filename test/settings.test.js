// Direct tests for the staff preferences store (src/settings.js). A missing or damaged settings
// file must fall back to defaults, only a literal `true` turns geo routing on, and saves must
// land as one complete file with no temporary file left behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SettingsStore, conjureDataDir } from "../src/settings.js";

async function tempFile(name = "settings.json") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-settings-"));
  const file = path.join(dir, "data", name);
  return { file, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

async function withDataEnv(value, fn) {
  const before = process.env.CONJURE_DATA;
  if (value === undefined) delete process.env.CONJURE_DATA;
  else process.env.CONJURE_DATA = value;
  try {
    return fn();
  } finally {
    if (before === undefined) delete process.env.CONJURE_DATA;
    else process.env.CONJURE_DATA = before;
  }
}

test("conjureDataDir honours CONJURE_DATA and resolves it to an absolute path", async () => {
  await withDataEnv("relative/store", () => {
    assert.equal(conjureDataDir(), path.resolve("relative/store"));
    assert.equal(path.isAbsolute(conjureDataDir()), true);
  });
});

test("conjureDataDir defaults to conjure-data under the working directory", async () => {
  await withDataEnv(undefined, () => {
    assert.equal(conjureDataDir(), path.resolve("conjure-data"));
  });
});

test("a store starts with every setting off and load() is chainable", async () => {
  const { file, cleanup } = await tempFile();
  try {
    const store = new SettingsStore(file);
    assert.equal(store.geoRouting, false);
    assert.equal((await store.load()), store);
    assert.deepEqual(store.view(), { geoRouting: false });
  } finally {
    await cleanup();
  }
});

test("a missing settings file loads as defaults and writes nothing", async () => {
  const { file, cleanup } = await tempFile();
  try {
    const store = await new SettingsStore(file).load();
    assert.equal(store.geoRouting, false);
    await assert.rejects(fs.stat(file), { code: "ENOENT" });
  } finally {
    await cleanup();
  }
});

test("a damaged settings file loads as defaults instead of throwing", async () => {
  const { file, cleanup } = await tempFile();
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, "{ not json", "utf8");
    const store = await new SettingsStore(file).load();
    assert.equal(store.geoRouting, false);
    // Named on the server log, so a geo switch that turned itself off is not silent.
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /settings\.json is not valid JSON/);
  } finally {
    console.warn = realWarn;
    await cleanup();
  }
});

test("a missing settings file does not log a warning", async () => {
  const { file, cleanup } = await tempFile();
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await new SettingsStore(file).load();
    assert.deepEqual(warnings, []);
  } finally {
    console.warn = realWarn;
    await cleanup();
  }
});

test("a settings file that cannot be read loads as defaults and says why", async () => {
  const { file, cleanup } = await tempFile();
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    // A directory at the file path makes readFile fail with EISDIR, which is not a parse error.
    await fs.mkdir(file, { recursive: true });
    const store = await new SettingsStore(file).load();
    assert.equal(store.geoRouting, false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /settings\.json could not be read/);
  } finally {
    console.warn = realWarn;
    await cleanup();
  }
});

test("only a literal true turns geo routing on when loading", async () => {
  const cases = [
    [{ geoRouting: true }, true],
    [{ geoRouting: "true" }, false],
    [{ geoRouting: 1 }, false],
    [{ geoRouting: "yes" }, false],
    [{ geoRouting: null }, false],
    [{}, false],
    [null, false],
    ["geoRouting", false],
  ];
  for (const [contents, expected] of cases) {
    const { file, cleanup } = await tempFile();
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(contents), "utf8");
      const store = await new SettingsStore(file).load();
      assert.equal(store.geoRouting, expected, `loaded ${JSON.stringify(contents)}`);
    } finally {
      await cleanup();
    }
  }
});

test("setGeoRouting stores only a literal true as on and returns the stored value", async () => {
  const { file, cleanup } = await tempFile();
  try {
    const store = new SettingsStore(file);
    assert.equal(await store.setGeoRouting(true), true);
    assert.equal(store.geoRouting, true);
    assert.equal(await store.setGeoRouting("true"), false);
    assert.equal(await store.setGeoRouting(1), false);
    assert.equal(await store.setGeoRouting(undefined), false);
    assert.equal(store.geoRouting, false);
  } finally {
    await cleanup();
  }
});

test("a saved setting is read back by a new store on the same file", async () => {
  const { file, cleanup } = await tempFile();
  try {
    await new SettingsStore(file).setGeoRouting(true);
    const reloaded = await new SettingsStore(file).load();
    assert.equal(reloaded.geoRouting, true);
    await reloaded.setGeoRouting(false);
    assert.equal((await new SettingsStore(file).load()).geoRouting, false);
  } finally {
    await cleanup();
  }
});

test("save writes only the known keys, creates the directory and leaves no temp file", async () => {
  const { file, cleanup } = await tempFile();
  try {
    const store = new SettingsStore(file);
    store.data.unrelated = "should not persist";
    await store.setGeoRouting(true);
    const parsed = JSON.parse(await fs.readFile(file, "utf8"));
    assert.deepEqual(parsed, { geoRouting: true });
    const leftovers = (await fs.readdir(path.dirname(file))).filter((n) => n.endsWith(".tmp"));
    assert.deepEqual(leftovers, []);
  } finally {
    await cleanup();
  }
});

test("the settings file is private to its owner", async () => {
  if (process.platform === "win32") return;
  const { file, cleanup } = await tempFile();
  try {
    await new SettingsStore(file).setGeoRouting(true);
    const stat = await fs.stat(file);
    assert.equal(stat.mode & 0o777, 0o600);
  } finally {
    await cleanup();
  }
});

test("view() returns a fresh object, so callers cannot change the stored setting", async () => {
  const { file, cleanup } = await tempFile();
  try {
    const store = new SettingsStore(file);
    await store.setGeoRouting(true);
    const view = store.view();
    view.geoRouting = false;
    assert.equal(store.geoRouting, true);
    assert.notEqual(store.view(), store.view());
  } finally {
    await cleanup();
  }
});

test("overlapping saves all succeed and the file holds the newest value with no temp file left", async () => {
  const { file, cleanup } = await tempFile();
  try {
    const store = new SettingsStore(file);
    const saves = [];
    for (let i = 0; i < 40; i += 1) saves.push(store.setGeoRouting(i % 2 === 0));
    // The last toggle (i = 39) is odd, so it sets geo routing to false.
    await Promise.all(saves);
    assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), { geoRouting: false });
    const leftovers = (await fs.readdir(path.dirname(file))).filter((n) => n.endsWith(".tmp"));
    assert.deepEqual(leftovers, []);
  } finally {
    await cleanup();
  }
});

test("a failed save leaves no temp file and the next save still works", async () => {
  const { file, cleanup } = await tempFile();
  try {
    const store = new SettingsStore(file);
    // A directory at the file's path makes the final rename fail after the temp file is written.
    await fs.mkdir(file, { recursive: true });
    await assert.rejects(store.setGeoRouting(true));
    const leftovers = (await fs.readdir(path.dirname(file))).filter((n) => n.endsWith(".tmp"));
    assert.deepEqual(leftovers, []);
    await fs.rm(file, { recursive: true, force: true });
    await store.setGeoRouting(true);
    assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")), { geoRouting: true });
  } finally {
    await cleanup();
  }
});
