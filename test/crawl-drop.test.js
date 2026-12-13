// A reply the crawler won't read is hung up on, not downloaded to the end.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { getOnce } from "../src/search/crawl.js";

/** Runs one getOnce against a server that sends `head` and then never finishes the body. */
async function endless(status, headers, check) {
  let closed;
  const hungUp = new Promise((r) => (closed = r));
  const server = http.createServer((req, res) => {
    res.on("close", () => closed(true));
    res.writeHead(status, headers);
    res.write("x".repeat(1024));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const stop = new AbortController();
  let timer;
  try {
    await check(getOnce(new URL(`http://127.0.0.1:${server.address().port}/`), stop.signal));
    const still = new Promise((r) => (timer = setTimeout(r, 1000, false)));
    assert.equal(await Promise.race([hungUp, still]), true, "the connection was left open");
  } finally {
    clearTimeout(timer);
    stop.abort();
    server.closeAllConnections();
    server.close();
  }
}

test("an error page is not downloaded", () =>
  endless(404, { "content-type": "text/html" }, (p) => assert.rejects(p, /HTTP 404/)));

test("a file that is not a web page is not downloaded", () =>
  endless(200, { "content-type": "video/mp4" }, (p) => assert.rejects(p, /not a web page \(video\/mp4\)/)));

test("a redirect's body is not downloaded", () =>
  endless(302, { location: "/next" }, async (p) => assert.match((await p).redirect, /\/next$/)));

test("a bad Location header ends the connection", () =>
  endless(302, { location: "http://[" }, (p) => assert.rejects(p, /bad redirect/)));

test("a body that fails to decompress ends the connection", () =>
  endless(200, { "content-type": "text/html", "content-encoding": "gzip" }, (p) => assert.rejects(p, /header/)));
