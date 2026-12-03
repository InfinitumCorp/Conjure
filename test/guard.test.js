// Guessing lockout: too many wrong credentials from one address lock it out for a while.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GuessGuard, clientIp, guardRequests } from "../src/guard.js";

function clock(start = 1_000_000) {
  const c = { t: start, now: () => c.t };
  return c;
}

test("ten wrong guesses lock the address for fifteen minutes", () => {
  const c = clock();
  const g = new GuessGuard({ now: c.now });
  for (let i = 0; i < 9; i++) assert.equal(g.fail("1.2.3.4"), false);
  assert.equal(g.retryAfter("1.2.3.4"), 0);
  assert.equal(g.fail("1.2.3.4"), true);
  assert.equal(g.retryAfter("1.2.3.4"), 900);
  assert.equal(g.retryAfter("5.6.7.8"), 0, "other addresses are unaffected");
  c.t += 900_000;
  assert.equal(g.retryAfter("1.2.3.4"), 0, "the lock expires");
});

test("failures spread beyond the window don't add up", () => {
  const c = clock();
  const g = new GuessGuard({ now: c.now });
  for (let i = 0; i < 9; i++) g.fail("ip");
  c.t += 16 * 60_000;
  assert.equal(g.fail("ip"), false);
  assert.equal(g.retryAfter("ip"), 0);
});

test("a right credential clears earlier mistakes", () => {
  const g = new GuessGuard({ now: clock().now });
  for (let i = 0; i < 9; i++) g.fail("ip");
  g.succeed("ip");
  assert.equal(g.fail("ip"), false);
});

test("memory stays bounded under a flood of addresses", () => {
  const g = new GuessGuard({ now: clock().now, maxEntries: 100 });
  for (let i = 0; i < 1000; i++) g.fail(`10.0.${i >> 8}.${i & 255}`);
  assert.ok(g.entries.size <= 100);
});

test("client address: proxy's X-Forwarded-For only when the socket is local", () => {
  const req = (remoteAddress, xff) => ({ socket: { remoteAddress }, headers: xff ? { "x-forwarded-for": xff } : {} });
  assert.equal(clientIp(req("127.0.0.1", "9.9.9.9")), "9.9.9.9");
  assert.equal(clientIp(req("::1", "1.1.1.1, 9.9.9.9")), "9.9.9.9", "the proxy's own entry is last");
  assert.equal(clientIp(req("203.0.113.5", "9.9.9.9")), "203.0.113.5", "a direct client can't spoof the header");
  assert.equal(clientIp(req("127.0.0.1")), "127.0.0.1");
});

// Direct tests for the request guard (src/guard.js). A throw inside a route must answer 500 and must
// not escape as an unhandled rejection, which would exit the server process.

/** A minimal response that records what was written. */
function fakeRes() {
  const res = {
    headersSent: false,
    writableEnded: false,
    status: null,
    headers: null,
    body: "",
    writeHeadCalls: 0,
    writeHead(status, headers) {
      res.writeHeadCalls++;
      res.status = status;
      res.headers = headers;
      res.headersSent = true;
      return res;
    },
    end(data = "") {
      res.body += data;
      res.writableEnded = true;
      return res;
    },
  };
  return res;
}

const fakeReq = (url = "/api/conjure?id=secret-run-id", method = "POST") => ({ url, method });

test("a handler that throws answers 500 JSON and reports the failure without the query string", async () => {
  const logged = [];
  const handler = guardRequests(async () => {
    throw new Error("disk on fire");
  }, (m) => logged.push(m));
  const res = fakeRes();
  handler(fakeReq(), res);
  await new Promise((r) => setImmediate(r));
  assert.equal(res.status, 500);
  assert.equal(res.headers["content-type"], "application/json");
  assert.deepEqual(JSON.parse(res.body), { error: "internal error" });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /POST \/api\/conjure: .*disk on fire/);
  assert.ok(!logged[0].includes("secret-run-id"), "the query string must not be logged");
});

test("a synchronous throw is guarded the same way as a rejection", async () => {
  const handler = guardRequests(() => {
    throw new TypeError("boom");
  }, () => {});
  const res = fakeRes();
  handler(fakeReq("/x"), res);
  await new Promise((r) => setImmediate(r));
  assert.equal(res.status, 500);
});

test("a handler that answers normally is left alone and nothing is logged", async () => {
  const logged = [];
  const handler = guardRequests(async (req, res) => {
    res.writeHead(200, { "content-type": "text/plain" }).end("fine");
  }, (m) => logged.push(m));
  const res = fakeRes();
  handler(fakeReq("/healthz", "GET"), res);
  await new Promise((r) => setImmediate(r));
  assert.equal(res.status, 200);
  assert.equal(res.body, "fine");
  assert.equal(res.writeHeadCalls, 1);
  assert.deepEqual(logged, []);
});

test("a throw after the headers are sent ends the response instead of writing a second head", async () => {
  const handler = guardRequests(async (req, res) => {
    res.writeHead(200);
    throw new Error("mid-stream");
  }, () => {});
  const res = fakeRes();
  handler(fakeReq("/x", "GET"), res);
  await new Promise((r) => setImmediate(r));
  assert.equal(res.writeHeadCalls, 1);
  assert.equal(res.writableEnded, true);
});

test("a response that cannot be written to does not raise a second unhandled error", async () => {
  const handler = guardRequests(async () => {
    throw new Error("first");
  }, () => {});
  const res = fakeRes();
  res.writeHead = () => {
    throw new Error("socket closed");
  };
  handler(fakeReq("/x"), res);
  await new Promise((r) => setImmediate(r));
  assert.equal(res.writableEnded, false);
});
