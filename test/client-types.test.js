// @conjure client typings: client/conjure.d.mts must declare everything conjure.mjs exports and
// every method the client returns, so products that type-check against it don't drift from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as client from "../client/conjure.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const dts = fs.readFileSync(path.resolve(here, "../client/conjure.d.mts"), "utf8");

// Names declared at top level in the typings (declare const/function/class, interface, type).
const declared = new Set([...dts.matchAll(/^export (?:declare )?(?:const|function|class|interface|type) (\w+)/gm)].map((m) => m[1]));

// Body of a named interface or type literal, so method checks stay inside the right block.
function block(name) {
  const start = dts.indexOf(`export interface ${name} {`);
  assert.notEqual(start, -1, `${name} is declared`);
  return dts.slice(start, dts.indexOf("\n}", start));
}

test("every runtime export is declared in conjure.d.mts", () => {
  const missing = Object.keys(client).filter((name) => !declared.has(name));
  assert.deepEqual(missing, []);
});

test("every method of the client is declared on ConjureClient", () => {
  const api = client.createConjure({ url: "http://conjure.test", key: "cjp_test_key" });
  const body = block("ConjureClient");
  const missing = Object.keys(api).filter((name) => !new RegExp(`^\\s+${name}\\(`, "m").test(body));
  assert.deepEqual(missing, []);
});

test("clientIp is typed wherever the client accepts it", () => {
  assert.match(block("PredictOptions"), /clientIp\?: string/);
  assert.match(block("ConjureClient"), /handleMention\([^)]*clientIp\?: string/);
});
