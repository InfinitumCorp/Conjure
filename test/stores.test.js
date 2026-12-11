// Saving state: concurrent writes, damaged files, and a Gemini-only server taking forecasts.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AccessStore } from "../src/access.js";
import { SettingsStore } from "../src/settings.js";
import { PredictionService } from "../src/predict/service.js";

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "conjure-store-"));

describe("concurrent saves", () => {
  test("many people signing in at once all get in, and all are saved", async () => {
    const file = path.join(tmpDir(), "access.json");
    const store = await new AccessStore({ file, ownerToken: "t" }).load();
    const people = await Promise.all(Array.from({ length: 20 }, (_, i) => store.userByCid({ cid: `cid_${i}` })));
    assert.equal(people.filter(Boolean).length, 20);
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).users.length, 20);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ["access.json"], "no temp files left behind");
  });

  test("settings and forecast records survive overlapping saves", async () => {
    const dir = tmpDir();
    const settings = new SettingsStore(path.join(dir, "settings.json"));
    await Promise.all([true, false, true].map((v) => settings.setGeoRouting(v)));
    assert.equal((await new SettingsStore(path.join(dir, "settings.json")).load()).geoRouting, true);

    const service = new PredictionService({ dir });
    const rec = { id: "pr_x", status: "done", createdAt: new Date().toISOString() };
    await Promise.all(Array.from({ length: 10 }, (_, i) => service.save({ ...rec, n: i })));
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, "pr_x.json"), "utf8")).n, 9, "the last save wins");
  });
});

describe("a damaged account file", () => {
  test("is kept aside, not silently overwritten", async () => {
    const file = path.join(tmpDir(), "access.json");
    fs.writeFileSync(file, '{"products":[{"slug":"scalvs"');
    const errors = [];
    const original = console.error;
    console.error = (m) => errors.push(m);
    try {
      const store = await new AccessStore({ file, ownerToken: "t" }).load();
      await store.userByCid({ cid: "someone" });
    } finally {
      console.error = original;
    }
    const aside = fs.readdirSync(path.dirname(file)).find((f) => f.startsWith("access.json.corrupt-"));
    assert.ok(aside, "the damaged file is still there");
    assert.match(fs.readFileSync(path.join(path.dirname(file), aside), "utf8"), /scalvs/);
    assert.match(errors.join("\n"), /not valid JSON/);
  });

  test("a file that can't be read stops the load", async () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, "access.json")); // reading a directory fails with something other than ENOENT
    await assert.rejects(new AccessStore({ file: path.join(dir, "access.json"), ownerToken: "t" }).load());
  });
});

describe("forecasts need a live model", () => {
  const KEYS = ["ANTHROPIC_API_KEY", "CONJURE_LLM_URL", "CONJURE_MOCK", "GEMINI_API_KEY", "GOOGLE_API_KEY"];

  async function withEnv(env, run) {
    const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
    for (const k of KEYS) delete process.env[k];
    Object.assign(process.env, env);
    try {
      await run();
    } finally {
      for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    }
  }

  const service = () => {
    const s = new PredictionService({ dir: tmpDir() });
    s.pump = () => {}; // queue only: nothing here may call a model
    return s;
  };

  test("a server with only a Gemini key accepts one", () =>
    withEnv({ GEMINI_API_KEY: "test-key-not-real" }, async () => {
      const rec = await service().create({ product: "dashboard", question: "will it rain?" });
      assert.equal(rec.status, "queued");
    }));

  test("a server with no model refuses it", () =>
    withEnv({}, async () => {
      await assert.rejects(service().create({ product: "dashboard", question: "will it rain?" }), /No live model/);
    }));
});

test("a forecast that can't be saved is not left behind as queued", async () => {
  const { PredictionService } = await import("../src/predict/service.js");
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-full-"));
  // The folder is missing, so the write fails the way a full or read-only disk makes it fail.
  const service = new PredictionService({ dir: path.join(dir, "missing") });
  await assert.rejects(service.create({ product: "p", question: "Will it ship?", mock: true }), { code: "ENOENT" });
  assert.deepEqual(service.list(), []);
});
