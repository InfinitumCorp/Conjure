import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnServer } from "./helpers.mjs";

describe("interview questions are limited per product per day", () => {
  let s;
  before(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-interview-"));
    s = await spawnServer({ CONJURE_ACCESS_TOKEN: "test-owner-token", CONJURE_OUT: path.join(tmp, "out"), CONJURE_DATA: path.join(tmp, "data") });
  });
  after(() => s?.stop());

  const call = async (key, url, body) => {
    const r = await fetch(`${s.base}${url}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
    });
    return { status: r.status, data: await r.json() };
  };

  test("a product with a limit of 2 gets two answers, then 429", async () => {
    const { data: { key } } = await call("test-owner-token", "/api/admin/products", { slug: "scalvs", dailyLimit: 2 });
    const { data: started } = await call(key, "/v1/predictions", { question: "Will it rain?", agents: 4, rounds: 1 });
    let p;
    for (let i = 0; i < 200; i++) {
      ({ data: p } = await call(key, `/v1/predictions/${started.id}?full=1`));
      if (p.status !== "queued" && p.status !== "running") break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(p.status, "done");
    const ask = () => call(key, `/v1/predictions/${started.id}/interview`, { agentId: p.personas[0].id, question: "Why?" });
    assert.equal((await ask()).status, 200);
    assert.equal((await ask()).status, 200);
    const third = await ask();
    assert.equal(third.status, 429);
    assert.match(third.data.error, /interview/);
  });
});
