// Product UI is black, white and grey only: no page or starter app may carry an accent colour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const files = [
  "src/server.js", // the sign-in page
  "src/providers.js", // the starter app
  "public/i18n/i18n.css",
  ...readdirSync(new URL("public/", root))
    .filter((f) => /\.(html|webmanifest)$/.test(f))
    .map((f) => `public/${f}`),
];

// The brand ink and greys are slightly cool, so allow a small spread between channels.
const isGrey = (rgb) => Math.max(...rgb) - Math.min(...rgb) <= 32;

const channels = (hex) => {
  const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
};

for (const file of files)
  test(`${file} uses only black, white and grey`, () => {
    const text = readFileSync(new URL(file, root), "utf8");
    const coloured = [
      ...[...text.matchAll(/(?<!&)#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi)].filter((m) => !isGrey(channels(m[1]))),
      ...[...text.matchAll(/\brgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/gi)].filter((m) => !isGrey(m.slice(1, 4).map(Number))),
    ].map((m) => m[0]);
    assert.deepEqual(coloured, []);
  });
