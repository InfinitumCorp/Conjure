// docs/play-data-safety.md is the Play Console data-safety source. These tests read the shipped
// Android and server sources and fail if the doc stops matching them: permissions, targetSdk,
// the ads switch, the analytics set, the deletion route and the release server setting.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => readFileSync(path.join(root, ...p), "utf8");

const doc = read("docs", "play-data-safety.md");
const manifest = read("android", "AndroidManifest.xml");
const app = read("android", "src", "com", "conjure", "app", "ConjureApp.java");
const ads = read("android", "src", "com", "conjure", "app", "AdsConfig.java");
const server = read("src", "server.js");

describe("docs/play-data-safety.md matches the Android manifest", () => {
  test("every declared permission is listed in the doc, and no other permission is", () => {
    const declared = [...manifest.matchAll(/<uses-permission android:name="(android\.permission\.[A-Z_]+)"/g)].map((m) => m[1]).sort();
    const listed = [...doc.matchAll(/^- `(android\.permission\.[A-Z_]+)`/gm)].map((m) => m[1]).sort();
    assert.ok(declared.length > 0, "no permissions found in the manifest");
    assert.deepEqual(listed, declared);
  });

  test("the doc's reason for ACCESS_NETWORK_STATE matches the code: the app reads no network state, and the offline page uses the WebView error", () => {
    const activity = read("android", "src", "com", "conjure", "app", "MainActivity.java");
    const sources = [activity, app, ads].join("\n");
    assert.doesNotMatch(sources, /ConnectivityManager|NetworkInfo|getActiveNetwork|NetworkCapabilities/);
    assert.match(activity, /onReceivedError\(/);
    assert.match(doc, /no app code reads network state/);
    assert.doesNotMatch(doc, /detecting that the network is down/);
  });

  test("no location, contacts, camera, microphone, storage or advertising permission is declared", () => {
    assert.doesNotMatch(manifest, /LOCATION|CONTACTS|CAMERA|RECORD_AUDIO|READ_EXTERNAL|WRITE_EXTERNAL|AD_ID|READ_PHONE/);
  });

  test("the app is not backed up, so sign-in cookies stay out of Android backups (store rule: back up only non-secret data)", () => {
    assert.match(manifest, /<application\b[^>]*\bandroid:allowBackup="false"/);
    assert.doesNotMatch(manifest, /android:allowBackup="true"/);
    assert.match(doc, /android:allowBackup="false"/);
  });

  test("targetSdk is at least 35 and the doc says so", () => {
    const m = /android:targetSdkVersion="(\d+)"/.exec(manifest);
    assert.ok(m, "targetSdkVersion not found");
    assert.ok(Number(m[1]) >= 35, `targetSdk ${m[1]} is below 35`);
    assert.match(doc, new RegExp(`targetSdk ${m[1]}\\b`));
  });
});

describe("docs/play-data-safety.md matches the Android code", () => {
  test("analytics autocapture is exactly sessions and screen views", () => {
    const m = /setAutocapture\(EnumSet\.of\(([^)]*)\)\)/.exec(app);
    assert.ok(m, "setAutocapture(EnumSet.of(...)) not found");
    const options = m[1].split(",").map((s) => s.trim().replace(/^AutocaptureOption\./, "")).sort();
    assert.deepEqual(options, ["SCREEN_VIEWS", "SESSIONS"]);
    assert.match(doc, /- Sessions\./);
    assert.match(doc, /Screen views \(the Android counterpart of web page views\)\./);
    assert.match(doc, /App lifecycle events \(app open, foreground and background\) are not tracked\./);
  });

  test("the app sets no user id, so the doc's claim that Amplitude gets none holds", () => {
    assert.doesNotMatch(app, /setUserId/);
    assert.match(doc, /does not receive a user ID from the app/);
  });

  test("ads are switched off in code, and the doc says ads are off", () => {
    const m = /ADS_ENABLED = (true|false)/.exec(ads);
    assert.ok(m, "ADS_ENABLED not found");
    if (m[1] === "false") {
      assert.match(doc, /^Ads: off\./m);
    } else {
      assert.fail("ADS_ENABLED is true: update the Ads section of docs/play-data-safety.md before release");
    }
    assert.doesNotMatch(manifest, /com\.google\.android\.gms\.permission\.AD_ID/);
  });

  test("an AdMob app ID in the manifest is disclosed in the doc while ads are off", () => {
    const declared = /com\.google\.android\.gms\.ads\.APPLICATION_ID/.test(manifest);
    const disclosed = /com\.google\.android\.gms\.ads\.APPLICATION_ID/.test(doc);
    assert.equal(disclosed, declared, "the doc must mention the AdMob app ID meta-data exactly when the manifest declares it");
    if (declared) assert.match(doc, /AdMob app ID/);
    assert.match(ads, /ADS_ENABLED = false/);
  });

  test("the release server setting exists and the doc tells the reader to set it", () => {
    assert.ok(existsSync(path.join(root, "android", "res", "values", "config.xml")));
    assert.match(read("android", "res", "values", "config.xml"), /name="server_url"/);
    assert.match(doc, /config\.xml/);
    assert.match(doc, /server_url/);
  });
});

describe("docs/play-data-safety.md matches the server", () => {
  test("the deletion page and endpoint the doc names exist", () => {
    assert.match(doc, /GET \/account\/delete/);
    assert.match(doc, /POST \/api\/account\/delete/);
    assert.match(server, /url\.pathname === "\/account\/delete"/);
    assert.match(server, /req\.method === "POST" && url\.pathname === "\/api\/account\/delete"/);
    assert.ok(existsSync(path.join(root, "public", "account-delete.html")));
  });

  test("the endpoint still needs the DELETE confirmation the doc describes", () => {
    assert.match(doc, /\{"confirm":"DELETE"\}/);
    assert.match(server, /confirm/);
  });

  test("search queries are described only with engines configured in src/search/index.js", () => {
    const idx = read("src", "search", "index.js");
    assert.match(idx, /CONJURE_SEARCH === "off"/);
    assert.match(doc, /With neither configured, no search query leaves the server\./);
  });
});
