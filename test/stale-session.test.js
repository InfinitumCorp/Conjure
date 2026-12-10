import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnServer } from "./helpers.mjs";

describe("a session cookie that no longer works", () => {
  let s;
  before(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-stale-"));
    s = await spawnServer({ CONJURE_ACCESS_TOKEN: "test-owner-token", CONJURE_OUT: path.join(tmp, "out"), CONJURE_DATA: path.join(tmp, "data") });
  });
  after(() => s?.stop());

  test("is cleared, so the browser stops sending it", async () => {
    for (const url of ["/", "/api/status"]) {
      const r = await fetch(`${s.base}${url}`, { headers: { cookie: "conjure_session=owner.1.stale" }, redirect: "manual" });
      assert.match(r.headers.get("set-cookie") ?? "", /^conjure_session=;.*Max-Age=0/);
    }
  });

  test("is not touched when there was no cookie", async () => {
    const r = await fetch(`${s.base}/api/status`);
    assert.equal(r.status, 401);
    assert.equal(r.headers.get("set-cookie"), null);
  });
});
