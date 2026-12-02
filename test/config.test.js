// Model selection from the environment (src/config.js). Which provider a run gets decides
// whether it is live or scripted, so these checks pin the "no silent demo" rule directly.
import { test } from "node:test";
import assert from "node:assert/strict";

const ENV_KEYS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_PROFILE",
  "CONJURE_OPEN_WEIGHTS_URL",
  "CONJURE_OPEN_WEIGHTS_MODEL",
  "CONJURE_LLM_URL",
  "CONJURE_MOCK",
  "CONJURE_PROVIDER",
  "CONJURE_MODEL",
  "CONJURE_FALLBACKS",
  "CONJURE_TIMEOUT_MS",
  "CONJURE_MAX_RETRIES",
];

// Runs fn with only the given variables set (everything else in ENV_KEYS cleared), then restores.
async function withEnv(vars, fn) {
  const saved = {};
  for (const k of ENV_KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  for (const [k, v] of Object.entries(vars)) if (v !== undefined) process.env[k] = v;
  try {
    return await fn();
  } finally {
    for (const k of ENV_KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

test("hasCredentials accepts an API key, an auth token or a profile", async () => {
  const { hasCredentials } = await import("../src/config.js");
  await withEnv({}, () => assert.equal(hasCredentials(), false));
  await withEnv({ ANTHROPIC_API_KEY: "k" }, () => assert.equal(hasCredentials(), true));
  await withEnv({ ANTHROPIC_AUTH_TOKEN: "t" }, () => assert.equal(hasCredentials(), true));
  await withEnv({ ANTHROPIC_PROFILE: "p" }, () => assert.equal(hasCredentials(), true));
});

test("a live model is configured by credentials, the gateway, or a forced provider only", async () => {
  const { liveModelConfigured } = await import("../src/config.js");
  await withEnv({}, () => assert.equal(liveModelConfigured(), false));
  await withEnv({ CONJURE_MOCK: "1" }, () => assert.equal(liveModelConfigured(), false));
  await withEnv({ ANTHROPIC_API_KEY: "k" }, () => assert.equal(liveModelConfigured(), true));
  await withEnv({ CONJURE_LLM_URL: "https://gw.example/v1" }, () => assert.equal(liveModelConfigured(), true));
  await withEnv({ CONJURE_PROVIDER: "open-weights" }, () => assert.equal(liveModelConfigured(), true));
});

test("makeProvider refuses to run with no live model and no explicit mock", async () => {
  const { makeProvider, NoLiveModelError } = await import("../src/config.js");
  await withEnv({}, () => {
    assert.throws(() => makeProvider(), NoLiveModelError);
    assert.throws(() => makeProvider({ mock: false }), NoLiveModelError);
  });
  await withEnv({}, () => {
    try {
      makeProvider();
      assert.fail("expected NoLiveModelError");
    } catch (e) {
      assert.ok(e instanceof NoLiveModelError);
      assert.match(e.message, /CONJURE_LLM_URL/);
    }
  });
});

test("the scripted mock is used only when asked for explicitly", async () => {
  const { makeProvider } = await import("../src/config.js");
  const { MockProvider } = await import("../src/providers.js");
  await withEnv({}, () => assert.ok(makeProvider({ mock: true }) instanceof MockProvider));
  await withEnv({ CONJURE_MOCK: "1" }, () => assert.ok(makeProvider() instanceof MockProvider));
});

test("credentials pick Claude with the configured model, fallbacks and retry settings", async () => {
  const { makeProvider } = await import("../src/config.js");
  const { ClaudeProvider, DEFAULT_MODEL } = await import("../src/providers.js");
  await withEnv({ ANTHROPIC_API_KEY: "k" }, () => {
    const p = makeProvider();
    assert.ok(p instanceof ClaudeProvider);
    assert.equal(p.model, DEFAULT_MODEL);
    assert.equal(p.fallbacks, true);
    assert.equal(p.clientOptions.maxRetries, 3, "three retries by default");
    assert.equal(p.clientOptions.timeout, undefined, "SDK default timeout when unset");
  });
  await withEnv(
    { ANTHROPIC_API_KEY: "k", CONJURE_MODEL: "claude-x", CONJURE_FALLBACKS: "0", CONJURE_MAX_RETRIES: "1", CONJURE_TIMEOUT_MS: "5000" },
    () => {
      const p = makeProvider();
      assert.equal(p.model, "claude-x");
      assert.equal(p.fallbacks, false);
      assert.equal(p.clientOptions.maxRetries, 1);
      assert.equal(p.clientOptions.timeout, 5000);
    },
  );
  await withEnv({ ANTHROPIC_API_KEY: "k" }, () => assert.equal(makeProvider({ model: "claude-y" }).model, "claude-y"));
});

test("a bad retry or timeout setting is an error, not a silent default", async () => {
  const { makeProvider } = await import("../src/config.js");
  await withEnv({ ANTHROPIC_API_KEY: "k", CONJURE_MAX_RETRIES: "lots" }, () =>
    assert.throws(() => makeProvider(), /CONJURE_MAX_RETRIES must be an integer >= 0/),
  );
  await withEnv({ ANTHROPIC_API_KEY: "k", CONJURE_TIMEOUT_MS: "0" }, () =>
    assert.throws(() => makeProvider(), /CONJURE_TIMEOUT_MS must be an integer >= 1/),
  );
});

test("without credentials, a gateway URL selects open weights through the gateway", async () => {
  const { makeProvider } = await import("../src/config.js");
  const { OpenWeightsProvider } = await import("../src/providers.js");
  await withEnv({ CONJURE_LLM_URL: "https://gw.example/v1" }, () => {
    const p = makeProvider();
    assert.ok(p instanceof OpenWeightsProvider);
    assert.equal(p.viaGateway, true);
  });
});

test("CONJURE_PROVIDER=open-weights forces open weights even with credentials", async () => {
  const { makeProvider } = await import("../src/config.js");
  const { OpenWeightsProvider } = await import("../src/providers.js");
  await withEnv({ ANTHROPIC_API_KEY: "k", CONJURE_PROVIDER: "open-weights", CONJURE_OPEN_WEIGHTS_URL: "http://own.example/v1" }, () => {
    const p = makeProvider();
    assert.ok(p instanceof OpenWeightsProvider);
    assert.equal(p.baseUrl, "http://own.example/v1");
    assert.equal(p.viaGateway, false);
  });
});
