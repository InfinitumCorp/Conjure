import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Workspace } from "../src/workspace.js";
import { verifyWorkspace } from "../src/verify.js";

const html = (extra) => `<!doctype html><html><head><title>t</title><meta name="viewport" content="width=device-width"></head><body>${extra}</body></html>`;

test("verify: ref to a file whose name starts with '..' is not treated as outside the deliverable", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-verify-"));
  const ws = new Workspace(dir);
  await ws.write("index.html", html('<link rel="stylesheet" href="..hidden.css">'));
  await ws.write("..hidden.css", "body{}");
  const r = await verifyWorkspace(ws);
  assert.equal(r.results.find((x) => x.check === "links").ok, true);
});

test("verify: ref escaping the deliverable is still reported", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-verify-"));
  const ws = new Workspace(dir);
  await ws.write("index.html", html('<img src="../secret.png">'));
  const r = await verifyWorkspace(ws);
  const links = r.results.find((x) => x.check === "links");
  assert.equal(links.ok, false);
  assert.match(links.detail, /outside the deliverable/);
});
