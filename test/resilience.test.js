// Retry, failover, circuit breaking and credential redaction for model-server calls
// (src/resilience.js). Redaction is the guard that keeps secrets out of prompts sent to
// open-weight servers, so it is tested directly, not only through providers.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseRetryAfter,
  retryDelayMs,
  CircuitBreaker,
  EndpointPool,
  redactSecrets,
  redactMessages,
  parseUrls,
} from "../src/resilience.js";

const noSleep = async () => {};

test("parseRetryAfter reads delta-seconds and HTTP dates, and ignores junk", () => {
  assert.equal(parseRetryAfter("2"), 2000);
  assert.equal(parseRetryAfter("0"), 0);
  assert.equal(parseRetryAfter(null), null);
  assert.equal(parseRetryAfter(""), null);
  assert.equal(parseRetryAfter("soon, maybe"), null);
  const now = Date.UTC(2026, 11, 3, 12, 0, 0);
  assert.equal(parseRetryAfter("Thu, 03 Dec 2026 12:00:30 GMT", now), 30000);
  assert.equal(parseRetryAfter("Thu, 03 Dec 2026 11:00:00 GMT", now), 0);
});

test("retryDelayMs backs off exponentially with jitter, honours Retry-After, and caps", () => {
  const low = () => 0;
  const high = () => 0.999999;
  assert.equal(retryDelayMs(0, { baseMs: 400, random: low }), 200); // ceiling 400, half of it
  assert.equal(retryDelayMs(1, { baseMs: 400, random: low }), 400); // ceiling 800
  assert.ok(retryDelayMs(0, { baseMs: 400, random: high }) <= 400);
  assert.equal(retryDelayMs(10, { baseMs: 400, maxMs: 8000, random: low }), 4000); // ceiling capped at 8000
  assert.equal(retryDelayMs(0, { retryAfterMs: 1000, random: low }), 1000);
  assert.equal(retryDelayMs(0, { retryAfterMs: 99999, maxMs: 8000, random: low }), 8000);
});

test("CircuitBreaker opens after repeated failures, admits one probe after cooldown, and closes on success", () => {
  let t = 0;
  const b = new CircuitBreaker({ failures: 3, cooldownMs: 1000, now: () => t });
  assert.equal(b.state, "closed");
  b.failure(); b.failure();
  assert.equal(b.state, "closed");
  b.failure();
  assert.equal(b.state, "open");
  assert.equal(b.allow(), false);
  t = 999;
  assert.equal(b.allow(), false);
  t = 1000;
  assert.equal(b.state, "half-open");
  assert.equal(b.allow(), true, "one probe goes through");
  assert.equal(b.allow(), false, "no second request while the probe is out");
  b.failure(); // probe failed: back to open with a fresh cooldown
  assert.equal(b.state, "open");
  t = 2000;
  assert.equal(b.allow(), true);
  b.success();
  assert.equal(b.state, "closed");
  assert.equal(b.allow(), true);
});

test("redactSecrets replaces each credential kind and leaves ordinary text alone", () => {
  const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAK\n-----END RSA PRIVATE KEY-----";
  const input = [
    "key:", pem,
    "aws AKIAIOSFODNN7EXAMPLE",
    "auth: Bearer abcdefghijklmnopqrstuvwxyz0123",
    "jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcDEF123_-xyz",
  ].join("\n");
  const { text, count } = redactSecrets(input);
  assert.equal(count, 4);
  assert.match(text, /\[REDACTED:private-key\]/);
  assert.match(text, /\[REDACTED:aws-access-key\]/);
  assert.match(text, /Bearer \[REDACTED:bearer-token\]/);
  assert.match(text, /\[REDACTED:jwt\]/);
  assert.doesNotMatch(text, /AKIAIOSFODNN7EXAMPLE|MIIBOgIBAAJBAK|abcdefghijklmnopqrstuvwxyz0123/);

  const plain = "Build a pomodoro timer with a 25 minute default.";
  assert.deepEqual(redactSecrets(plain), { text: plain, count: 0 });
  assert.deepEqual(redactSecrets(undefined), { text: "", count: 0 });
});

test("redactMessages redacts string and text-part content without mutating the input", () => {
  const key = "sk-ant-api03-" + "x".repeat(30);
  const messages = [
    { role: "system", content: "be brief" },
    { role: "user", content: `use ${key}` },
    { role: "user", content: [{ type: "text", text: `again ${key}` }, { type: "image_url", image_url: { url: "https://example.com/a.png" } }] },
  ];
  const before = JSON.stringify(messages);
  const { messages: out, count } = redactMessages(messages);
  assert.equal(count, 2);
  assert.equal(out[0], messages[0]);
  assert.equal(out[1].content, "use [REDACTED:anthropic-key]");
  assert.equal(out[2].content[0].text, "again [REDACTED:anthropic-key]");
  assert.deepEqual(out[2].content[1], messages[2].content[1]);
  assert.equal(JSON.stringify(messages), before, "input untouched");
});

test("EndpointPool fails over to the next server after retryable errors", async () => {
  const calls = [];
  const pool = new EndpointPool(["https://a.example", "https://b.example/"], { retries: 1, sleep: noSleep, random: () => 0 });
  const fetchImpl = async (url) => {
    calls.push(url);
    return url.startsWith("https://a.example")
      ? new Response("busy", { status: 503 })
      : new Response("ok", { status: 200 });
  };
  const res = await pool.fetch("/v1/chat", { method: "POST" }, { fetchImpl });
  assert.equal(res.status, 200);
  assert.deepEqual(calls, [
    "https://a.example/v1/chat",
    "https://a.example/v1/chat",
    "https://b.example/v1/chat",
  ]);
});

test("EndpointPool returns the last error response when every server answers with an error status", async () => {
  const pool = new EndpointPool(["https://a.example"], { retries: 0, sleep: noSleep });
  const res = await pool.fetch("/x", {}, { fetchImpl: async () => new Response("nope", { status: 429 }) });
  assert.equal(res.status, 429);
});

test("EndpointPool does not retry non-retryable statuses", async () => {
  let n = 0;
  const pool = new EndpointPool(["https://a.example"], { retries: 3, sleep: noSleep });
  const res = await pool.fetch("/x", {}, { fetchImpl: async () => { n++; return new Response("bad", { status: 400 }); } });
  assert.equal(res.status, 400);
  assert.equal(n, 1);
});

test("EndpointPool honours Retry-After before retrying", async () => {
  const waits = [];
  let n = 0;
  const pool = new EndpointPool(["https://a.example"], { retries: 1, sleep: async (ms) => waits.push(ms) });
  const fetchImpl = async () => (++n === 1
    ? new Response(null, { status: 503, headers: { "retry-after": "3" } })
    : new Response("ok", { status: 200 }));
  const res = await pool.fetch("/x", {}, { fetchImpl });
  assert.equal(res.status, 200);
  assert.deepEqual(waits, [3000]);
});

test("EndpointPool throws when no server answers, and reports cooling-down servers once their breakers are open", async () => {
  const pool = new EndpointPool(["https://a.example"], { retries: 0, sleep: noSleep, breaker: { failures: 1, cooldownMs: 60000 } });
  const down = async () => { throw new Error("ECONNREFUSED"); };
  await assert.rejects(pool.fetch("/x", {}, { fetchImpl: down }), /ECONNREFUSED/);
  assert.deepEqual(pool.health(), [{ url: "https://a.example", state: "open" }]);
  await assert.rejects(pool.fetch("/x", {}, { fetchImpl: down }), /cooling down/);
});

test("parseUrls splits, trims and strips trailing slashes, with a fallback when empty", () => {
  assert.deepEqual(parseUrls(" https://a.example/ , ,https://b.example//"), ["https://a.example", "https://b.example"]);
  assert.deepEqual(parseUrls("", ["https://fallback.example"]), ["https://fallback.example"]);
});
