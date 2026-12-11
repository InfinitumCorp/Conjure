import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Workspace } from "../src/workspace.js";
import { verifyWorkspace } from "../src/verify.js";

/** Verifies the files inside a folder whose parent package.json declares the given module type. */
async function verify(files, type = "module") {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-verify-"));
  try {
    await fs.writeFile(path.join(dir, "package.json"), JSON.stringify({ type }));
    const ws = await new Workspace(path.join(dir, "out")).init();
    for (const [name, text] of Object.entries(files)) await ws.write(name, text);
    return await verifyWorkspace(ws);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
const failures = (report) => report.results.filter((r) => !r.ok);
const page = (body, title = "<title>t</title>") =>
  `<!doctype html><html><head>${title}<meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`;

for (const type of ["module", "commonjs"]) {
  test(`.js files pass as browser, Node or module scripts under a "${type}" package.json`, async () => {
    const report = await verify({
      "classic.js": "var mode = 010; with (Math) { var area = PI * 4 }\nconst module = {};\n",
      "cli.js": "#!/usr/bin/env node\nif (!process.argv[2]) return;\nconsole.log(require('node:path'));\n",
      "esm.js": 'import { a } from "./dep.js";\nexport const b = a;\n',
      "dep.js": "export const a = 1;\n",
    }, type);
    assert.deepEqual(failures(report), []);
  });
}

test("broken JavaScript still fails, named by its own file", async () => {
  const report = await verify({ "app.js": "function ( {\n", "mod.js": 'import x from "./app.js";\nconst y = (;\n' });
  const bad = failures(report);
  assert.deepEqual(bad.map((r) => r.file).sort(), ["app.js", "mod.js"]);
  for (const r of bad) {
    assert.match(r.detail, /SyntaxError/);
    assert.match(r.detail, new RegExp(r.file));
    assert.doesNotMatch(r.detail, /conjure-check/);
  }
});

test(".mjs and .cjs are held to their own kind", async () => {
  const report = await verify({ "a.mjs": "return 1;\n", "b.cjs": "export const x = 1;\n" });
  assert.deepEqual(failures(report).map((r) => r.file).sort(), ["a.mjs", "b.cjs"]);
});

test("inline classic scripts are read as browser scripts, module scripts as modules", async () => {
  const ok = await verify({ "index.html": page('<script>var n = 010; const module = 1;</script><script type="module">await Promise.resolve();</script>') });
  assert.deepEqual(failures(ok), []);
  const bad = await verify({ "index.html": page("<script>const = ;</script>") });
  assert.deepEqual(failures(bad).map((r) => r.file), ["index.html#script1"]);
});

test("a title with attributes and a <script> inside a script string are fine", async () => {
  const report = await verify({ "index.html": page('<script>const tag = "<script src=x>";</script >', '<title lang="en">Hello</title>') });
  assert.deepEqual(failures(report), []);
});

test("an unclosed script is still reported", async () => {
  const report = await verify({ "index.html": page("<script>let a = 1;") });
  assert.match(failures(report)[0].detail, /unbalanced <script>/);
});

test("CSS comments don't nest, and /* inside a string is not a comment", async () => {
  const report = await verify({ "a.css": '/* see /* below */\nbody { color: red }\n', "b.css": 'a::after { content: "/*" }\nb { color: red }\n' });
  assert.deepEqual(failures(report), []);
});

test("an unterminated CSS comment is still reported", async () => {
  const report = await verify({ "a.css": "body { color: red }\n/* never closed\n" });
  assert.match(failures(report)[0].detail, /unterminated/);
});
