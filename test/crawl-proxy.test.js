// The crawler's public-address check runs on the DNS answer its own socket uses. An environment
// proxy (NODE_USE_ENV_PROXY) would resolve the name itself and skip that check, so it isn't used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import { promisify } from "node:util";

const crawl = new URL("../src/search/crawl.js", import.meta.url).href;

for (const scheme of ["http", "https"]) {
  test(`an environment proxy can't carry a ${scheme} fetch past the address check`, async (t) => {
    const seen = [];
    const proxy = http.createServer((req, res) => {
      seen.push(req.url);
      res.writeHead(200, { "content-type": "text/plain" }).end("internal secret");
    });
    proxy.on("connect", (req, socket) => {
      seen.push(req.url);
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    });
    await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
    t.after(() => proxy.close());
    const at = `http://127.0.0.1:${proxy.address().port}`;

    // getOnce skips allowedUrl, so "localhost" stands in for any name that resolves to a private address.
    const script = `import { getOnce } from ${JSON.stringify(crawl)};
      try { console.log((await getOnce(new URL("${scheme}://localhost/"), AbortSignal.timeout(5000))).body); }
      catch (e) { console.log(e.code || e.message); }`;
    const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], {
      env: { ...process.env, NODE_USE_ENV_PROXY: "1", HTTP_PROXY: at, http_proxy: at, HTTPS_PROXY: at, https_proxy: at, NO_PROXY: "", no_proxy: "" },
      timeout: 15000,
    });

    assert.equal(stdout.trim(), "EBLOCKED");
    assert.deepEqual(seen, []);
  });
}
