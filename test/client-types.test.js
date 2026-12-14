// client/conjure.d.mts is written by hand: a TypeScript product only sees what it declares.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import * as client from "../client/conjure.mjs";
import { PredictionService, publicView } from "../src/predict/service.js";

const types = await fs.readFile(new URL("../client/conjure.d.mts", import.meta.url), "utf8");

/** The text between the braces that follow `start`. */
function braces(start) {
  const at = types.indexOf(start);
  assert.ok(at >= 0, `${start} is declared`);
  const open = types.indexOf("{", at + start.length - 1);
  let depth = 0;
  for (let i = open; i < types.length; i++) {
    if (types[i] === "{") depth++;
    else if (types[i] === "}" && --depth === 0) return types.slice(open + 1, i);
  }
  assert.fail(`${start} is not closed`);
}

test("every export of the client is declared", () => {
  for (const name of Object.keys(client)) {
    assert.match(types, new RegExp(`export declare (const|class|function) ${name}\\b`), name);
  }
});

test("every field of a forecast the server sends is declared", () => {
  const sent = publicView({ geo: { country: "RU", categories: [], route: "country:RU" }, sim: { personas: [] } });
  const declared = braces("interface LivePrediction {");
  for (const field of Object.keys(sent)) assert.match(declared, new RegExp(`\\b${field}\\??:`), field);
});

test("every field of the health answer is declared", () => {
  const declared = braces("health(signal?: AbortSignal): Promise<{");
  const fields = ["ok", "product", "live", "search", ...Object.keys(new PredictionService({ dir: "unused" }).stats())];
  for (const field of fields) assert.match(declared, new RegExp(`\\b${field}\\??:`), field);
});
