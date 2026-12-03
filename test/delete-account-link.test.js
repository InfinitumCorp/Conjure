// The web app's signed-in pages offer a Delete account link (Apple 5.1.1(v) asks for deletion that can
// be started inside the app). The link goes to the public deletion page, which has the confirm step.
// It stays hidden in local mode, where there is no account, and it is not shown to signed-out visitors.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => readFileSync(path.join(root, ...p), "utf8");

const index = read("public", "index.html");
const dashboard = read("public", "dashboard.html");

describe("the Delete account link on the signed-in pages", () => {
  test("the Conjure page has the link, hidden until the page knows a signed-in user", () => {
    assert.match(index, /<a id="deleteAccount" href="\/account\/delete" hidden>Delete account<\/a>/);
    assert.match(index, /\$\("deleteAccount"\)\.hidden = !me \|\| me\.name === "Local";/);
  });

  test("the staff dashboard has the link, hidden in local mode", () => {
    assert.match(dashboard, /<a id="deleteAccount" href="\/account\/delete" hidden>Delete account<\/a>/);
    assert.match(dashboard, /\$\("deleteAccount"\)\.hidden = d\.me\.name === "Local";/);
  });

  test("the link goes to the deletion page that the server serves without sign-in", () => {
    const server = read("src", "server.js");
    assert.match(server, /url\.pathname === "\/account\/delete"\) return serveFile/);
  });

  test("the Android app opens the deletion page inside its WebView, so the link works there too", () => {
    // The Android app is a WebView around the web app, so the signed-in Delete account link above is
    // reachable in the app. The WebView client must keep /account/delete in the app: only the
    // conjure://server address is intercepted, everything else is left to the WebView.
    const activity = read("android", "src", "com", "conjure", "app", "MainActivity.java");
    const override = activity.slice(activity.indexOf("shouldOverrideUrlLoading"));
    assert.match(override, /"conjure"\.equals\(u\.getScheme\(\)\) && "server"\.equals\(u\.getHost\(\)\)/);
    assert.doesNotMatch(override, /account|startActivity|ACTION_VIEW/);
    assert.match(override, /return false;\s*\}\s*\}\);/);
  });
});
