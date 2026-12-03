// Store launch rules, section 0: no product signs anyone in with Amazon Cognito. This test keeps the
// repo that way. It fails if "cognito" (any case) appears in shipped code, settings, docs, the Android
// project, or the dependency manifests. It also fails on the other routes back in: the Amplify auth SDK
// and "sign in with Amazon" wording. The only allowed mention is the provider filter in test/cid.test.js,
// which checks that Cognito is dropped from the sign-in list, and that file is outside the scanned roots.
const BANNED = /cognito|amplify|(sign|log)[ -]?in with amazon|continue with amazon/i;
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseProviders } from "../src/cid.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Directories that hold shipped code, configuration or docs. Tests are not scanned.
const SCAN_DIRS = ["src", "client", "public", "android", "deploy", "docs", "scripts", "eval"];
const SCAN_FILES = ["README.md", "MILESTONES.md", ".env.example", "package.json", "package-lock.json", "geo.lock.json", "set-key.ps1"];
const SKIP_DIRS = new Set(["node_modules", ".git", ".deps", "build", "out", ".gradle"]);
const TEXT_EXT = new Set([
  ".js", ".mjs", ".cjs", ".ts", ".html", ".htm", ".css", ".json", ".md", ".java", ".kt", ".kts", ".xml",
  ".gradle", ".properties", ".example", ".ps1", ".sh", ".yml", ".yaml", ".txt", ".plist", ".xcprivacy", ".swift",
]);

/** Every shipped text file, as paths relative to the repo root. */
function shippedFiles() {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && (TEXT_EXT.has(path.extname(entry.name)) || entry.name.startsWith(".env"))) out.push(full);
    }
  };
  for (const d of SCAN_DIRS) {
    const full = path.join(ROOT, d);
    if (fs.existsSync(full)) walk(full);
  }
  for (const f of SCAN_FILES) {
    const full = path.join(ROOT, f);
    if (fs.existsSync(full)) out.push(full);
  }
  return out;
}

test("no shipped file mentions Amazon Cognito, Amplify auth or Sign in with Amazon", () => {
  const files = shippedFiles();
  assert.ok(files.length > 20, `expected to scan the repo, found ${files.length} files`);
  const hits = [];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    if (BANNED.test(text)) hits.push(path.relative(ROOT, f));
  }
  assert.deepEqual(hits, [], "Cognito sign-in must be removed (STORE-LAUNCH-RULES.md section 0)");
});

test("the banned pattern catches the Cognito and Amazon routes it is meant to stop", () => {
  for (const s of ["aws-amplify", "Amplify.configure", "Sign in with Amazon", "log-in with Amazon", "Continue with Amazon", "cognito"]) {
    assert.ok(BANNED.test(s), `expected ${s} to be refused`);
  }
  for (const s of ["Sign in with Cumulus ID", "Continue with Google", "Amplitude sessions", "amazon.com/s3"]) {
    assert.ok(!BANNED.test(s), `expected ${s} to be allowed`);
  }
});

test("the sign-in provider list offers Cognito to nobody", () => {
  const ids = (list) => parseProviders(list).map((p) => p.id);
  assert.deepEqual(ids([{ id: "cognito" }, "cognito", { provider: "Cognito" }]), []);
  assert.deepEqual(ids({ cognito: true }), []);
});
