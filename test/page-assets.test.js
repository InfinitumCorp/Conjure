// Every file the pages load from this server is actually served by it.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { spawnServer } from "./helpers.mjs";

let server, tmp;
before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-assets-"));
  // Sign-in on, as deployed: assets must load without a session too.
  server = await spawnServer({ CONJURE_ACCESS_TOKEN: "test-owner-token-0123456789", CONJURE_DATA: path.join(tmp, "data"), CONJURE_OUT: path.join(tmp, "out") });
});
after(async () => {
  server?.stop();
  await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
});

test("scripts, styles and icons named by the pages all load", async () => {
  const assets = new Set();
  for (const page of ["index.html", "dashboard.html"]) {
    const html = await fs.readFile(new URL(`../public/${page}`, import.meta.url), "utf8");
    for (const [, ref] of html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)="(\/[^"/][^"]*)"/g)) assets.add(ref);
  }
  assert.ok(assets.has("/amplitude-boot.js"));
  for (const ref of assets) {
    const res = await fetch(`${server.base}${ref}`, { redirect: "manual" });
    assert.equal(res.status, 200, `${ref} answered ${res.status}`);
    await res.arrayBuffer();
  }
});
