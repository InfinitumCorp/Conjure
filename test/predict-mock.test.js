// Direct tests for the offline mock used by prediction runs (src/predict/mock.js). The mock must
// answer each prompt the service sends with the shape the pipeline expects, deterministically, so
// the whole run works without a key. These check the contract, not the wording of the answers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mockComplete, mockReportFetch } from "../src/predict/mock.js";

const complete = mockComplete();

test("background brief: plain prose that quotes the start of the question", async () => {
  const text = await complete("You write a background brief for a forecasting simulation.", "Will the sensor ship in June?");
  assert.match(text, /Will the sensor ship in June\?/);
  assert.ok(!text.trim().startsWith("{"), "a brief is prose, not JSON");
});

test("world map: JSON with entities, relations that point at real entities, and facts", async () => {
  const world = JSON.parse(await complete("You map the world behind a forecasting question.", "Q"));
  const ids = new Set(world.entities.map((e) => e.id));
  assert.ok(world.entities.length >= 3);
  assert.equal(new Set(ids).size, world.entities.length, "entity ids are unique");
  for (const r of world.relations) {
    assert.ok(ids.has(r.from) && ids.has(r.to), `relation ${r.from}->${r.to} names known entities`);
  }
  assert.ok(Array.isArray(world.facts) && world.facts.length > 0);
  assert.ok(world.poles.for && world.poles.against);
});

test("personas: honours the requested count, continues numbering, and uses valid fields", async () => {
  const system = "You create diverse, realistic personas for a social simulation.";
  const first = JSON.parse(await complete(system, "Create 4 new personas.\nAlready created: none yet"));
  assert.equal(first.personas.length, 4);
  assert.deepEqual(first.personas.map((p) => p.name), ["Agent 1", "Agent 2", "Agent 3", "Agent 4"]);

  const second = JSON.parse(await complete(system, "Create 2 new personas.\nAlready created: Agent 1, Agent 2, Agent 3, Agent 4"));
  assert.deepEqual(second.personas.map((p) => p.name), ["Agent 5", "Agent 6"], "names continue from the existing count");

  for (const p of [...first.personas, ...second.personas]) {
    assert.ok(p.stance >= -0.6 && p.stance <= 1, `stance ${p.stance} is in the mock range`);
    assert.ok(Number.isInteger(p.influence) && p.influence >= 1 && p.influence <= 5);
    assert.match(p.entityId, /^e[1-5]$/);
    assert.ok(p.role && p.traits && p.goals);
  }
});

test("personas: the same prompt gives the same answer", async () => {
  const system = "You create diverse, realistic personas for a social simulation.";
  const user = "Question: Q\nCreate 3 new personas.\nAlready created: none yet";
  assert.equal(await complete(system, user), await complete(system, user));
});

test("simulation round: one action per AGENT id, with known action kinds", async () => {
  const system = "You play several people in a social simulation, each true to their own persona.";
  const user = "AGENT a1: Ann\nAGENT a2: Ben\nAGENT a3: Cy\n[p1] first post\n[p2] second post";
  const out = JSON.parse(await complete(system, user));
  assert.deepEqual(out.actions.map((a) => a.agentId), ["a1", "a2", "a3"]);
  for (const a of out.actions) {
    assert.ok(["post", "reply", "like", "idle"].includes(a.action), `unknown action ${a.action}`);
    assert.equal(typeof a.text, "string");
    assert.ok(Math.abs(a.stanceShift) <= 0.2, "stance shifts stay small");
    if (a.action === "reply" || a.action === "like") assert.ok(["p1", "p2"].includes(a.targetPostId));
  }
});

test("simulation round with no posts: nobody likes or replies to anything", async () => {
  const system = "You play several people in a social simulation, each true to their own persona.";
  const out = JSON.parse(await complete(system, "AGENT a1: Ann\nAGENT a2: Ben"));
  for (const a of out.actions) assert.ok(a.action !== "like" && a.action !== "reply");
});

test("speaking as a persona and unknown prompts get plain fallbacks", async () => {
  assert.match(await complete("You are Ann, a customer.", "What do you think?"), /Offline mock answer/);
  assert.equal(await complete("Something else entirely.", "x"), "{}");
});

test("report fetch: a Messages-API reply whose text is a complete report", async () => {
  const fetchImpl = mockReportFetch();
  const res = await fetchImpl("https://example.invalid/v1/messages", {
    body: JSON.stringify({ messages: [{ role: "user", content: "Write the final report." }] }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.stop_reason, "end_turn");
  const report = JSON.parse(body.content[0].text);
  assert.ok(report.probability >= 0 && report.probability <= 1);
  assert.equal(typeof report.outcome, "string");
  assert.equal(typeof report.forecast, "string");
  assert.ok(Array.isArray(report.drivers) && Array.isArray(report.signals) && Array.isArray(report.assumptions));
  assert.equal(report.confidence, "low");
});
