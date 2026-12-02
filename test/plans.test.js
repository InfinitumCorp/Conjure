// Direct tests for src/plans.js: the billing-hub lookup (URL, bearer token, cache, failure
// handling), the subscribe/manage links, the best-paid-plan rule and the concurrency table.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_HUB, PLANS, PlanLookup, STAFF_PLAN, conjurePlanFrom, planTable } from "../src/plans.js";

function hubFetch(answers) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    if (next === undefined) throw new Error("no answer queued");
    return next;
  };
  return { fetchImpl, calls };
}

const proAnswer = () =>
  new Response(JSON.stringify({ products: [{ product: "conjure", plan: "conjure_pro", status: "active" }] }), { status: 200 });

test("the hub URL is the default, and a trailing slash on a custom hub is dropped", async () => {
  const { fetchImpl, calls } = hubFetch([proAnswer(), proAnswer()]);
  await new PlanLookup({ fetchImpl, ttlMs: 0 }).planFor("u1", "tok");
  assert.equal(calls[0].url, `${DEFAULT_HUB}/api/billing/me`);
  await new PlanLookup({ hub: "https://hub.example///", fetchImpl, ttlMs: 0 }).planFor("u1", "tok");
  assert.equal(calls[1].url, "https://hub.example/api/billing/me");
});

test("the lookup sends the person's own token as a bearer header and asks for JSON", async () => {
  const { fetchImpl, calls } = hubFetch([proAnswer()]);
  await new PlanLookup({ fetchImpl }).planFor("u1", "the-token");
  assert.equal(calls[0].init.headers.authorization, "Bearer the-token");
  assert.equal(calls[0].init.headers.accept, "application/json");
  assert.ok(calls[0].init.signal, "request has a timeout signal");
});

test("a fresh answer is cached: a second call inside the TTL does not reach the hub", async () => {
  const { fetchImpl, calls } = hubFetch([proAnswer()]);
  const p = new PlanLookup({ fetchImpl, ttlMs: 60_000 });
  // The first answer is remembered with an age of zero; the second call must be served from cache.
  const first = await p.planFor("u1", "tok");
  const second = await p.planFor("u1", "tok");
  assert.equal(calls.length, 1);
  assert.equal(first.plan.id, "conjure_pro");
  assert.equal(second.plan.id, "conjure_pro");
  assert.equal(second.status, "ok");
});

test("forget() drops a cached plan so the next call asks the hub again", async () => {
  const { fetchImpl, calls } = hubFetch([proAnswer(), proAnswer()]);
  const p = new PlanLookup({ fetchImpl, ttlMs: 60_000 });
  await p.planFor("u1", "tok");
  p.forget("u1");
  await p.planFor("u1", "tok");
  assert.equal(calls.length, 2);
});

test("an expired token (401) downgrades to Free and asks for a fresh sign-in", async () => {
  const { fetchImpl } = hubFetch([proAnswer(), new Response("", { status: 401 })]);
  const p = new PlanLookup({ fetchImpl, ttlMs: 0 });
  assert.equal((await p.planFor("u1", "tok")).plan.id, "conjure_pro");
  const r = await p.planFor("u1", "stale");
  assert.equal(r.plan.id, "conjure_free");
  assert.equal(r.status, "signin");
});

test("a server error keeps the last known paid plan and reports unavailable", async () => {
  const { fetchImpl } = hubFetch([proAnswer(), new Response("", { status: 500 })]);
  const p = new PlanLookup({ fetchImpl, ttlMs: 0 });
  await p.planFor("u1", "tok");
  const r = await p.planFor("u1", "tok");
  assert.equal(r.plan.id, "conjure_pro");
  assert.equal(r.status, "unavailable");
});

test("a server error with no earlier answer falls back to Free, and failures are remembered briefly", async () => {
  const { fetchImpl, calls } = hubFetch([new Response("", { status: 503 })]);
  const p = new PlanLookup({ fetchImpl });
  const r = await p.planFor("u9", "tok");
  assert.equal(r.plan.id, "conjure_free");
  assert.equal(r.status, "unavailable");
  // Inside the one-minute failure memory the hub is not asked again.
  await p.planFor("u9", "tok");
  assert.equal(calls.length, 1);
});

test("a network failure is reported as unavailable, never thrown", async () => {
  const { fetchImpl } = hubFetch([new Error("socket hang up")]);
  const r = await new PlanLookup({ fetchImpl }).planFor("u1", "tok");
  assert.equal(r.status, "unavailable");
  assert.equal(r.plan.id, "conjure_free");
});

test("a 200 answer that is not JSON counts as no paid products, not an error", async () => {
  const { fetchImpl } = hubFetch([new Response("<html>oops</html>", { status: 200 })]);
  const r = await new PlanLookup({ fetchImpl }).planFor("u1", "tok");
  assert.equal(r.plan.id, "conjure_free");
  assert.equal(r.status, "ok");
});

test("the subscribe and manage links point at the hub and carry an encoded return URL", () => {
  const p = new PlanLookup({ hub: "https://hub.example/" });
  const back = "https://conjure.example/app?x=1&y=2";
  const l = p.links(back);
  const r = encodeURIComponent(back);
  assert.equal(l.pro, `https://hub.example/api/billing/subscribe?plan=conjure_pro&return=${r}`);
  assert.equal(l.team, `https://hub.example/api/billing/subscribe?plan=conjure_team&return=${r}`);
  assert.equal(l.manage, `https://hub.example/api/billing/manage?return=${r}`);
});

test("the best paid Conjure plan wins, and past-due or bundled subscriptions count", () => {
  const products = [
    { product: "conjure", plan: "conjure_pro", status: "past_due" },
    { product: "conjure", plan: "conjure_team", status: "bundled" },
    { product: "conjure", plan: "conjure_pro", status: "active" },
  ];
  assert.equal(conjurePlanFrom({ products }), "conjure_team");
  assert.equal(conjurePlanFrom({ products: [{ product: "conjure", plan: "conjure_pro", status: "incomplete" }] }), "conjure_free");
  assert.equal(conjurePlanFrom({ products: "not a list" }), "conjure_free");
  assert.equal(conjurePlanFrom({ products: [null, { product: "conjure" }] }), "conjure_free");
});

test("planTable clamps the free and staff concurrency to 1..10 and ignores bad values", () => {
  const t = planTable({ CONJURE_USER_CONCURRENCY: "4", CONJURE_STAFF_CONCURRENCY: "6" });
  assert.equal(t.conjure_free.concurrent, 4);
  assert.equal(t.staff.concurrent, 6);
  assert.equal(planTable({ CONJURE_USER_CONCURRENCY: "99" }).conjure_free.concurrent, 10);
  assert.equal(planTable({ CONJURE_USER_CONCURRENCY: "0" }).conjure_free.concurrent, PLANS.conjure_free.concurrent);
  assert.equal(planTable({ CONJURE_STAFF_CONCURRENCY: "-3" }).staff.concurrent, STAFF_PLAN.concurrent);
  assert.equal(planTable({ CONJURE_STAFF_CONCURRENCY: "abc" }).staff.concurrent, 1);
  assert.equal(planTable({}).staff.builds, Infinity);
});

test("planTable does not mutate the shared plan constants", () => {
  planTable({ CONJURE_USER_CONCURRENCY: "7" });
  assert.equal(PLANS.conjure_free.concurrent, 1);
  assert.equal(STAFF_PLAN.concurrent, 1);
});

test("PlanLookup returns the plan with the concurrency from its own environment", async () => {
  const { fetchImpl } = hubFetch([new Response("{}", { status: 200 })]);
  const r = await new PlanLookup({ fetchImpl, env: { CONJURE_USER_CONCURRENCY: "3" } }).planFor("u1", "tok");
  assert.equal(r.plan.id, "conjure_free");
  assert.equal(r.plan.concurrent, 3);
});
