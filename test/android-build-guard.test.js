// android/build.sh refuses a plain http:// server URL for the Android build unless the builder opts in.
// These tests run only the guard: the SDK path is pointed at a folder that does not exist, so the
// script stops at the SDK lookup and never fetches dependencies or builds an APK.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(root, "android", "build.sh");
const REFUSAL = "CONJURE_URL is plain http://";

function runBuild(url) {
  const env = { ...process.env, ANDROID_HOME: "/nonexistent-conjure-test-sdk", ANDROID_SDK_ROOT: "/nonexistent-conjure-test-sdk" };
  delete env.CONJURE_ALLOW_CLEARTEXT;
  if (url === undefined) delete env.CONJURE_URL;
  else env.CONJURE_URL = url;
  const r = spawnSync("bash", [script], { env, encoding: "utf8", timeout: 20000 });
  return { status: r.status, output: `${r.stdout}${r.stderr}` };
}

describe("android/build.sh server URL guard", () => {
  test("a plain http:// server on a public host is refused", () => {
    const r = runBuild("http://example.com/");
    assert.equal(r.status, 1);
    assert.match(r.output, /CONJURE_URL is plain http:\/\/\. Use an https:\/\/ server/);
  });

  test("CONJURE_ALLOW_CLEARTEXT=1 lets a plain http:// test server through the guard", () => {
    const env = { ...process.env, CONJURE_URL: "http://example.com/", CONJURE_ALLOW_CLEARTEXT: "1", ANDROID_HOME: "/nonexistent-conjure-test-sdk", ANDROID_SDK_ROOT: "/nonexistent-conjure-test-sdk" };
    const r = spawnSync("bash", [script], { env, encoding: "utf8", timeout: 20000 });
    assert.doesNotMatch(`${r.stdout}${r.stderr}`, new RegExp(REFUSAL));
  });

  test("localhost and private LAN http:// addresses pass the guard", () => {
    for (const url of ["http://localhost:4317/", "http://127.0.0.1:4317/", "http://192.168.1.20:4317/"]) {
      assert.doesNotMatch(runBuild(url).output, new RegExp(REFUSAL), url);
    }
  });

  test("a public host that only starts with a local name is refused", () => {
    for (const url of [
      "http://localhost.example.com/",
      "http://localhost@example.com/",
      "http://127.0.0.1.nip.io/",
      "http://10.evil.example/",
      "http://192.168.evil.example:4317/",
      "http://10.0.0.1.example.com/",
    ]) {
      const r = runBuild(url);
      assert.equal(r.status, 1, url);
      assert.match(r.output, new RegExp(REFUSAL), url);
    }
  });

  test("an https:// server passes the guard", () => {
    assert.doesNotMatch(runBuild("https://conjure.example.com/").output, new RegExp(REFUSAL));
  });

  test("a URL with no scheme does not pass as a server", () => {
    const r = runBuild("conjure.example.com");
    assert.notEqual(r.status, 0);
    assert.doesNotMatch(r.output, new RegExp(REFUSAL));
  });
});
