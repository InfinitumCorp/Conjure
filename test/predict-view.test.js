// Direct tests for what prediction runs expose (src/predict/service.js): publicView must hide the
// model internals and per-persona memory, trim the feed, and only include geo when it was stored;
// modelSetup must pick the provider in a fixed order and never fall back to the mock silently.
import { test } from "node:test";
import assert from "node:assert/strict";
import { publicView, modelSetup } from "../src/predict/service.js";

function record(extra = {}) {
  return {
    id: "pred_1", product: "acme", user: "u1", source: "web", status: "done", error: undefined,
    question: "Will it ship?", mode: "forecast", createdAt: 1, startedAt: 2, finishedAt: 3,
    rounds: 4, sources: ["a"], research: undefined,
    ...extra,
  };
}

function simulation(extra = {}) {
  const personas = Array.from({ length: 3 }, (_, i) => ({ id: `a${i}`, name: `P${i}`, memory: ["secret recall"], stance: 0.1 }));
  const feed = Array.from({ length: 100 }, (_, i) => ({ id: `p${i}`, text: `post ${i}` }));
  return {
    round: 2, rounds: 4, personas, poles: { for: "yes", against: "no" }, stats: [{ r: 1 }],
    report: { outcome: "ok", probability: 0.6, steps: [{ internal: true }] },
    calls: 7, maxCalls: 40, seedSummary: "seed", entities: [{ id: "e1" }], feed,
    ...extra,
  };
}

test("publicView without full: summary-level fields only, no personas, entities or feed", () => {
  const view = publicView(record({ sim: simulation() }));
  assert.equal(view.id, "pred_1");
  assert.equal(view.round, 2);
  assert.equal(view.rounds, 4);
  assert.equal(view.agents, 3);
  assert.deepEqual(view.poles, { for: "yes", against: "no" });
  assert.equal(view.calls, 7);
  assert.equal(view.maxCalls, 40);
  assert.equal("personas" in view, false);
  assert.equal("entities" in view, false);
  assert.equal("feed" in view, false);
  assert.equal("summary" in view, false);
  assert.equal("geo" in view, false);
});

test("publicView strips the report's internal steps but keeps the rest of the report", () => {
  const view = publicView(record({ sim: simulation() }));
  assert.equal(view.report.outcome, "ok");
  assert.equal(view.report.probability, 0.6);
  assert.equal(view.report.steps, undefined);
  assert.equal(JSON.stringify(view).includes("internal"), false);
});

test("publicView full: keeps personas but never their memory, and trims the feed to the last 60", () => {
  const view = publicView(record({ sim: simulation() }), { full: true });
  assert.equal(view.summary, "seed");
  assert.deepEqual(view.entities, [{ id: "e1" }]);
  assert.equal(view.personas.length, 3);
  assert.equal(view.personas[0].name, "P0");
  for (const p of view.personas) assert.equal("memory" in p, false);
  assert.equal(JSON.stringify(view).includes("secret recall"), false);
  assert.equal(view.feed.length, 60);
  assert.equal(view.feed[0].text, "post 40");
  assert.equal(view.feed[59].text, "post 99");
});

test("publicView full has no effect on a record without a simulation", () => {
  const view = publicView(record({ status: "queued", rounds: 5, agents: 6 }), { full: true });
  assert.equal(view.round, 0);
  assert.equal(view.rounds, 5);
  assert.equal(view.agents, 6);
  assert.deepEqual(view.stats, []);
  assert.equal("personas" in view, false);
  assert.equal("summary" in view, false);
});

test("publicView includes geo only when the record carries it", () => {
  const geo = { country: "RU", categories: ["tech"], route: "country:RU" };
  assert.deepEqual(publicView(record({ geo })).geo, geo);
  assert.equal("geo" in publicView(record()), false);
});

test("publicView shows the sim's round and agent counts over the record's fallbacks", () => {
  const view = publicView(record({ rounds: 9, agents: 9, sim: simulation({ round: 1 }) }));
  assert.equal(view.round, 1);
  assert.equal(view.rounds, 4);
  assert.equal(view.agents, 3);
});

test("modelSetup refuses with no model configured, and never answers with the mock by itself", async () => {
  const saved = { mock: process.env.CONJURE_MOCK, url: process.env.CONJURE_LLM_URL, key: process.env.ANTHROPIC_API_KEY };
  process.env.CONJURE_MOCK = ""; process.env.CONJURE_LLM_URL = ""; process.env.ANTHROPIC_API_KEY = "";
  try {
    assert.throws(() => modelSetup(), /No live model/);
  } finally {
    process.env.CONJURE_MOCK = saved.mock ?? ""; process.env.CONJURE_LLM_URL = saved.url ?? ""; process.env.ANTHROPIC_API_KEY = saved.key ?? "";
  }
});

test("modelSetup: an open-weights URL takes precedence over the Anthropic key", () => {
  const saved = { mock: process.env.CONJURE_MOCK, url: process.env.CONJURE_LLM_URL, key: process.env.ANTHROPIC_API_KEY, model: process.env.CONJURE_LLM_MODEL, pm: process.env.CONJURE_PREDICT_MODEL, m: process.env.CONJURE_MODEL };
  process.env.CONJURE_MOCK = ""; process.env.ANTHROPIC_API_KEY = "sk-test-not-real";
  process.env.CONJURE_LLM_URL = "http://127.0.0.1:9/v1/"; process.env.CONJURE_LLM_MODEL = "qwen-test";
  delete process.env.CONJURE_PREDICT_MODEL; delete process.env.CONJURE_MODEL;
  try {
    const setup = modelSetup();
    assert.equal(setup.mode, "live");
    assert.equal(setup.model, "qwen-test");
    assert.equal(setup.llm.maxTokens, 3000);
    assert.equal(typeof setup.complete, "function");
  } finally {
    process.env.CONJURE_MOCK = saved.mock ?? ""; process.env.CONJURE_LLM_URL = saved.url ?? ""; process.env.ANTHROPIC_API_KEY = saved.key ?? "";
    if (saved.model === undefined) delete process.env.CONJURE_LLM_MODEL; else process.env.CONJURE_LLM_MODEL = saved.model;
    if (saved.pm !== undefined) process.env.CONJURE_PREDICT_MODEL = saved.pm;
    if (saved.m !== undefined) process.env.CONJURE_MODEL = saved.m;
  }
});

test("modelSetup: with only an Anthropic key, the predict model is the override, then CONJURE_MODEL, then the default", () => {
  const saved = { mock: process.env.CONJURE_MOCK, url: process.env.CONJURE_LLM_URL, key: process.env.ANTHROPIC_API_KEY, pm: process.env.CONJURE_PREDICT_MODEL, m: process.env.CONJURE_MODEL };
  process.env.CONJURE_MOCK = ""; process.env.CONJURE_LLM_URL = ""; process.env.ANTHROPIC_API_KEY = "sk-test-not-real";
  delete process.env.CONJURE_PREDICT_MODEL; delete process.env.CONJURE_MODEL;
  try {
    assert.equal(modelSetup().model, "claude-opus-5-5");
    process.env.CONJURE_MODEL = "claude-fallback-test";
    assert.equal(modelSetup().model, "claude-fallback-test");
    process.env.CONJURE_PREDICT_MODEL = "claude-predict-test";
    const setup = modelSetup();
    assert.equal(setup.model, "claude-predict-test");
    assert.equal(setup.llm.apiKey, "sk-test-not-real");
    assert.equal(setup.llm.maxTokens, 3000);
  } finally {
    process.env.CONJURE_MOCK = saved.mock ?? ""; process.env.CONJURE_LLM_URL = saved.url ?? ""; process.env.ANTHROPIC_API_KEY = saved.key ?? "";
    if (saved.pm === undefined) delete process.env.CONJURE_PREDICT_MODEL; else process.env.CONJURE_PREDICT_MODEL = saved.pm;
    if (saved.m === undefined) delete process.env.CONJURE_MODEL; else process.env.CONJURE_MODEL = saved.m;
  }
});

test("modelSetup: the mock is used only when asked for, and reports mock mode", async () => {
  const saved = { mock: process.env.CONJURE_MOCK, url: process.env.CONJURE_LLM_URL, key: process.env.ANTHROPIC_API_KEY };
  process.env.CONJURE_MOCK = ""; process.env.CONJURE_LLM_URL = ""; process.env.ANTHROPIC_API_KEY = "";
  try {
    const setup = modelSetup({ mock: true, delayMs: 0 });
    assert.equal(setup.mode, "mock");
    assert.equal(setup.model, "mock");
    const reply = await setup.complete("You are a test", "hello");
    assert.equal(typeof reply, "string");
  } finally {
    process.env.CONJURE_MOCK = saved.mock ?? ""; process.env.CONJURE_LLM_URL = saved.url ?? ""; process.env.ANTHROPIC_API_KEY = saved.key ?? "";
  }
});
