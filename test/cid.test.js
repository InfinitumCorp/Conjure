// Sign in with Cumulus ID (src/cid.js), tested directly. The server tests exercise this through
// HTTP; these pin the pieces that decide who gets in: the sealed pending cookie (tamper, expiry),
// the state check, the open-redirect guard on `next`, and owner matching.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { DEFAULT_ISSUER, cidConfig, startSignIn, finishSignIn, clearPending, isOwner, parseProviders, socialProviders } from "../src/cid.js";

const SECRET = "test-secret-not-real";
const ISSUER = "https://id.example.test";
const REDIRECT = "https://conjure.example.test/auth/cid/callback";

/** Pulls the sealed pending cookie value out of a Set-Cookie string from startSignIn. */
const cookieValue = (cookie) => cookie.split(";")[0].slice("cid_pending=".length);
const params = (location) => new URL(location).searchParams;

/** Builds a sealed value the same way src/cid.js does, so tests can forge or expire one. */
function seal(data, secret = SECRET) {
  const body = Buffer.from(JSON.stringify(data)).toString("base64url");
  const mac = crypto.createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function start(extra = {}) {
  return startSignIn({ issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET, ...extra });
}

/** A fake issuer token endpoint that answers with the given status and JSON body. */
function fakeFetch(status, body, seen = []) {
  return async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
}

test("cidConfig: defaults, env overrides, trimmed issuer and lower-cased owners", () => {
  const d = cidConfig({});
  assert.equal(d.issuer, DEFAULT_ISSUER);
  assert.equal(d.clientId, "");
  assert.deepEqual(d.owners, []);

  const c = cidConfig({ CID_ISSUER: "https://mirror.example///", CID_CLIENT_ID: "abc", CID_OWNERS: " Ada@X.io,  bob \n" }, { clientId: "fallback" });
  assert.equal(c.issuer, "https://mirror.example");
  assert.equal(c.clientId, "abc");
  assert.deepEqual(c.owners, ["ada@x.io", "bob"]);

  // Defaults apply only when the env var is absent.
  assert.equal(cidConfig({}, { clientId: "fallback" }).clientId, "fallback");
});

test("startSignIn builds a PKCE S256 authorize URL with state and no prompt by default", () => {
  const { location } = start();
  const url = new URL(location);
  assert.equal(url.origin + url.pathname, `${ISSUER}/api/id/authorize`);
  const q = url.searchParams;
  assert.equal(q.get("client_id"), "conjure");
  assert.equal(q.get("redirect_uri"), REDIRECT);
  assert.equal(q.get("response_type"), "code");
  assert.equal(q.get("code_challenge_method"), "S256");
  assert.ok(q.get("state") && q.get("state").length >= 20);
  assert.ok(q.get("code_challenge") && !q.has("prompt"));
  assert.equal(params(start({ create: true }).location).get("prompt"), "create");
});

test("the PKCE challenge is the S256 hash of the verifier sealed in the cookie", () => {
  const s = start();
  const q = params(s.location);
  const verifier = JSON.parse(Buffer.from(cookieValue(s.cookie).split(".")[0], "base64url").toString("utf8")).verifier;
  const expected = crypto.createHash("sha256").update(verifier).digest("base64url");
  assert.equal(q.get("code_challenge"), expected);
  assert.ok(verifier.length >= 43, "verifier must meet RFC 7636 minimum length");
});

test("pending cookie is HttpOnly, SameSite=Lax, short-lived, and Secure unless disabled", () => {
  const secure = start().cookie;
  assert.match(secure, /^cid_pending=/);
  assert.match(secure, /HttpOnly/);
  assert.match(secure, /SameSite=Lax/);
  assert.match(secure, /Max-Age=600/);
  assert.match(secure, /; Secure$/);
  assert.doesNotMatch(start({ secure: false }).cookie, /Secure/);
  assert.match(clearPending(), /Max-Age=0/);
});

test("next is kept only for same-site paths; protocol-relative and backslash tricks fall back to /", async () => {
  const nextOf = async (next) => {
    const s = start({ next });
    const q = params(s.location);
    const r = await finishSignIn({
      issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET,
      query: new URLSearchParams({ code: "c", state: q.get("state") }),
      cookies: { cid_pending: cookieValue(s.cookie) },
      fetchImpl: fakeFetch(200, { profile: { cid: "cid_1" } }),
    });
    return r.next;
  };
  assert.equal(await nextOf("/builds/42"), "/builds/42");
  assert.equal(await nextOf("https://evil.example/"), "/");
  assert.equal(await nextOf("//evil.example/"), "/");
  assert.equal(await nextOf("/\\evil.example"), "/");
  assert.equal(await nextOf(undefined), "/");
});

test("finishSignIn rejects a tampered or foreign-signed cookie", async () => {
  const s = start();
  const q = params(s.location);
  const good = cookieValue(s.cookie);
  const [body] = good.split(".");
  const forgedBody = Buffer.from(JSON.stringify({ verifier: "x", state: q.get("state"), next: "/", exp: 9e12 })).toString("base64url");
  const cases = [
    good.slice(0, -2) + (good.endsWith("A") ? "B" : "A"), // flipped signature
    `${forgedBody}.${good.split(".")[1]}`,                 // body swapped, old signature
    seal({ verifier: "x", state: q.get("state"), exp: 9e12 }, "some-other-secret"),
    body,                                                  // no signature part
    "",
  ];
  for (const cookie of cases) {
    await assert.rejects(
      finishSignIn({
        issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET,
        query: new URLSearchParams({ code: "c", state: q.get("state") }),
        cookies: { cid_pending: cookie },
        fetchImpl: fakeFetch(200, { profile: { cid: "cid_1" } }),
      }),
      /expired/,
      `cookie should be refused: ${cookie.slice(0, 12)}…`,
    );
  }
});

test("finishSignIn refuses an expired pending cookie even when the signature is valid", async () => {
  const expired = seal({ verifier: "v", state: "s", next: "/", exp: Math.floor(Date.now() / 1000) - 1 });
  await assert.rejects(
    finishSignIn({ issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET, query: new URLSearchParams({ code: "c", state: "s" }), cookies: { cid_pending: expired }, fetchImpl: fakeFetch(200, {}) }),
    /expired/,
  );
});

test("finishSignIn refuses a state mismatch or a missing code, without calling the issuer", async () => {
  const s = start();
  const cookies = { cid_pending: cookieValue(s.cookie) };
  const seen = [];
  const base = { issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET, cookies, fetchImpl: fakeFetch(200, { profile: { cid: "x" } }, seen) };
  await assert.rejects(finishSignIn({ ...base, query: new URLSearchParams({ code: "c", state: "forged" }) }), /doesn't match/);
  await assert.rejects(finishSignIn({ ...base, query: new URLSearchParams({ state: params(s.location).get("state") }) }), /doesn't match/);
  assert.equal(seen.length, 0);
});

test("an issuer error or cancel is reported as cancelled, and no token request is made", async () => {
  const s = start();
  const seen = [];
  await assert.rejects(
    finishSignIn({
      issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET,
      query: new URLSearchParams({ error: "access_denied", state: params(s.location).get("state") }),
      cookies: { cid_pending: cookieValue(s.cookie) },
      fetchImpl: fakeFetch(200, {}, seen),
    }),
    /cancelled/,
  );
  assert.equal(seen.length, 0);
});

test("finishSignIn posts the PKCE verifier, code and redirect to the issuer's token endpoint", async () => {
  const s = start();
  const seen = [];
  const r = await finishSignIn({
    issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET,
    query: new URLSearchParams({ code: "the-code", state: params(s.location).get("state") }),
    cookies: { cid_pending: cookieValue(s.cookie) },
    fetchImpl: fakeFetch(200, { profile: { cid: "cid_ada", username: "ada" }, access_token: "tok", expires_in: 3600 }, seen),
  });
  assert.equal(seen[0].url, `${ISSUER}/api/id/token`);
  assert.equal(seen[0].init.method, "POST");
  const sent = JSON.parse(seen[0].init.body);
  assert.equal(sent.code, "the-code");
  assert.equal(sent.client_id, "conjure");
  assert.equal(sent.redirect_uri, REDIRECT);
  assert.ok(sent.code_verifier && sent.code_verifier.length >= 43);
  assert.equal(r.profile.cid, "cid_ada");
  assert.equal(r.token, "tok");
  assert.equal(r.expiresIn, 3600);
});

test("finishSignIn: an issuer that refuses, or returns no cid, fails with the issuer's message or a default", async () => {
  const s = start();
  const args = (fetchImpl) => ({
    issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET,
    query: new URLSearchParams({ code: "c", state: params(s.location).get("state") }),
    cookies: { cid_pending: cookieValue(s.cookie) },
    fetchImpl,
  });
  await assert.rejects(finishSignIn(args(fakeFetch(400, { error: "invalid_grant" }))), /invalid_grant/);
  await assert.rejects(finishSignIn(args(fakeFetch(200, { profile: {} }))), /did not accept/);
  await assert.rejects(finishSignIn(args(fakeFetch(500, {}))), /did not accept/);
  // A JSON null answer must give the same plain message, not a TypeError from reading fields off null.
  await assert.rejects(finishSignIn(args(fakeFetch(200, null))), /did not accept/);
  await assert.rejects(finishSignIn(args(fakeFetch(400, null))), /did not accept/);
});

test("finishSignIn: an unreachable issuer gives a plain message", async () => {
  const s = start();
  await assert.rejects(
    finishSignIn({
      issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET,
      query: new URLSearchParams({ code: "c", state: params(s.location).get("state") }),
      cookies: { cid_pending: cookieValue(s.cookie) },
      fetchImpl: async () => { throw new Error("socket hang up"); },
    }),
    /could not be reached/,
  );
});

test("finishSignIn drops an oversized access token and a non-positive expires_in", async () => {
  const s = start();
  const run = (body) => finishSignIn({
    issuer: ISSUER, clientId: "conjure", redirectUri: REDIRECT, secret: SECRET,
    query: new URLSearchParams({ code: "c", state: params(s.location).get("state") }),
    cookies: { cid_pending: cookieValue(s.cookie) },
    fetchImpl: fakeFetch(200, body),
  });
  const big = await run({ profile: { cid: "cid_1" }, access_token: "a".repeat(8001), expires_in: 0 });
  assert.equal(big.token, null);
  assert.equal(big.expiresIn, null);
  const bad = await run({ profile: { cid: "cid_1" }, access_token: 42, expires_in: "soon" });
  assert.equal(bad.token, null);
  assert.equal(bad.expiresIn, null);
});

test("isOwner matches cid, username, handle or email case-insensitively; nobody when the list is empty", () => {
  const profile = { cid: "cid_7", username: "Ada", handle: "@ada", email: "Ada@Example.com" };
  assert.equal(isOwner(profile, ["cid_7"]), true);
  assert.equal(isOwner(profile, ["ada"]), true);
  assert.equal(isOwner(profile, ["ada@example.com"]), true);
  assert.equal(isOwner(profile, ["someone-else"]), false);
  assert.equal(isOwner(profile, []), false);
  assert.equal(isOwner(null, ["cid_7"]), false);
  assert.equal(isOwner({ cid: "cid_8" }, ["cid_7"]), false);
});

test("parseProviders keeps only google and apple, whatever shape the issuer answers in", () => {
  const ids = (list) => list.map((p) => p.id);
  assert.deepEqual(ids(parseProviders(["google", "apple"])), ["google", "apple"]);
  assert.deepEqual(ids(parseProviders(["apple"])), ["apple"]);
  assert.deepEqual(ids(parseProviders([{ provider: "Google" }, { id: "amazon" }])), ["google"]);
  assert.deepEqual(ids(parseProviders({ google: { enabled: true }, apple: false, cognito: true })), ["google"]);
  // Anything unrecognised offers nothing: the screen must never name a provider the issuer did not list.
  assert.deepEqual(parseProviders(null), []);
  assert.deepEqual(parseProviders("google"), []);
  assert.deepEqual(parseProviders([42, null, {}]), []);
});

test("socialProviders asks the issuer, caches the answer, and gives [] on any failure", async () => {
  const asked = [];
  const ok = async (url, init) => {
    asked.push([url, init.headers.accept]);
    return new Response(JSON.stringify(["apple", "google"]), { status: 200, headers: { "content-type": "application/json" } });
  };
  const issuer = "https://id.example";
  const first = await socialProviders(issuer, { fetchImpl: ok, now: 1_000_000 });
  assert.deepEqual(first.map((p) => p.label), ["Google", "Apple"]);
  // Inside the cache window the issuer is not asked again.
  await socialProviders(issuer, { fetchImpl: ok, now: 1_000_000 + 60_000 });
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0], ["https://id.example/api/auth/providers", "application/json"]);

  // A refused answer or a network error gives nothing, and is retried after a short wait.
  const down = async () => new Response("nope", { status: 503 });
  assert.deepEqual(await socialProviders("https://down.example", { fetchImpl: down, now: 5 }), []);
  const broken = async () => {
    throw new Error("unreachable");
  };
  assert.deepEqual(await socialProviders("https://gone.example", { fetchImpl: broken, now: 5 }), []);
  let retried = false;
  await socialProviders("https://down.example", {
    fetchImpl: async () => {
      retried = true;
      return new Response("[]", { status: 200 });
    },
    now: 5 + 61_000,
  });
  assert.equal(retried, true);
});
