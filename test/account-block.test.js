// The owner can block an account: its sessions, sign-in, runs and previews stop, and restore undoes it.
import { spawnServer } from "./helpers.mjs";
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";

const TOKEN = "block-test-token";
const json = { "content-type": "application/json" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** A stand-in Cumulus ID issuer: the sign-in code is the person's name. */
async function fakeIssuer() {
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.method !== "POST" || req.url !== "/api/id/token") return res.writeHead(404).end();
    const { code } = JSON.parse(body);
    res.writeHead(200, json).end(JSON.stringify({ profile: { cid: `cid_${code}`, username: code } }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

async function callback(base, code) {
  const start = await fetch(`${base}/auth/cid/start`, { redirect: "manual" });
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const pending = start.headers.get("set-cookie").split(";")[0];
  return fetch(`${base}/auth/cid/callback?code=${code}&state=${state}`, { redirect: "manual", headers: { cookie: pending } });
}
const signIn = async (base, code) => (await callback(base, code)).headers.getSetCookie().find((c) => /^conjure_session=[^;]/.test(c)).split(";")[0];

describe("blocking an account", () => {
  let s, hub, owner, alice, bob, aliceId, preview;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-block-"));
  const get = (cookie, p) => fetch(`${s.base}${p}`, { headers: { cookie } });
  const post = (cookie, p, body = {}) => fetch(`${s.base}${p}`, { method: "POST", headers: { cookie, ...json }, body: JSON.stringify(body) });

  before(async () => {
    hub = await fakeIssuer();
    s = await spawnServer({
      CONJURE_ACCESS_TOKEN: TOKEN, CID_ISSUER: hub.url, CONJURE_BILLING_URL: hub.url, CID_OWNERS: "cid_owner",
      CONJURE_OUT: path.join(tmp, "out"), CONJURE_DATA: path.join(tmp, "data"), CONJURE_MOCK_DELAY: "150",
    });
    owner = await signIn(s.base, "owner");
    alice = await signIn(s.base, "alice");
    bob = await signIn(s.base, "bob");
    const text = await (await post(alice, "/api/conjure", { intent: "a coin flipper" })).text();
    const done = text.split("\n\n").filter((c) => c.startsWith("data: ")).map((c) => JSON.parse(c.slice(6))).find((e) => e.type === "done");
    assert.ok(done, "alice's build finished");
    const space = (await (await get(alice, "/api/status")).json()).previewBase.split("/").pop();
    preview = `${s.preview}/${space}/${done.dir}/index.html`;
    aliceId = (await (await get(owner, "/api/admin/users")).json()).find((u) => u.name === "alice").id;
  });
  after(() => {
    s?.stop();
    hub?.close();
  });

  test("only the owner can list or block accounts", async () => {
    assert.equal((await get(bob, "/api/admin/users")).status, 403);
    assert.equal((await post(bob, `/api/admin/users/${aliceId}/revoke`)).status, 403);
    assert.equal((await post(owner, "/api/admin/users/u_nobody/revoke")).status, 404);
    const users = await (await get(owner, "/api/admin/users")).json();
    assert.ok(users.every((u) => !("cid" in u)), "the Cumulus ID itself is not listed");
  });

  test("blocking stops the run in progress, the session, sign-in and previews", async () => {
    assert.equal((await fetch(preview)).status, 200);
    const run = await post(alice, "/api/conjure", { intent: "a slow stopwatch" });
    assert.equal(run.status, 200);
    const stream = run.text();
    await wait(50);

    const r = await post(owner, `/api/admin/users/${aliceId}/revoke`);
    assert.deepEqual(await r.json(), { id: aliceId, blocked: true });
    assert.ok(!(await stream).includes('"type":"done"'), "the run was cancelled");

    assert.equal((await get(alice, "/api/status")).status, 401);
    assert.equal((await callback(s.base, "alice")).status, 403);
    assert.equal((await fetch(preview)).status, 404);
    assert.equal((await get(bob, "/api/status")).status, 200, "other accounts are untouched");
  });

  test("restoring lets the person back in with their builds", async () => {
    const r = await post(owner, `/api/admin/users/${aliceId}/restore`);
    assert.deepEqual(await r.json(), { id: aliceId, blocked: false });
    assert.equal((await fetch(preview)).status, 200);
    const again = await signIn(s.base, "alice");
    assert.equal((await (await get(again, "/api/history")).json()).length >= 1, true);
  });
});
