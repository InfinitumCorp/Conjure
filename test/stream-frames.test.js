// The Conjure page and the staff dashboard read server-sent events. One malformed frame must not end the
// display of a run or a search, so each JSON.parse on a frame is guarded. This test also compiles every
// inline script on the two pages, so a syntax slip in the page code fails the suite.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import vm from "node:vm";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => readFileSync(path.join(root, ...p), "utf8");

const index = read("public", "index.html");
const dashboard = read("public", "dashboard.html");

function inlineScripts(html) {
  const out = [];
  for (const m of html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
    if (/\ssrc\s*=/i.test(m[1] || "")) continue;
    out.push(m[2]);
  }
  return out;
}

describe("server-sent event frames on the browser pages", () => {
  test("the Conjure run stream skips a frame that is not JSON", () => {
    assert.match(index, /let e; try \{ e = JSON\.parse\(chunk\.slice\(6\)\); \} catch \{ continue; \}/);
    assert.doesNotMatch(index, /const e = JSON\.parse\(chunk\.slice\(6\)\);/);
  });

  test("the dashboard answer stream skips a frame that is not JSON", () => {
    assert.match(dashboard, /let ev; try \{ ev = JSON\.parse\(line\.slice\(6\)\); \} catch \{ continue; \}/);
    assert.doesNotMatch(dashboard, /const ev = JSON\.parse\(line\.slice\(6\)\);/);
  });

  test("the dashboard prediction feed skips a frame that is not JSON", () => {
    assert.match(dashboard, /let v; try \{ v = JSON\.parse\(ev\.data\); \} catch \{ return; \}/);
    assert.doesNotMatch(dashboard, /const v = JSON\.parse\(ev\.data\);/);
  });

  test("every inline script on both pages compiles", () => {
    for (const [name, html] of [["index.html", index], ["dashboard.html", dashboard]]) {
      const scripts = inlineScripts(html);
      assert.ok(scripts.length > 0, `${name} has inline scripts`);
      scripts.forEach((code, i) => {
        assert.doesNotThrow(() => new vm.Script(code, { filename: `${name}#${i}` }), `${name} inline script ${i}`);
      });
    }
  });
});
