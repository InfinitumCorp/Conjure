import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { createZip } from "../src/zip.js";

function readZip(buf) {
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const lho = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nlen).toString("utf8");
    const lnlen = buf.readUInt16LE(lho + 26);
    const body = buf.subarray(lho + 30 + lnlen, lho + 30 + lnlen + csize);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    assert.equal(zlib.crc32(data) >>> 0, crc);
    out[name] = data.toString("utf8");
    p += 46 + nlen;
  }
  return out;
}

test("zip round-trips unicode names, empty files and backslash paths", () => {
  const z = createZip([
    { name: "app/héllo wörld.txt", data: "привет ".repeat(50) },
    { name: ["app", "sub", "empty.txt"].join(String.fromCharCode(92)), data: "" },
    { name: "app/tiny.bin", data: Buffer.from([1]) },
  ]);
  const r = readZip(z);
  assert.equal(r["app/héllo wörld.txt"], "привет ".repeat(50));
  assert.equal(r["app/sub/empty.txt"], "");
  assert.equal(r["app/tiny.bin"], "\u0001");
});

test("zip survives out-of-range or invalid dates", () => {
  for (const d of [new Date(1970, 0, 1), new Date("nope"), new Date(2200, 0, 1)]) {
    const z = createZip([{ name: "a.txt", data: "x" }], d);
    assert.equal(readZip(z)["a.txt"], "x");
    assert.ok(z.readUInt16LE(12) >= 0);
  }
});
