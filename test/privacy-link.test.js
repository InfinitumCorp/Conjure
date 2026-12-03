// The Conjure page links its privacy policy in the footer, where it is visible signed out too.
// Store rules (section 3) ask every app to link its policy inside the app; the link must not depend
// on sign-in, so reviewers can reach it before they have a Cumulus ID.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => readFileSync(path.join(root, ...p), "utf8");

describe("the privacy policy link on the Conjure page", () => {
  test("the footer links /privacy and is not hidden", () => {
    const index = read("public", "index.html");
    const footer = index.match(/<footer class="foot">[\s\S]*?<\/footer>/);
    assert.ok(footer, "the page has a footer");
    assert.match(footer[0], /<a href="\/privacy">Privacy policy<\/a>/);
    assert.doesNotMatch(footer[0], /hidden/);
  });

  test("the policy is served without sign-in", () => {
    const server = read("src", "server.js");
    assert.match(server, /url\.pathname === "\/privacy"\) return serveFile/);
  });
});
