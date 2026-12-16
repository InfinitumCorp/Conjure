// Names that every object inherits ("constructor") must not be read as entries of a lookup table.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { decodeEntities, extractText } from "../src/search/crawl.js";
import { AccessStore } from "../src/access.js";

test("an unknown entity named like an object property stays as written", () => {
  const text = "a &constructor; b &Constructor; c &amp; d &AMP; e";
  assert.equal(decodeEntities(text), "a &constructor; b &Constructor; c & d & e");
  assert.equal(extractText("<title>&constructor;</title><p>x &constructor; y</p>").text, "&constructor; x &constructor; y");
});

test("a product whose slug is an object property gets its slug as its name", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-names-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const access = await new AccessStore({ file: path.join(dir, "access.json"), ownerToken: "t".repeat(32) }).load();
  const { product } = await access.addProduct({ slug: "constructor" }, access.owner());
  assert.equal(product.name, "constructor");
  assert.equal((await access.addProduct({ slug: "mail" }, access.owner())).product.name, "Cumulus://Mail");
});
