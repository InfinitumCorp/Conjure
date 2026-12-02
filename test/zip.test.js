// Direct tests for the zero-dependency zip writer (src/zip.js). The deliverable download
// goes through createZip, so the archive layout is pinned here: local headers, central
// directory, end record, DOS timestamps, deflate-or-store choice and CRCs.
import { test } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { createZip } from "../src/zip.js";

/** Parse a zip buffer produced by createZip into its entries (central directory walk). */
function readZip(buf) {
  const eocd = buf.length - 22;
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50, "end-of-central-directory signature");
  const count = buf.readUInt16LE(eocd + 10);
  assert.equal(buf.readUInt16LE(eocd + 8), count, "entries on disk equals total entries");
  assert.equal(buf.readUInt32LE(eocd + 16) + buf.readUInt32LE(eocd + 12), eocd, "central directory ends at the end record");
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, "central directory signature");
    const method = buf.readUInt16LE(p + 10);
    const time = buf.readUInt16LE(p + 12);
    const date = buf.readUInt16LE(p + 14);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28);
    const off = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);

    // The matching local header must agree with the central entry.
    assert.equal(buf.readUInt32LE(off), 0x04034b50, `local header for ${name}`);
    assert.equal(buf.readUInt16LE(off + 8), method);
    assert.equal(buf.readUInt32LE(off + 14), crc);
    assert.equal(buf.readUInt32LE(off + 18), csize);
    const lname = buf.readUInt16LE(off + 26);
    assert.equal(buf.toString("utf8", off + 30, off + 30 + lname), name);
    const body = buf.subarray(off + 30 + lname, off + 30 + lname + csize);
    const data = method === 8 ? zlib.inflateRawSync(body) : body;
    assert.equal(data.length, usize, `size of ${name}`);
    assert.equal(zlib.crc32(data) >>> 0, crc, `crc of ${name}`);

    out.push({ name, method, time, date, data: data.toString("utf8") });
    p += 46 + nlen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return out;
}

test("createZip round-trips several entries with names, data and CRCs intact", () => {
  const entries = [
    { name: "app/index.html", data: "<!doctype html><title>hi</title>" },
    { name: "app/src/main.js", data: Buffer.from("console.log('ok');\n", "utf8") },
    { name: "app/empty.txt", data: "" },
  ];
  const back = readZip(createZip(entries));
  assert.deepEqual(
    back.map((e) => [e.name, e.data]),
    entries.map((e) => [e.name, Buffer.isBuffer(e.data) ? e.data.toString("utf8") : e.data]),
  );
});

test("compressible data is deflated; tiny data is stored", () => {
  const big = "function f(){return 1}\n".repeat(400);
  const back = readZip(createZip([
    { name: "big.js", data: big },
    { name: "tiny.txt", data: "x" },
  ]));
  const byName = Object.fromEntries(back.map((e) => [e.name, e]));
  assert.equal(byName["big.js"].method, 8, "repetitive text is deflated");
  assert.equal(byName["big.js"].data, big);
  assert.equal(byName["tiny.txt"].method, 0, "a one-byte file is stored, since deflate would be larger");
});

test("backslash paths are stored with forward slashes", () => {
  const back = readZip(createZip([{ name: "app\\css\\site.css", data: "a{}" }]));
  assert.equal(back[0].name, "app/css/site.css");
});

test("non-ASCII names are stored as UTF-8 with the UTF-8 flag set", () => {
  const name = "приложение/читай-меня.md";
  const buf = createZip([{ name, data: "ok" }]);
  assert.equal(buf.readUInt16LE(6) & 0x0800, 0x0800, "general purpose flag bit 11");
  assert.equal(readZip(buf)[0].name, name);
});

test("DOS timestamp packs the given local time (2-second resolution)", () => {
  const when = new Date(2026, 11, 3, 10, 20, 31); // 2026-12-03 10:20:31 local
  const [entry] = readZip(createZip([{ name: "a.txt", data: "a" }], when));
  const time = (10 << 11) | (20 << 5) | Math.floor(31 / 2);
  const date = ((2026 - 1980) << 9) | (12 << 5) | 3;
  assert.equal(entry.time, time);
  assert.equal(entry.date, date);
});

test("an empty archive is just the end record with zero entries", () => {
  const buf = createZip([]);
  assert.equal(buf.length, 22);
  assert.equal(buf.readUInt16LE(8), 0);
  assert.equal(readZip(buf).length, 0);
});
