// The brief's hard rule: sign-in is Cumulus ID only, with no app-local passwords or PINs. test/server.test.js
// checks the sign-in page for type="password", but nothing checked the other shipped pages or the source
// that renders HTML. This test scans every shipped page and script under public/ and the HTML templates in
// src/ for a password field or a PIN field, so a new one cannot appear unnoticed.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Password inputs in any quoting style, and fields named or labelled as a PIN or passcode.
const CREDENTIAL_FIELD = [
  /type\s*=\s*["']?password\b/i,
  /type\s*:\s*["']password["']/i,
  /(name|id)\s*=\s*["'](pin|passcode|password)["']/i,
  /\bnew\s+password\b/i,
];

/** Files under public/ (recursively) that are served to browsers, plus the .js and .html sources in src/. */
function scannedFiles() {
  const out = [];
  const walk = (dir, keep) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, keep);
      else if (entry.isFile() && keep(entry.name)) out.push(full);
    }
  };
  walk(path.join(ROOT, "public"), (name) => /\.(html|js)$/.test(name));
  walk(path.join(ROOT, "src"), (name) => /\.(html|js)$/.test(name));
  return out;
}

test("no shipped page or template asks for an app-local password or PIN", () => {
  const files = scannedFiles();
  assert.ok(files.length > 10, `expected to scan the pages and sources, found ${files.length} files`);
  const hits = [];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    for (const re of CREDENTIAL_FIELD) {
      if (re.test(text)) {
        hits.push(`${path.relative(ROOT, f)} matches ${re}`);
        break;
      }
    }
  }
  assert.deepEqual(hits, [], "sign-in is Cumulus ID only; no password or PIN field may be shipped");
});

test("the credential-field patterns catch the common password and PIN markups", () => {
  for (const s of [
    '<input type="password">',
    "<input type='password' name='x'>",
    '<input type=password>',
    'field = { type: "password" }',
    '<input name="pin">',
    '<input id="passcode">',
    "Choose a new password",
  ]) {
    assert.ok(CREDENTIAL_FIELD.some((re) => re.test(s)), `expected ${s} to be refused`);
  }
});

test("the credential-field patterns allow the Cumulus ID wording and ordinary text", () => {
  for (const s of [
    '<input type="text" name="username">',
    '<input type="email" autocomplete="email">',
    "Sign in with your Cumulus ID",
    "Use your Cumulus ID, Google account.",
    "Conjure does not store a password or PIN.",
  ]) {
    assert.ok(!CREDENTIAL_FIELD.some((re) => re.test(s)), `expected ${s} to be allowed`);
  }
});
