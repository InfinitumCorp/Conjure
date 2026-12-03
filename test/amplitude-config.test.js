// Amplitude privacy settings: analytics on the web and in the Android app track only what the
// brief allows (web: page views and sessions; Android: sessions and screen views, the counterpart
// of page views, with no app lifecycle events), never IP, location, advertising IDs, remote config,
// diagnostics or session replay. These tests
// read the shipped sources, so a later edit that widens tracking fails here.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => readFileSync(path.join(root, ...p), "utf8");

describe("web Amplitude config (public/amplitude.vendor.js)", () => {
  const vendor = read("public", "amplitude.vendor.js");
  // The init object is minified: `Hv={autocapture:{...},...,enableDiagnostics:!1}` ends before `;function Wv`.
  const start = vendor.indexOf("Hv={autocapture:");
  const end = vendor.indexOf("};function Wv", start);
  const config = start >= 0 && end > start ? vendor.slice(start, end + 1) : "";

  test("the init object exists and is the one the boot function receives", () => {
    assert.ok(config.length > 0, "config object not found");
    assert.match(vendor, /Xc\(e,Hv\)/);
  });

  test("only page views and sessions autocapture are on", () => {
    const on = [...config.matchAll(/(\w+):!0\b/g)].map((m) => m[1]).sort();
    assert.deepEqual(on, ["pageViews", "sessions"]);
    for (const key of ["elementInteractions", "formInteractions", "fileDownloads", "networkTracking", "webVitals", "performanceTracking", "frustrationInteractions", "attribution", "pageUrlEnrichment"]) {
      assert.match(config, new RegExp(`${key}:!1\\b`), `${key} should be off`);
    }
  });

  test("no IP address, remote config, diagnostics or session replay", () => {
    assert.match(config, /trackingOptions:\{ipAddress:!1\}/);
    assert.match(config, /fetchRemoteConfig:!1/);
    assert.match(config, /remoteConfig:\{fetchRemoteConfig:!1\}/);
    assert.match(config, /enableDiagnostics:!1/);
    assert.doesNotMatch(config, /sessionReplay/i);
  });

  test("events go to the US zone, the only one the brief allows", () => {
    assert.match(config, /serverZone:"US"/);
  });
});

describe("Android Amplitude config (ConjureApp.java)", () => {
  const app = read("android", "src", "com", "conjure", "app", "ConjureApp.java");

  test("autocapture is exactly sessions and screen views (no app lifecycle events)", () => {
    const m = /setAutocapture\(EnumSet\.of\(([^)]*)\)\)/.exec(app);
    assert.ok(m, "setAutocapture(EnumSet.of(...)) not found");
    const options = m[1].split(",").map((s) => s.trim().replace(/^AutocaptureOption\./, "")).sort();
    assert.deepEqual(options, ["SCREEN_VIEWS", "SESSIONS"]);
  });

  test("remote config, diagnostics, IP, location and advertising IDs are off", () => {
    assert.match(app, /setEnableAutocaptureRemoteConfig\(false\)/);
    assert.match(app, /setEnableDiagnostics\(false\)/);
    assert.match(app, /disableIpAddress\(\)/);
    assert.match(app, /disableCity\(\)/);
    assert.match(app, /disableDma\(\)/);
    assert.match(app, /disableLatLng\(\)/);
    assert.match(app, /disableAdid\(\)/);
    assert.match(app, /disableAppSetId\(\)/);
    assert.match(app, /setUseAdvertisingIdForDeviceId\(false\)/);
    assert.match(app, /setUseAppSetIdForDeviceId\(false\)/);
    assert.match(app, /setLocationListening\(false\)/);
  });

  test("the zone is US and no session replay or element tracking is enabled", () => {
    assert.match(app, /setServerZone\(ServerZone\.US\)/);
    assert.doesNotMatch(app, /SESSION_REPLAY|ELEMENT_INTERACTIONS|FRUSTRATION|DEEP_LINKS|setEnableSessionReplay/);
  });
});
