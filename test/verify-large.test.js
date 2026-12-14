// The checks run on model-written files on the server's only event loop, so a large file full of
// unclosed tags, comments or strings must not stall it (each of these once took minutes).
import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyWorkspace } from "../src/verify.js";

const SIZE = 256 * 1024;
const fill = (unit) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE);
const check = (file, source) => verifyWorkspace({ root: "", list: async () => [file], read: async () => source });

const HOSTILE = [
  ["a.html", "<!--"], ["a.html", "<a "], ["a.html", "<a href=''"], ["a.html", "<meta "], ["a.html", "<title "],
  ["a.html", "<script "], ["a.css", "url("], ["a.css", '"\\'],
];

test("large files of unclosed openers are checked quickly", async () => {
  for (const [file, unit] of HOSTILE) {
    const started = Date.now();
    await check(file, fill(unit));
    assert.ok(Date.now() - started < 5000, `${file} of ${JSON.stringify(unit)} took ${Date.now() - started} ms`);
  }
});

test("the page and style checks still read ordinary markup", async () => {
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title data-x="1">a > b</title></head><body><!-- <a href="gone.html"> --><a class="x" href="next.html">n</a></body></html>`;
  const { results } = await check("index.html", page);
  assert.equal(results.find((r) => r.check === "html").detail, "");
  assert.match(results.find((r) => r.check === "links").detail, /next\.html$/);
  assert.doesNotMatch(results.find((r) => r.check === "links").detail, /gone/);

  const css = await check("a.css", `/* { */ a::after { content: "}"; background: url( "my file.png" ) } b { background: url(b.png) }`);
  assert.equal(css.results.find((r) => r.check === "css").ok, true);
  assert.equal(css.results.find((r) => r.check === "links").detail, "url() points to missing files: my file.png, b.png");
});
