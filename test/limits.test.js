import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Workspace } from "../src/workspace.js";
import { PlanLookup } from "../src/plans.js";

test("a build that uses every allowed file can still be recorded", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-full-"));
  try {
    const ws = new Workspace(dir);
    for (let i = 0; i < 60; i++) await ws.write(`f${i}.txt`, "x");
    await assert.rejects(ws.write("one-more.txt", "x"), /too many files/);
    await ws.write("conjure.json", "{}");
    await ws.write("f0.txt", "still editable");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("an unreadable billing reply keeps the plan the person had", async () => {
  let body = JSON.stringify({ products: [{ product: "conjure", plan: "conjure_pro", status: "active" }] });
  const plans = new PlanLookup({ ttlMs: 0, fetchImpl: async () => new Response(body), env: {} });
  assert.equal((await plans.planFor("u_1", "t")).plan.id, "conjure_pro");
  body = "<html>maintenance</html>";
  const after = await plans.planFor("u_1", "t");
  assert.equal(after.plan.id, "conjure_pro");
  assert.equal(after.status, "unavailable");
});
