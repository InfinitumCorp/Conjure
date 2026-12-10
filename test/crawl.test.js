// Pages come from anywhere on the web, so the crawler treats them as hostile.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import zlib from "node:zlib";
import { getOnce, extractText } from "../src/search/crawl.js";

describe("a hostile server", () => {
  let server, base;
  before(async () => {
    server = http.createServer((req, res) => {
      if (req.url === "/bad-redirect") return res.writeHead(302, { location: "http://[" }).end();
      if (req.url === "/bomb") {
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
        return res.end(zlib.gzipSync(Buffer.alloc(20 * 1024 * 1024, "a")));
      }
      if (req.url === "/cut-off") {
        res.writeHead(200, { "content-type": "text/html", "content-encoding": "gzip" });
        res.write(zlib.gzipSync("<p>hello</p>").subarray(0, 12));
        return setTimeout(() => res.socket.destroy(), 20);
      }
      res.writeHead(404).end();
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(() => server.close());

  const get = (p) => getOnce(new URL(p, base), AbortSignal.timeout(5000));

  test("an unparseable redirect is an error, not a crash", async () => {
    await assert.rejects(get("/bad-redirect"), /bad redirect/);
  });

  test("a page that unpacks far past the limit is cut off", async () => {
    const r = await get("/bomb");
    assert.equal(r.truncated, true);
    assert.ok(r.body.length <= 2 * 1024 * 1024);
  });

  test("a compressed page that drops midway fails at once", async () => {
    const started = Date.now();
    await assert.rejects(get("/cut-off"));
    assert.ok(Date.now() - started < 4000, "didn't wait for the timeout");
  });
});

describe("text extraction", () => {
  // Each of these took seconds at 128 KB (minutes at the 2 MB limit) with backtracking regexes.
  for (const unit of ["<script ", "<!--", "<a ", "<title>", "<main>", "<nav>"]) {
    test(`stays fast on a page of unclosed ${unit.trim()}`, () => {
      const html = unit.repeat(Math.floor((1024 * 1024) / unit.length));
      const started = Date.now();
      extractText(html);
      assert.ok(Date.now() - started < 3000);
    });
  }

  test("keeps the article and drops scripts, menus and comments", () => {
    const body = "The quick brown fox jumps over the lazy dog. ".repeat(12);
    const { title, text } = extractText(`<html><head><title>Fox &amp; Dog</title><script>var a = "</p>"</script></head>
      <body><nav><a href="/">Home</a></nav><!-- ad slot --><article class="x"><p>${body}</p><ul><li>one</li></ul></article><footer>(c)</footer></body></html>`);
    assert.equal(title, "Fox & Dog");
    assert.match(text, /^The quick brown fox/);
    assert.match(text, /• one/);
    assert.doesNotMatch(text, /Home|ad slot|var a|\(c\)/);
  });
});
