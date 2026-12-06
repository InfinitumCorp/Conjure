#!/usr/bin/env node
// Copies the Conjure prediction engine from Infinitum Nexus (the source of truth) into
// src/predict/vendor/, so the hosted service runs exactly the code products import.
// The engine and its agent loop now sit on top of @infinitum/ai in Nexus; here that one
// import is pointed at vendor/ai.ts — a hand-maintained, minimal stand-in (types plus an
// error class), because this service deliberately runs no second provider stack: models are
// wired through src/predict/anthropic.mjs instead. claudeComplete moved there with it.
//   node scripts/sync-nexus.mjs [path-to-infinitum-nexus]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nexus = path.resolve(process.argv[2] || path.join(root, "..", "github", "infinitum-nexus"));
const out = path.join(root, "src", "predict", "vendor");
const files = [
  [
    "packages/conjure/src/conjure.ts",
    "conjure.ts",
    (s) => s.replace(`from "@infinitum/scalus"`, `from "./llm.ts"`).replace(`from "@infinitum/ai"`, `from "./ai.ts"`),
  ],
  ["packages/scalus/src/llm.ts", "llm.ts", (s) => s.replace(`from "@infinitum/ai"`, `from "./ai.ts"`)],
];

fs.mkdirSync(out, { recursive: true });
let commit = "unknown";
try {
  commit = execFileSync("git", ["-C", nexus, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
} catch {}
for (const [from, to, fix] of files) {
  const src = fs.readFileSync(path.join(nexus, from), "utf8");
  const text = fix(src);
  if (/from\s+"@infinitum\//.test(text)) throw new Error(`${to} still imports a workspace module after the sync fix; update sync-nexus.mjs`);
  if (!text.includes('from "./ai.ts"') && !text.includes('from "./llm.ts"')) throw new Error(`${to} lost its expected local imports during the sync fix`);
  fs.writeFileSync(path.join(out, to), `// Synced from infinitum-nexus ${from} @ ${commit}. Do not edit here; edit Nexus and re-run scripts/sync-nexus.mjs.\n${text}`);
}
fs.writeFileSync(path.join(out, "SOURCE.json"), JSON.stringify({ repo: "InfinitumCorp/infinitum-nexus", commit, files: files.map((f) => f[0]), shim: ["ai.ts (hand-maintained; see file header)"] }, null, 2) + "\n");
console.log(`synced ${files.length} files from infinitum-nexus @ ${commit}`);
