// Direct tests for the JSON body reader (src/body.js). Every POST route parses its body with it.
// The regression covered here: chunks were decoded one by one, so a multi-byte character split
// across two network chunks came out as replacement characters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { readJson, BodyTooLarge } from "../src/body.js";

/** A request-like stream that yields the given byte pieces in order. */
const streamOf = (...pieces) => Readable.from(pieces.map((p) => (typeof p === "string" ? Buffer.from(p, "utf8") : p)));

test("a multi-byte character split across two chunks is decoded intact", async () => {
  const bytes = Buffer.from(JSON.stringify({ intent: "Таймер Помодоро" }), "utf8");
  // Cut inside the two-byte "Т" so each chunk alone is invalid UTF-8.
  const cut = bytes.indexOf(Buffer.from("Т", "utf8")) + 1;
  const body = await readJson(streamOf(bytes.subarray(0, cut), bytes.subarray(cut)));
  assert.equal(body.intent, "Таймер Помодоро");
});

test("every byte split, including inside 4-byte emoji, decodes intact", async () => {
  const text = JSON.stringify({ intent: "café 🍅 пицца" });
  const bytes = Buffer.from(text, "utf8");
  for (let cut = 1; cut < bytes.length; cut++) {
    const body = await readJson(streamOf(bytes.subarray(0, cut), bytes.subarray(cut)));
    assert.equal(body.intent, "café 🍅 пицца", `split at byte ${cut}`);
  }
});

test("string chunks are accepted and encoded as UTF-8", async () => {
  const body = await readJson(streamOf(`{"intent":"`, `пицца"}`));
  assert.equal(body.intent, "пицца");
});

test("the limit counts bytes, so a multi-byte body over the limit is refused", async () => {
  // 3000 Cyrillic letters are 3000 characters but 6000 bytes: under 16 KiB in characters, over it in bytes.
  const big = JSON.stringify({ intent: "я".repeat(3000) });
  assert.ok(big.length < 16 * 1024);
  await assert.rejects(readJson(streamOf(big), 4 * 1024), /body too large/);
  await assert.rejects(readJson(streamOf(big), 4 * 1024), (err) => err instanceof BodyTooLarge && err.status === 413);
  // The same body is accepted when the limit covers its bytes.
  const ok = await readJson(streamOf(big), 16 * 1024);
  assert.equal(ok.intent.length, 3000);
});

test("a body that stops at the limit is refused no matter how it is chunked", async () => {
  const chunks = Array.from({ length: 10 }, () => "x".repeat(10));
  await assert.rejects(readJson(streamOf(...chunks), 50), /body too large/);
});

test("invalid JSON still throws, so routes can answer 400", async () => {
  await assert.rejects(readJson(streamOf("{not json")), SyntaxError);
});

test("an empty body throws rather than returning a value", async () => {
  await assert.rejects(readJson(streamOf("")), SyntaxError);
});

test("a JSON null body throws a SyntaxError, so a route answers 400 instead of crashing on a field read", async () => {
  await assert.rejects(readJson(streamOf("null")), SyntaxError);
  assert.equal((await readJson(streamOf("[]"))).length, 0);
  assert.equal((await readJson(streamOf("0"))), 0);
});
