// Pages are read in the encoding they declare, not assumed to be UTF-8.
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { decodeBody, getOnce, extractText } from "../src/search/crawl.js";

// "Ключевая ставка" in windows-1251 and KOI8-R.
const CP1251 = Buffer.from("caebfef7e5e2e0ff20f1f2e0e2eae0", "hex");
const KOI8 = Buffer.from("ebccc0dec5d7c1d120d3d4c1d7cbc1", "hex");
const TEXT = "Ключевая ставка";
const wrap = (head, body) => Buffer.concat([Buffer.from(`<html><head>${head}</head><body><p>`), body, Buffer.from("</p></body></html>")]);

test("the Content-Type charset is used", () => {
  assert.equal(decodeBody(CP1251, "text/html; charset=windows-1251"), TEXT);
  assert.equal(decodeBody(KOI8, 'text/plain; charset="KOI8-R"'), TEXT);
});

test("a charset declared only in the page is used", () => {
  for (const head of ['<meta charset="windows-1251">', "<meta charset=cp1251>", '<meta http-equiv="Content-Type" content="text/html; charset=windows-1251">']) {
    assert.match(decodeBody(wrap(head, CP1251), "text/html"), /Ключевая ставка/);
  }
});

test("UTF-8 is the default, and an unknown charset falls back to it", () => {
  const utf8 = Buffer.from(TEXT);
  assert.equal(decodeBody(utf8, "text/html"), TEXT);
  assert.equal(decodeBody(utf8, "text/html; charset=nonsense-9"), TEXT);
  assert.equal(decodeBody(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), utf8]), "text/html; charset=windows-1251"), TEXT);
});

test("a fetched windows-1251 page arrives as readable text", async (t) => {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=windows-1251" });
    res.end(wrap("", CP1251));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const page = await getOnce(new URL(`http://127.0.0.1:${server.address().port}/`), AbortSignal.timeout(5000));
  assert.equal(extractText(page.body).text, TEXT);
});
