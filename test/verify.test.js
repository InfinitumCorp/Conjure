// Direct tests for the deterministic verifier (src/verify.js). Every deliverable passes these
// checks before it is delivered, and their failure text is fed back to the model for repair,
// so the wording and the edge cases (outside-root refs, directory refs, encoded names, script
// types, temp cleanup) are pinned here rather than only through the end-to-end runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Workspace } from "../src/workspace.js";
import { verifyWorkspace, formatFailures } from "../src/verify.js";

async function tempWorkspace() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-verify-"));
  const ws = await new Workspace(path.join(dir, "deliverable")).init();
  return { ws, cleanup: () => fs.rm(dir, { recursive: true, force: true }) };
}

const GOOD_PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>T</title></head><body></body></html>`;

function failuresOf(report) {
  return Object.fromEntries(report.results.filter((x) => !x.ok).map((x) => [`${x.file}:${x.check}`, x.detail]));
}

test("an empty workspace fails and says no files were written", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    const r = await verifyWorkspace(ws);
    assert.equal(r.ok, false);
    assert.equal(failuresOf(r)["*:exists"], "no files were written");
  } finally {
    await cleanup();
  }
});

test("a clean deliverable passes and the verifier leaves no temp files behind", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("index.html", `${GOOD_PAGE.replace("<body></body>", "<body><script>const a = 1;</script></body>")}`);
    await ws.write("data.json", '{"ok": true}');
    const before = (await ws.list()).sort();
    const r = await verifyWorkspace(ws, ["index.html", "data.json"]);
    assert.equal(r.ok, true, JSON.stringify(r.results.filter((x) => !x.ok)));
    assert.deepEqual((await ws.list()).sort(), before, "verifier must not leave its scratch files in the deliverable");
  } finally {
    await cleanup();
  }
});

test("HTML checks name each missing piece", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("index.html", "<body>hi</body>\n<p>after</p>");
    const detail = failuresOf(await verifyWorkspace(ws))["index.html:html"];
    assert.match(detail, /missing <html> element/);
    assert.match(detail, /does not end with <\/html>/);
    assert.match(detail, /missing or empty <title>/);
    assert.match(detail, /missing viewport meta tag/);
  } finally {
    await cleanup();
  }
});

test("HTML script tags must balance", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("index.html", GOOD_PAGE.replace("<body></body>", "<body><script>const a = 1;</body>"));
    const detail = failuresOf(await verifyWorkspace(ws))["index.html:html"];
    assert.match(detail, /unbalanced <script> tags \(1 open, 0 close\)/);
  } finally {
    await cleanup();
  }
});

test("link checks: query and hash are stripped, encoded names decoded, placeholders and data URLs ignored", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("my file.png", "png");
    await ws.write("app.css", "a { color: red; }");
    await ws.write("index.html", GOOD_PAGE.replace("<body></body>", `<body>
<link rel="stylesheet" href="app.css?v=3#x">
<img src="my%20file.png">
<img src="{{logo}}"><img src="\${logo}">
<img src="/app.css">
<a href="mailto:me@example.com">mail</a><img src="data:image/png;base64,AAAA">
</body>`));
    const r = await verifyWorkspace(ws);
    assert.equal(failuresOf(r)["index.html:links"], undefined, JSON.stringify(r.results.filter((x) => x.check === "links")));
  } finally {
    await cleanup();
  }
});

test("link checks: refs that climb out of the deliverable are flagged as outside it", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("index.html", GOOD_PAGE.replace("<body></body>", `<body><img src="../secret.png"></body>`));
    const detail = failuresOf(await verifyWorkspace(ws))["index.html:links"];
    assert.match(detail, /\.\.\/secret\.png \(outside the deliverable\)/);
  } finally {
    await cleanup();
  }
});

test("link checks: a file whose name merely starts with two dots is not treated as outside the deliverable", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("..hidden.png", "png");
    await ws.write("index.html", GOOD_PAGE.replace("<body></body>", `<body><img src="..hidden.png"></body>`));
    const r = await verifyWorkspace(ws);
    assert.equal(failuresOf(r)["index.html:links"], undefined, failuresOf(r)["index.html:links"]);
  } finally {
    await cleanup();
  }
});

test("link checks: a directory reference needs its index.html", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("docs/index.html", GOOD_PAGE);
    await ws.write("index.html", GOOD_PAGE.replace("<body></body>", `<body><a href="docs/">ok</a><a href="empty/">bad</a></body>`));
    const detail = failuresOf(await verifyWorkspace(ws))["index.html:links"];
    assert.match(detail, /empty\//);
    assert.doesNotMatch(detail, /docs\//);
  } finally {
    await cleanup();
  }
});

test("inline scripts: only classic and module scripts are syntax-checked; JSON data blocks are skipped", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("index.html", GOOD_PAGE.replace("<body></body>", `<body>
<script type="application/json">{ not json at all</script>
<script type="module">export const ok = 1;</script>
<script type="text/javascript">let broken = ;</script>
</body>`));
    const r = await verifyWorkspace(ws);
    const syntax = r.results.filter((x) => x.check === "js-syntax");
    assert.equal(syntax.length, 2, "the application/json block must not be checked as code");
    assert.equal(syntax.find((x) => x.file === "index.html#script1").ok, true, "module script with export is valid");
    assert.equal(syntax.find((x) => x.file === "index.html#script2").ok, false, "broken classic script is caught");
  } finally {
    await cleanup();
  }
});

test("CSS: braces inside strings and comments do not count; a stray brace is reported", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("ok.css", `/* { unbalanced in a comment */ .a::after { content: "}{"; }`);
    await ws.write("stray.css", "a { color: red; } }");
    const f = failuresOf(await verifyWorkspace(ws));
    assert.equal(f["ok.css:css"], undefined);
    assert.equal(f["stray.css:css"], "unexpected }");
  } finally {
    await cleanup();
  }
});

test("JSON: invalid JSON is reported with the parser message", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("bad.json", "{nope}");
    const detail = failuresOf(await verifyWorkspace(ws))["bad.json:json"];
    assert.ok(detail && detail.length > 0);
  } finally {
    await cleanup();
  }
});

test("package.json: a bin map with a missing target names only the missing file", async () => {
  const { ws, cleanup } = await tempWorkspace();
  try {
    await ws.write("package.json", JSON.stringify({ name: "x", bin: { a: "bin/a.js", b: "bin/gone.js", c: 5 } }));
    await ws.write("bin/a.js", "console.log(1)");
    const r = await verifyWorkspace(ws);
    const entry = r.results.find((x) => x.check === "entry");
    assert.equal(entry.ok, false);
    assert.match(entry.detail, /bin\/gone\.js/);
    assert.doesNotMatch(entry.detail, /a\.js/);
  } finally {
    await cleanup();
  }
});

test("formatFailures lists only failed checks, with a fallback when there is no detail", () => {
  const text = formatFailures({
    ok: false,
    results: [
      { file: "a.js", check: "js-syntax", ok: true, detail: "" },
      { file: "b.css", check: "css", ok: false, detail: "1 unclosed {" },
      { file: "c.json", check: "json", ok: false, detail: "" },
    ],
  });
  assert.equal(text, "- b.css [css]: 1 unclosed {\n- c.json [json]: failed");
});
