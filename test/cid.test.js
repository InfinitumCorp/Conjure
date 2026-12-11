import test from "node:test";
import assert from "node:assert/strict";
import { cidConfig, startSignIn, finishSignIn, isOwner, DEFAULT_ISSUER } from "../src/cid.js";

const base = { issuer: "https://id.example", clientId: "c1", redirectUri: "https://app/cb", secret: "s3cret" };
const cookiesFrom = (setCookie) => {
  const [kv] = setCookie.split(";");
  const i = kv.indexOf("=");
  return { [kv.slice(0, i)]: kv.slice(i + 1) };
};

test("cidConfig defaults, trims trailing slashes, splits owners", () => {
  assert.equal(cidConfig({}).issuer, DEFAULT_ISSUER);
  const c = cidConfig({ CID_ISSUER: "https://m.example//", CID_CLIENT_ID: "x", CID_OWNERS: "A@b.c, Bob  carol" });
  assert.equal(c.issuer, "https://m.example");
  assert.deepEqual(c.owners, ["a@b.c", "bob", "carol"]);
});

test("startSignIn builds PKCE URL and prompt=create", () => {
  const { location } = startSignIn({ ...base, create: true });
  const u = new URL(location);
  assert.equal(u.searchParams.get("code_challenge_method"), "S256");
  assert.equal(u.searchParams.get("prompt"), "create");
  assert.equal(new URL(startSignIn(base).location).searchParams.get("prompt"), null);
});

test("finishSignIn round trip, and rejects bad state / tampered cookie", async () => {
  const { location, cookie } = startSignIn({ ...base, next: "/dash" });
  const state = new URL(location).searchParams.get("state");
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://id.example/api/id/token");
    assert.ok(JSON.parse(init.body).code_verifier);
    return { ok: true, json: async () => ({ profile: { cid: "u1" } }) };
  };
  const cookies = cookiesFrom(cookie);
  const r = await finishSignIn({ ...base, query: new URLSearchParams({ code: "k", state }), cookies, fetchImpl });
  assert.equal(r.profile.cid, "u1");
  assert.equal(r.next, "/dash");
  await assert.rejects(finishSignIn({ ...base, query: new URLSearchParams({ code: "k", state: "nope" }), cookies, fetchImpl }), /doesn't match/);
  const bad = { cid_pending: "x" + cookies.cid_pending };
  await assert.rejects(finishSignIn({ ...base, query: new URLSearchParams({ code: "k", state }), cookies: bad, fetchImpl }), /expired/);
  await assert.rejects(finishSignIn({ ...base, secret: "other", query: new URLSearchParams({ code: "k", state }), cookies, fetchImpl }), /expired/);
});

test("open-redirect next values fall back to /", async () => {
  for (const next of ["//evil.com", "https://evil.com", "/a\\b", ""]) {
    const { location, cookie } = startSignIn({ ...base, next });
    const state = new URL(location).searchParams.get("state");
    const r = await finishSignIn({
      ...base,
      query: new URLSearchParams({ code: "k", state }),
      cookies: cookiesFrom(cookie),
      fetchImpl: async () => ({ ok: true, json: async () => ({ profile: { cid: "u" } }) }),
    });
    assert.equal(r.next, "/");
  }
});

test("isOwner matches case-insensitively; empty list admits nobody", () => {
  assert.equal(isOwner({ email: "A@B.c" }, ["a@b.c"]), true);
  assert.equal(isOwner({ cid: "x" }, []), false);
  assert.equal(isOwner(null, ["x"]), false);
});
