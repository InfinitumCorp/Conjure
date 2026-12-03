// Launch hygiene: no real credential is committed to the repo. Store and security review read the
// source, and the brief says never to add a secret. This test fails if a credential-shaped string with a
// real-looking body appears in shipped code, docs, the Android project or the example env file. The
// patterns need a body after the prefix, so the redaction prefixes in src/resilience.js and the
// "paste your key" helper in set-key.ps1 pass. Test fixtures are not scanned.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const SECRET_SHAPES = [
  ["Anthropic API key", /sk-ant-[A-Za-z0-9_-]{20,}/],
  ["AWS access key id", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["private key block", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}\b/],
  ["Slack token", /\bxox[baprs]-[A-Za-z0-9-]{10,}/],
];

// Same roots as test/cognito-removed.test.js. Tests are not scanned.
const SCAN_DIRS = ["src", "client", "public", "android", "deploy", "docs", "scripts", "eval"];
const SCAN_FILES = ["README.md", "MILESTONES.md", ".env.example", "package.json", "set-key.ps1"];
const SKIP_DIRS = new Set(["node_modules", ".git", ".deps", "build", "out", ".gradle"]);
const TEXT_EXT = new Set([
  ".js", ".mjs", ".cjs", ".ts", ".html", ".htm", ".css", ".json", ".md", ".java", ".kt", ".kts", ".xml",
  ".gradle", ".properties", ".example", ".ps1", ".sh", ".yml", ".yaml", ".txt", ".plist", ".xcprivacy", ".swift",
]);

/** Every shipped text file, as absolute paths. */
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

/** The first secret shape found in `text`, or null. */
function findSecret(text) {
  for (const [name, re] of SECRET_SHAPES) if (re.test(text)) return name;
  return null;
}

test("no shipped file contains a credential with a real-looking body", () => {
  const files = shippedFiles();
  assert.ok(files.length > 20, `expected to scan the repo, found ${files.length} files`);
  const hits = [];
  for (const f of files) {
    const kind = findSecret(fs.readFileSync(f, "utf8"));
    if (kind) hits.push(`${path.relative(ROOT, f)} (${kind})`);
  }
  assert.deepEqual(hits, [], "a credential must come from config or the environment, never from the repo");
});

test("the secret patterns catch real-shaped keys and let the prefixes used in code pass", () => {
  for (const s of [
    "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123",
    "AKIAABCDEFGHIJKLMNOP",
    "-----BEGIN RSA PRIVATE KEY-----",
    "AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ0123456",
    "ghp_abcdefghijklmnopqrstuvwxyzABCDEFGHIJ",
    "xoxb-1234567890-abcdefghij",
  ]) {
    assert.ok(findSecret(s), `expected ${s.slice(0, 12)}… to be refused`);
  }
  for (const s of [
    "sk-ant-",                              // redaction prefix in src/resilience.js
    'Read-Host "Paste your Anthropic API key"',
    "Cumulus ID sign-in, AKIA is not a key here",
    "ghp_ and xox- alone",
  ]) {
    assert.equal(findSecret(s), null, `expected ${s} to be allowed`);
  }
});
