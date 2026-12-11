// A product may send 30,000 characters of context in any language.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { spawnServer } from "./helpers.mjs";
import { createConjureRoutes, toWebRequest } from "../client/conjure.mjs";

test("the longest allowed context is accepted when its characters take several bytes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-ctx-"));
  const s = await spawnServer({ CONJURE_OUT: path.join(dir, "out"), CONJURE_DATA: path.join(dir, "data") });
  try {
    const res = await fetch(`${s.base}/v1/predictions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "Will it ship?", context: "预".repeat(30000), agents: 4, rounds: 1 }),
    });
    assert.equal(res.status, 202, await res.clone().text());
  } finally {
    s.stop();
  }
});

test("the Node adapter passes the same long text through to the routes", async () => {
  const body = Buffer.from(JSON.stringify({ text: "@conjure will it ship?", context: "预".repeat(30000) }));
  const req = Object.assign(Readable.from([body]), { method: "POST", url: "/api/conjure", headers: { "content-type": "application/json" } });
  let sent;
  const routes = createConjureRoutes({ secret: "s", conjure: { handleMention: async (_t, o) => ((sent = o), { prediction: null, text: "ok" }) } });
  const res = await routes(await toWebRequest(req), { user: "u1" });
  assert.equal(res.status, 200);
  assert.equal(sent.context.length, 30000);
});
