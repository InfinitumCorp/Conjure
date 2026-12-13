// A build or change may be 4,000 characters in any language. Clients that escape non-ASCII text
// (Python's json.dumps by default) send six bytes for a Cyrillic letter, and the server must
// still read the whole request.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnServer } from "./helpers.mjs";

/** JSON with every non-ASCII character written as a \uXXXX escape. */
const escaped = (v) => JSON.stringify(v).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

test("a 4,000-character Russian intent and change are accepted when escaped", async (t) => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-long-"));
  const data = `${out}-data`;
  const s = await spawnServer({ CONJURE_OUT: out, CONJURE_DATA: data, CONJURE_ACCESS_TOKEN: "" });
  t.after(() => {
    s.stop();
    fs.rmSync(out, { recursive: true, force: true });
    fs.rmSync(data, { recursive: true, force: true });
  });
  const post = (route, body) => fetch(`${s.base}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: escaped(body) });
  const long = "сделай список дел ".repeat(300).slice(0, 4000);

  const built = await post("/api/conjure", { intent: long });
  const text = await built.text();
  assert.equal(built.status, 200, text);
  const done = text.split("\n\n").filter((c) => c.startsWith("data: ")).map((c) => JSON.parse(c.slice(6))).find((e) => e.type === "done");
  assert.ok(done, text.slice(-500));
  assert.equal(done.manifest.intent, long.trim());

  const changed = await post("/api/refine", { dir: done.dir, change: long });
  assert.equal(changed.status, 200, await changed.text());

  // One character more is still refused by the length rule, with its own message.
  const over = await post("/api/conjure", { intent: "я".repeat(4001) });
  assert.equal(over.status, 400);
  assert.match(await over.text(), /under 4000 chars/);
});
