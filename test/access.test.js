// Direct tests for src/access.js (AccessStore) and the plan table in src/plans.js: product keys,
// owner token, signed sessions, sealed Cumulus ID tokens, per-account spaces and usage counts.
// accounts.test.js exercises these through HTTP; these pin the store's own rules.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AccessStore, KNOWN_PRODUCTS, safeEqual } from "../src/access.js";
import { planTable, STAFF_PLAN, PLANS } from "../src/plans.js";

const OWNER_TOKEN = "access-test-owner-token";
let dir;

before(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-access-"));
});
after(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

/** A fresh store in its own file, so tests don't share state. */
async function store(name = `${Math.random().toString(36).slice(2)}.json`, ownerToken = OWNER_TOKEN) {
  return new AccessStore({ file: path.join(dir, name), ownerToken }).load();
}

const admin = { name: "Test admin" };

describe("loading the store", () => {
  test("a missing file starts empty, and an empty file does too", async () => {
    const s = await store("never-written.json");
    assert.deepEqual(s.data.users, []);
    assert.deepEqual(s.data.products, []);
    await fs.writeFile(path.join(dir, "empty.json"), "");
    const e = await store("empty.json");
    assert.deepEqual(e.data.users, []);
  });

  test("a file that is not valid JSON stops the load and is not overwritten", async () => {
    // A cut-off or hand-edited file must not be read as an empty store: the next save would
    // replace it and lose every account and product key in it.
    const file = path.join(dir, "corrupt.json");
    const broken = '{"products":[],"users":[{"id":"u1"';
    await fs.writeFile(file, broken);
    await assert.rejects(new AccessStore({ file, ownerToken: OWNER_TOKEN }).load(), /corrupt\.json/);
    assert.equal(await fs.readFile(file, "utf8"), broken);
  });
});

describe("safeEqual", () => {
  test("equal strings match, and differing strings or lengths do not", () => {
    assert.equal(safeEqual("abc", "abc"), true);
    assert.equal(safeEqual("abc", "abd"), false);
    assert.equal(safeEqual("abc", "abcd"), false);
    assert.equal(safeEqual("", ""), true);
  });
});

describe("owner token", () => {
  test("the owner token is enabled and gives the owner; a wrong or empty token gives nothing", async () => {
    const s = await store();
    assert.equal(s.enabled, true);
    assert.deepEqual(s.staffByToken(OWNER_TOKEN), { kind: "staff", id: "owner", name: "Owner", role: "admin" });
    assert.equal(s.staffByToken("not-the-token"), null);
    assert.equal(s.staffByToken(""), null);
    assert.equal(s.staffByToken(undefined), null);
  });

  test("without an owner token access control is off and no token works", async () => {
    const s = await store(undefined, "");
    assert.equal(s.enabled, false);
    assert.equal(s.staffByToken(""), null);
    assert.equal(s.staffByToken("anything"), null);
  });

  test("signInByCid makes a listed owner staff, and anyone else a user", async () => {
    const s = await store();
    const owner = await s.signInByCid({ cid: "cid_w", username: "William" }, ["william"]);
    assert.equal(owner.role, "admin");
    const person = await s.signInByCid({ cid: "cid_x", username: "xavier" }, ["william"]);
    assert.equal(person.kind, "user");
    assert.equal(person.role, "user");
  });
});

describe("Cumulus ID accounts", () => {
  test("the same cid always maps to the same account, and different cids to different ones", async () => {
    const s = await store();
    const a1 = await s.userByCid({ cid: "cid_a", username: "ann" });
    const a2 = await s.userByCid({ cid: "cid_a", username: "ann" });
    const b = await s.userByCid({ cid: "cid_b", username: "ben" });
    assert.equal(a1.id, a2.id);
    assert.notEqual(a1.id, b.id);
    assert.match(a1.id, /^u_[0-9a-f]{24}$/);
    assert.equal(s.data.users.length, 2, "one record per cid");
  });

  test("the display name falls back from username to handle to email to a fixed label", async () => {
    const s = await store();
    assert.equal((await s.userByCid({ cid: "c1", username: "u1", handle: "h1" })).name, "u1");
    assert.equal((await s.userByCid({ cid: "c2", handle: "h2", email: "e@x.test" })).name, "h2");
    assert.equal((await s.userByCid({ cid: "c3", email: "e@x.test" })).name, "e@x.test");
    assert.equal((await s.userByCid({ cid: "c4" })).name, "Cumulus ID");
  });

  test("a profile without a cid gets no account", async () => {
    const s = await store();
    assert.equal(await s.userByCid({ username: "nocid" }), null);
    assert.equal(await s.userByCid(null), null);
    assert.equal(await s.staffByCid({ username: "william" }, ["william"]), null);
  });

  test("a revoked account can no longer sign in", async () => {
    const s = await store();
    const u = await s.userByCid({ cid: "cid_r", username: "rev" });
    s.data.users.find((x) => x.id === u.id).revokedAt = new Date().toISOString();
    assert.equal(await s.userByCid({ cid: "cid_r", username: "rev" }), null);
  });

  test("listUsers never returns the raw cid", async () => {
    const s = await store();
    await s.userByCid({ cid: "secret-cid-value", username: "lister" });
    const listed = s.listUsers();
    assert.equal(listed.length, 1);
    assert.equal("cid" in listed[0], false);
    assert.equal(JSON.stringify(listed).includes("secret-cid-value"), false);
    assert.equal(listed[0].name, "lister");
  });
});

describe("sessions", () => {
  test("a session cookie round-trips to its user, and to the owner", async () => {
    const s = await store();
    const u = await s.userByCid({ cid: "cid_s", username: "sess" });
    assert.deepEqual(s.bySession(s.sessionFor(u)), u);
    assert.equal(s.bySession(s.sessionFor(s.owner())).role, "admin");
  });

  test("a tampered, malformed or expired session is refused", async () => {
    const s = await store();
    const u = await s.userByCid({ cid: "cid_t", username: "tamper" });
    const good = s.sessionFor(u);
    const [id, exp, mac] = good.split(".");
    assert.equal(s.bySession(`${id}.${Number(exp) + 1000}.${mac}`), null, "changed expiry");
    assert.equal(s.bySession(`${id}.${exp}.${mac.slice(0, -2)}xx`), null, "changed mac");
    assert.equal(s.bySession(`${id}.${exp}`), null, "missing mac");
    assert.equal(s.bySession(""), null);
    assert.equal(s.bySession(undefined), null);
    assert.equal(s.bySession(s.sessionFor(u, -1)), null, "expired");
  });

  test("a session signed with another owner token is refused", async () => {
    const a = await store();
    const b = await store("other.json", "a-different-owner-token");
    const u = await a.userByCid({ cid: "cid_x2", username: "other" });
    assert.equal(b.bySession(a.sessionFor(u)), null);
  });

  test("a session for a revoked account is refused", async () => {
    const s = await store();
    const u = await s.userByCid({ cid: "cid_rv", username: "gone" });
    const cookie = s.sessionFor(u);
    s.data.users.find((x) => x.id === u.id).revokedAt = new Date().toISOString();
    assert.equal(s.bySession(cookie), null);
  });
});

describe("sealed Cumulus ID access token", () => {
  test("opens for the account it was sealed for, and only before it expires", async () => {
    const s = await store();
    const u = await s.userByCid({ cid: "cid_k", username: "keeper" });
    const other = await s.userByCid({ cid: "cid_k2", username: "other" });
    const sealed = s.sealToken(u, "tok_plain_value", 600);
    assert.equal(s.openToken(u, sealed), "tok_plain_value");
    assert.equal(s.openToken(other, sealed), null, "bound to the account");
    assert.equal(s.openToken(u, s.sealToken(u, "tok_old", -1)), null, "expired");
  });

  test("a changed, truncated or garbage value is refused", async () => {
    const s = await store();
    const u = await s.userByCid({ cid: "cid_g", username: "garble" });
    const sealed = s.sealToken(u, "tok_x", 600);
    const raw = Buffer.from(sealed, "base64url");
    raw[raw.length - 1] ^= 0x01;
    assert.equal(s.openToken(u, raw.toString("base64url")), null, "flipped ciphertext bit");
    assert.equal(s.openToken(u, sealed.slice(0, 20)), null, "truncated");
    assert.equal(s.openToken(u, "not a token"), null);
    assert.equal(s.openToken(u, ""), null);
  });

  test("a store with another owner token cannot open the sealed token", async () => {
    const a = await store();
    const b = await store("other-seal.json", "a-different-owner-token");
    const u = await a.userByCid({ cid: "cid_sealx", username: "sealx" });
    assert.equal(b.openToken(u, a.sealToken(u, "tok_y", 600)), null);
  });
});

describe("per-account space and monthly builds", () => {
  test("each account gets a stable, unguessable folder that is not its id", async () => {
    const s = await store();
    const u = await s.userByCid({ cid: "cid_sp", username: "space" });
    const v = await s.userByCid({ cid: "cid_sp2", username: "space2" });
    assert.equal(s.spaceFor(u), s.spaceFor(u));
    assert.notEqual(s.spaceFor(u), s.spaceFor(v));
    assert.match(s.spaceFor(u), /^k_[0-9a-f]{24}$/);
    assert.equal(s.spaceFor(u).includes(u.id.slice(2)), false);
  });

  test("countBuild adds to this month's count and persists it", async () => {
    const s = await store("builds.json");
    const u = await s.userByCid({ cid: "cid_b", username: "builder" });
    assert.equal(s.buildsThisMonth(u), 0);
    await s.countBuild(u);
    await s.countBuild(u);
    assert.equal(s.buildsThisMonth(u), 2);
    const again = await new AccessStore({ file: path.join(dir, "builds.json"), ownerToken: OWNER_TOKEN }).load();
    assert.equal(again.buildsThisMonth(u), 2);
  });

  test("a count from a previous month is treated as zero and reset on the next build", async () => {
    const s = await store();
    const u = await s.userByCid({ cid: "cid_old", username: "old" });
    s.data.builds = { [u.id]: { month: "1999-01", builds: 42 } };
    assert.equal(s.buildsThisMonth(u), 0);
    await s.countBuild(u);
    assert.deepEqual(s.data.builds[u.id].builds, 1);
    assert.equal(s.data.builds[u.id].month, new Date().toISOString().slice(0, 7));
  });
});

describe("product keys", () => {
  test("a new key works once, is stored only as a hash, and shows its slug and limit", async () => {
    const s = await store("products.json");
    const { product, key } = await s.addProduct({ slug: "scalvs", dailyLimit: 250 }, admin);
    assert.equal(product.slug, "scalvs");
    assert.equal(product.dailyLimit, 250);
    assert.equal(product.name, KNOWN_PRODUCTS.scalvs, "a known product gets its display name");
    assert.ok(key.startsWith("cjp_scalvs_"));
    assert.equal(s.productByKey(key).slug, "scalvs");
    const onDisk = await fs.readFile(path.join(dir, "products.json"), "utf8");
    assert.equal(onDisk.includes(key), false, "the plain key is never written to disk");
    assert.equal(s.listProducts()[0].hash, undefined, "hash is not listed");
  });

  test("keys without the cjp_ prefix, unknown keys and near-miss keys are refused", async () => {
    const s = await store();
    const { key } = await s.addProduct({ slug: "mail" }, admin);
    assert.equal(s.productByKey(key.replace("cjp_", "xxx_")), null);
    assert.equal(s.productByKey("cjp_mail_wrong"), null);
    assert.equal(s.productByKey(key + "x"), null);
    assert.equal(s.productByKey(""), null);
    assert.equal(s.productByKey(undefined), null);
  });

  test("slugs must be 2 to 31 lowercase letters, digits or hyphens starting with a letter", async () => {
    const s = await store();
    await assert.rejects(s.addProduct({ slug: "a" }, admin), /slug must be/);
    await assert.rejects(s.addProduct({ slug: "1abc" }, admin), /slug must be/);
    await assert.rejects(s.addProduct({ slug: "a_b" }, admin), /slug must be/);
    await assert.rejects(s.addProduct({ slug: "a".repeat(32) }, admin), /slug must be/);
    await assert.rejects(s.addProduct({ slug: "" }, admin), /slug must be/);
    const ok = await s.addProduct({ slug: "A-b2" }, admin);
    assert.equal(ok.product.slug, "a-b2", "upper case is folded to lower case");
    const max = await s.addProduct({ slug: "b" + "c".repeat(30) }, admin);
    assert.equal(max.product.slug.length, 31);
  });

  test("a second active key for the same slug is refused and must be rotated instead", async () => {
    const s = await store();
    await s.addProduct({ slug: "veil" }, admin);
    await assert.rejects(s.addProduct({ slug: "veil" }, admin), /already has an active key/);
  });

  test("the daily limit is rounded and kept between 1 and 100000, defaulting to 500", async () => {
    const s = await store();
    assert.equal((await s.addProduct({ slug: "lim1" }, admin)).product.dailyLimit, 500);
    assert.equal((await s.addProduct({ slug: "lim2", dailyLimit: -5 }, admin)).product.dailyLimit, 1);
    assert.equal((await s.addProduct({ slug: "lim3", dailyLimit: 10 ** 9 }, admin)).product.dailyLimit, 100000);
    assert.equal((await s.addProduct({ slug: "lim4", dailyLimit: 12.6 }, admin)).product.dailyLimit, 13);
  });

  test("rotating gives a new key for the same product and stops the old one at once", async () => {
    const s = await store();
    const { product, key: oldKey } = await s.addProduct({ slug: "rotor", dailyLimit: 77 }, admin);
    const { product: next, key: newKey } = await s.rotateProduct(product.id, admin);
    assert.notEqual(newKey, oldKey);
    assert.equal(next.slug, "rotor");
    assert.equal(next.dailyLimit, 77);
    assert.equal(s.productByKey(oldKey), null);
    assert.equal(s.productByKey(newKey).slug, "rotor");
    await assert.rejects(s.rotateProduct(product.id, admin), /no active key/, "the old id is revoked");
  });

  test("revoking stops a key, reports false for an unknown or already revoked id", async () => {
    const s = await store();
    const { product, key } = await s.addProduct({ slug: "gone-key" }, admin);
    assert.equal(await s.revokeProduct(product.id, admin), true);
    assert.equal(s.productByKey(key), null);
    assert.equal(await s.revokeProduct(product.id, admin), false);
    assert.equal(await s.revokeProduct("pk_missing", admin), false);
  });

  test("a revoked slug can get a fresh key", async () => {
    const s = await store();
    const { product } = await s.addProduct({ slug: "again" }, admin);
    await s.revokeProduct(product.id, admin);
    const fresh = await s.addProduct({ slug: "again" }, admin);
    assert.equal(fresh.product.slug, "again");
  });
});

describe("concurrent saves", () => {
  test("sign-ins that land together all succeed and all reach the file", async () => {
    const name = `concurrent-${Math.random().toString(36).slice(2)}.json`;
    const s = await store(name);
    const profiles = Array.from({ length: 40 }, (_, i) => ({ cid: `cid-${i}`, username: `user${i}` }));
    // Each sign-in saves the whole store. Two saves in flight must not share one temp file.
    const results = await Promise.allSettled(profiles.map((p) => s.userByCid(p)));
    const failed = results.filter((r) => r.status === "rejected").map((r) => String(r.reason));
    assert.deepEqual(failed, [], "no concurrent save may fail");
    const reloaded = await new AccessStore({ file: s.file, ownerToken: OWNER_TOKEN }).load();
    assert.equal(reloaded.data.users.length, 40, "every account must be on disk");
  });
});

describe("plan table", () => {
  test("defaults give Free, Pro, Team and the staff plan with their limits", () => {
    const t = planTable({});
    assert.equal(t.conjure_free.concurrent, PLANS.conjure_free.concurrent);
    assert.equal(t.conjure_pro.builds, 100);
    assert.equal(t.conjure_team.perSeat, true);
    assert.equal(t.staff.builds, Infinity);
    assert.equal(t.staff.concurrent, STAFF_PLAN.concurrent);
  });

  test("concurrency overrides are kept between 1 and 10, and bad values fall back to the default", () => {
    assert.equal(planTable({ CONJURE_USER_CONCURRENCY: "4" }).conjure_free.concurrent, 4);
    assert.equal(planTable({ CONJURE_USER_CONCURRENCY: "99" }).conjure_free.concurrent, 10);
    assert.equal(planTable({ CONJURE_USER_CONCURRENCY: "-3" }).conjure_free.concurrent, 1);
    assert.equal(planTable({ CONJURE_USER_CONCURRENCY: "lots" }).conjure_free.concurrent, PLANS.conjure_free.concurrent);
    assert.equal(planTable({ CONJURE_STAFF_CONCURRENCY: "3" }).staff.concurrent, 3);
    assert.equal(planTable({ CONJURE_STAFF_CONCURRENCY: "0" }).staff.concurrent, STAFF_PLAN.concurrent);
  });

  test("the overrides do not change the paid plans", () => {
    const t = planTable({ CONJURE_USER_CONCURRENCY: "9" });
    assert.equal(t.conjure_pro.concurrent, PLANS.conjure_pro.concurrent);
    assert.equal(t.conjure_team.concurrent, PLANS.conjure_team.concurrent);
  });
});
