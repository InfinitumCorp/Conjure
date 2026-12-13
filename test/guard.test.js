// Guessing lockout: too many wrong credentials from one address lock it out for a while.
import { test } from "node:test";
import assert from "node:assert/strict";
import { GuessGuard, clientIp, guessKey } from "../src/guard.js";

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

test("a valid account can't be alternated with wrong guesses to avoid the lock", () => {
  const c = clock();
  const g = new GuessGuard({ now: c.now });
  let wrong = 0;
  while (!g.retryAfter("ip") && wrong < 100) {
    g.fail("ip");
    if (++wrong % 9 === 0) g.succeed("ip");
    c.t += 1000;
  }
  assert.equal(wrong, 19);
});

test("mistakes are forgiven again once the window has passed", () => {
  const c = clock();
  const g = new GuessGuard({ now: c.now });
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < 9; i++) assert.equal(g.fail("ip"), false);
    g.succeed("ip");
    c.t += 16 * 60_000;
  }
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

test("a new IPv6 address in the same /64 doesn't reset the count", () => {
  const g = new GuessGuard({ now: clock().now });
  for (let i = 1; i <= 10; i++) g.fail(`2001:db8:1:2::${i.toString(16)}`);
  assert.equal(g.retryAfter("2001:db8:1:2:aaaa:bbbb:cccc:dddd"), 900);
  assert.equal(g.retryAfter("2001:db8:1:3::1"), 0, "the next /64 is someone else");
  assert.equal(g.entries.size, 1);
});

test("the same IPv6 network counts as one however it is written", () => {
  const key = guessKey("2001:db8:0:0::1");
  assert.equal(guessKey("2001:0DB8:0000:0000:0000:0000:0000:0002"), key);
  assert.equal(guessKey("2001:db8::3"), key);
  assert.equal(guessKey("fe80::1%eth0"), guessKey("fe80::2"));
});

test("IPv4 clients of a dual-stack socket are counted one by one", () => {
  assert.equal(guessKey("::ffff:203.0.113.5"), "203.0.113.5");
  assert.equal(guessKey("::ffff:cb00:7105"), "203.0.113.5");
  assert.notEqual(guessKey("::ffff:203.0.113.6"), guessKey("::ffff:203.0.113.5"));
  assert.equal(guessKey("203.0.113.5"), "203.0.113.5");
  assert.equal(guessKey("unknown"), "unknown");
});
