import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Workspace } from "../src/workspace.js";
import { verifyWorkspace } from "../src/verify.js";
import { research } from "../src/search/research.js";

const page = (body) => `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width"><title>T</title></head><body>${body}</body></html>`;

async function check(body) {
  const ws = await new Workspace(fs.mkdtempSync(path.join(os.tmpdir(), "conjure-markup-"))).init();
  await ws.write("index.html", page(body));
  return verifyWorkspace(ws);
}

test("links built in a script or commented out are not missing files", async () => {
  const r = await check(`<script>const url = "x"; document.body.innerHTML = '<a href="' + url + '">go</a><img src="pic.png">';</script>
<!-- <img src="old.png"> <script>const = ;</script> -->`);
  assert.deepEqual(r.results.filter((x) => !x.ok), []);
});

test("real missing files are still caught, including a script's own src", async () => {
  for (const body of [`<script src="gone.js"></script>`, `<!-- note --><img src="gone.png">`, `<script>1</script><a href="gone.html">x</a>`]) {
    const r = await check(body);
    assert.equal(r.ok, false, body);
  }
});

test("a search cancelled while reading pages doesn't go on to write an answer", async () => {
  const c = new AbortController();
  let calls = 0;
  await assert.rejects(
    research("why is the sky blue", {
      complete: async () => { calls++; return '["sky"]'; },
      search: async () => [{ url: "https://a.example/x", title: "A", snippet: "s", domain: "a.example" }],
      fetchPage: async () => { c.abort(); throw c.signal.reason; },
      signal: c.signal,
    }),
    { name: "AbortError" },
  );
  assert.equal(calls, 1);
});
