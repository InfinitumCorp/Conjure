// public/privacy.html is the public privacy policy that store listings link to. These tests keep it
// consistent with the shipped code: it is served without sign-in, it names only the analytics set
// the apps really send, it says no user ID is sent, it links the deletion page, and it names the
// model and search providers the server really uses.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => readFileSync(path.join(root, ...p), "utf8");

const policy = read("public", "privacy.html");
const server = read("src", "server.js");
const deletePage = read("public", "account-delete.html");
const boot = read("public", "amplitude-boot.js");
const app = read("android", "src", "com", "conjure", "app", "ConjureApp.java");

describe("the privacy policy is public and linked", () => {
  test("the server serves it before the sign-in gate", () => {
    assert.match(server, /url\.pathname === "\/privacy"\) return serveFile\(res, path\.join\(PUBLIC, "privacy\.html"\)\)/);
    const route = server.indexOf('url.pathname === "/privacy"');
    assert.ok(route > 0, "route missing");
    assert.ok(route < server.indexOf('url.pathname === "/api/account/delete"'), "route must sit with the other public pages");
    assert.ok(route > server.indexOf('url.pathname === "/account/delete"'), "route must sit with the other public pages");
  });

  test("the deletion page links to the privacy policy", () => {
    assert.match(deletePage, /href="\/privacy"/);
  });

  test("the deletion page says Amplitude events already sent are not deleted, as the policy does", () => {
    assert.match(deletePage, /Amplitude/);
    assert.match(deletePage, /not deleted by this step/);
    assert.match(policy, /Analytics events already sent to Amplitude are held by Amplitude under its own settings/);
  });

  test("the policy links to the deletion page and to the contact address", () => {
    assert.match(policy, /href="\/account\/delete"/);
    assert.match(policy, /mailto:info@infinitumcorporation\.ai/);
  });

  test("the policy is marked as a draft until Infinitum reviews it", () => {
    assert.match(policy, /Draft for Infinitum Corporation review/);
  });
});

describe("the policy matches the analytics the code sends", () => {
  test("the Android app tracks sessions and screen views, as the policy says", () => {
    assert.match(policy, /page views \(web\), and screen views \(Android\)/);
    assert.doesNotMatch(policy, /app opens|app background events/);
  });

  test("the web app tracks page views and sessions only", () => {
    // The init options live in the vendored bundle; amplitude-config.test.js guards them in detail.
    const vendor = read("public", "amplitude.vendor.js");
    assert.match(vendor, /pageViews/);
    assert.match(vendor, /sessions/);
    assert.match(boot, /initInfinitumAmplitude/);
    assert.match(policy, /sessions, page views \(web\)/);
  });

  test("neither app sets a user ID, so the policy's claim holds", () => {
    assert.doesNotMatch(boot, /setUserId/);
    assert.doesNotMatch(app, /setUserId/);
    assert.match(policy, /does not send your user ID/);
  });

  test("the policy states no ads and no sale of data, matching the ads switch", () => {
    const ads = read("android", "src", "com", "conjure", "app", "AdsConfig.java");
    assert.match(ads, /ADS_ENABLED = false/);
    assert.match(policy, /We do not sell your data\./);
    assert.match(policy, /The Android app shows no ads\./);
  });
});

describe("the policy matches the server's providers", () => {
  test("it names the model providers the server can use", () => {
    assert.match(policy, /Anthropic API/);
    assert.match(read("src", "config.js"), /ANTHROPIC|anthropic/i);
  });

  test("it names the search providers that the search module uses", () => {
    const idx = read("src", "search", "index.js");
    assert.match(idx, /CONJURE_SEARCH === "off"/);
    assert.match(policy, /If search is turned on and a search provider is configured/);
  });

  test("it says deletion does not remove the Cumulus ID", () => {
    assert.match(policy, /Deleting your account does not delete your Cumulus ID/);
  });
});
