import test from "node:test";
import assert from "node:assert/strict";
import { PlanLookup } from "../src/plans.js";

const proReply = () => new Response(JSON.stringify({ products: [{ product: "conjure", plan: "conjure_pro", status: "active" }] }));

test("PlanLookup cache is capped and evicts the least recently stored person", async () => {
  const p = new PlanLookup({ fetchImpl: async () => proReply(), env: {}, maxEntries: 3 });
  for (const u of ["a", "b", "c", "d", "e"]) await p.planFor(u, "tok");
  assert.equal(p.cache.size, 3);
  assert.deepEqual([...p.cache.keys()], ["c", "d", "e"]);
});

test("PlanLookup refreshing a person moves them to the newest slot", async () => {
  const p = new PlanLookup({ fetchImpl: async () => proReply(), env: {}, maxEntries: 2, ttlMs: 0 });
  await p.planFor("a", "tok");
  await p.planFor("b", "tok");
  await p.planFor("a", "tok"); // expired (ttl 0) so asked again and re-stored
  await p.planFor("c", "tok");
  assert.deepEqual([...p.cache.keys()], ["a", "c"]);
});

test("PlanLookup bad maxEntries falls back to the default cap", () => {
  assert.equal(new PlanLookup({ env: {}, maxEntries: "x" }).maxEntries, 10_000);
  assert.equal(new PlanLookup({ env: {}, maxEntries: -5 }).maxEntries, 1);
});

test("PlanLookup cancels the body of 401 and error replies", async () => {
  for (const status of [401, 503]) {
    let cancelled = false;
    const body = new ReadableStream({ cancel() { cancelled = true; } });
    const p = new PlanLookup({ fetchImpl: async () => new Response(body, { status }), env: {} });
    const r = await p.planFor("u", "tok");
    assert.equal(r.plan.id, "conjure_free");
    assert.equal(r.status, status === 401 ? "signin" : "unavailable");
    assert.ok(cancelled, `body cancelled for ${status}`);
  }
});

test("PlanLookup still reads a good reply after the change", async () => {
  const p = new PlanLookup({ fetchImpl: async () => proReply(), env: {} });
  const r = await p.planFor("u", "tok");
  assert.equal(r.plan.id, "conjure_pro");
  assert.equal(r.status, "ok");
});
