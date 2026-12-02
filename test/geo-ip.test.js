// Direct tests for the address and host helpers in src/geo.js. The geo routing tests reach
// these through annotate and the server; this file pins their edge cases.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { ipv4ToInt, parseIpv6, normalizeIp, chooseClientIp, domainsIn } from "../src/geo.js";

describe("ipv4ToInt", () => {
  test("converts dotted quads to unsigned 32-bit integers", () => {
    assert.equal(ipv4ToInt("0.0.0.0"), 0);
    assert.equal(ipv4ToInt("0.0.0.1"), 1);
    assert.equal(ipv4ToInt("255.255.255.255"), 4294967295);
    assert.equal(ipv4ToInt("192.0.2.1"), 0xc0000201);
  });

  test("refuses anything that is not exactly four decimal octets up to 255", () => {
    assert.equal(ipv4ToInt("1.2.3"), null);
    assert.equal(ipv4ToInt("1.2.3.4.5"), null);
    assert.equal(ipv4ToInt("1.2.3.256"), null);
    assert.equal(ipv4ToInt("1234.1.1.1"), null);
    assert.equal(ipv4ToInt("1..3.4"), null);
    assert.equal(ipv4ToInt("1.2.3.-4"), null);
    assert.equal(ipv4ToInt("1.2.3.4a"), null);
    assert.equal(ipv4ToInt(""), null);
  });

  test("refuses leading zeros, which some resolvers read as octal", () => {
    assert.equal(ipv4ToInt("010.0.0.1"), null);
    assert.equal(ipv4ToInt("10.00.0.1"), null);
    assert.equal(ipv4ToInt("1.2.3.01"), null);
    assert.equal(ipv4ToInt("0.0.0.0"), 0);
    assert.equal(ipv4ToInt("10.0.0.1"), 0x0a000001);
  });
});

describe("parseIpv6", () => {
  test("expands the full, compressed and loopback forms to the same value", () => {
    assert.equal(parseIpv6("::1"), 1n);
    assert.equal(parseIpv6("::"), 0n);
    assert.equal(parseIpv6("2001:db8:0:0:0:0:0:1"), parseIpv6("2001:DB8::1"));
    assert.equal(parseIpv6("2001:db8::1"), (0x2001n << 112n) | (0x0db8n << 96n) | 1n);
  });

  test("reads an embedded IPv4 tail into the last two groups", () => {
    assert.equal(parseIpv6("::ffff:192.0.2.1"), (0xffffn << 32n) | 0xc0000201n);
  });

  test("ignores a zone identifier", () => {
    assert.equal(parseIpv6("fe80::1%eth0"), parseIpv6("fe80::1"));
  });

  test("refuses a second ::, too many or too few groups, and bad hex", () => {
    assert.equal(parseIpv6("1::2::3"), null);
    assert.equal(parseIpv6("1:2:3:4:5:6:7:8:9"), null);
    assert.equal(parseIpv6("1:2:3:4:5:6:7"), null);
    assert.equal(parseIpv6("2001:xyz::1"), null);
    assert.equal(parseIpv6("2001:12345::1"), null);
    assert.equal(parseIpv6(":::"), null);
    assert.equal(parseIpv6("::ffff:1.2.3.999"), null);
  });
});

describe("normalizeIp and chooseClientIp", () => {
  test("accepts bare and bracketed literals, trimming and lower-casing", () => {
    assert.equal(normalizeIp("  198.51.100.7 "), "198.51.100.7");
    assert.equal(normalizeIp("[2001:DB8::1]:443"), "2001:db8::1");
    assert.equal(normalizeIp("[fe80::1%25eth0]"), "fe80::1");
  });

  test("returns the dotted form for IPv4-mapped IPv6", () => {
    assert.equal(normalizeIp("::ffff:198.51.100.5"), "198.51.100.5");
  });

  test("refuses host:port, empty, oversized, out-of-range and non-string input", () => {
    assert.equal(normalizeIp("1.2.3.4:80"), null);
    assert.equal(normalizeIp("010.0.0.1"), null);
    assert.equal(normalizeIp("::ffff:010.0.0.1"), null);
    assert.equal(normalizeIp("   "), null);
    assert.equal(normalizeIp("1".repeat(65)), null);
    assert.equal(normalizeIp("999.1.1.1"), null);
    assert.equal(normalizeIp(42), null);
    assert.equal(normalizeIp(undefined), null);
  });

  test("prefers a valid explicit address, falls back to the socket, then null", () => {
    assert.equal(chooseClientIp("198.51.100.7", "10.0.0.1"), "198.51.100.7");
    assert.equal(chooseClientIp("junk", "10.0.0.1"), "10.0.0.1");
    assert.equal(chooseClientIp(undefined, "2001:db8::2"), "2001:db8::2");
    assert.equal(chooseClientIp(undefined, "nonsense"), null);
  });
});

describe("domainsIn", () => {
  test("finds hosts in prose, lower-cased, deduplicated, without the trailing dot", () => {
    assert.deepEqual(domainsIn("Visit Example.COM and example.com. also sub.foo.co.uk, ok"), ["example.com", "sub.foo.co.uk"]);
  });

  test("returns nothing for text without hosts, and for non-strings", () => {
    assert.deepEqual(domainsIn("no hosts here"), []);
    assert.deepEqual(domainsIn(""), []);
    assert.deepEqual(domainsIn(7), []);
  });

  test("stops at 32 hosts", () => {
    const text = Array.from({ length: 40 }, (_, i) => `h${i}.test`).join(" ");
    const hosts = domainsIn(text);
    assert.equal(hosts.length, 32);
    assert.equal(hosts[0], "h0.test");
    assert.equal(hosts[31], "h31.test");
  });
});
