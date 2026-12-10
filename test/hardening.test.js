// Requests that used to crash the server, or read files that are meant to stay private.
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawnServer } from "./helpers.mjs";

const json = { "content-type": "application/json" };

/** Sends a request line as written; fetch would normalize the path first. */
function raw(base, target) {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    let out = "";
    const sock = net.connect(Number(port), hostname, () => sock.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
    sock.on("data", (d) => (out += d));
    sock.on("end", () => resolve({ status: Number(out.split(" ")[1]), text: out }));
    sock.on("error", reject);
    sock.setTimeout(5000, () => sock.destroy(new Error("timed out")));
  });
}

describe("a bad request can't take the server down", () => {
  let s, tmp, built, space;
  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-hard-"));
    s = await spawnServer({ CONJURE_OUT: path.join(tmp, "out"), CONJURE_DATA: path.join(tmp, "data") });
    const r = await fetch(`${s.base}/api/conjure`, { method: "POST", headers: json, body: JSON.stringify({ intent: "a coin flipper" }) });
    const events = (await r.text()).split("\n\n").filter((c) => c.startsWith("data: ")).map((c) => JSON.parse(c.slice(6)));
    built = events.find((e) => e.type === "done").dir;
    space = (await (await fetch(`${s.base}/api/status`)).json()).previewBase.split("/").pop();
  });
  after(() => s?.stop());

  const alive = async () => assert.equal((await fetch(`${s.base}/healthz`)).status, 200);

  for (const target of ["//", "//[", "http://[", "//a:b"]) {
    test(`unparseable URL ${target} answers 400 on both ports`, async () => {
      assert.equal((await raw(s.base, target)).status, 400);
      assert.equal((await raw(s.preview, target)).status, 400);
      await alive();
    });
  }

  for (const body of ["null", "[]", "7", '"text"', "{"]) {
    test(`a body of ${body} answers 400 on every POST route`, async () => {
      for (const p of ["/api/conjure", "/api/refine", "/api/settings", "/api/admin/products", "/v1/predictions", "/v1/search"]) {
        const r = await fetch(`${s.base}${p}`, { method: "POST", headers: json, body });
        assert.equal(r.status, 400, p);
      }
      await alive();
    });
  }

  test("interviewing with a bad or oversized body answers 400", async () => {
    const made = await (await fetch(`${s.base}/v1/predictions`, { method: "POST", headers: json, body: JSON.stringify({ question: "will it rain?", rounds: 1, agents: 4 }) })).json();
    for (const body of ["null", JSON.stringify({ question: "x".repeat(20_000) })]) {
      const r = await fetch(`${s.base}/v1/predictions/${made.id}/interview`, { method: "POST", headers: json, body });
      assert.equal(r.status, 400);
    }
    await alive();
  });

  test("the preview serves the deliverable", async () => {
    assert.equal((await fetch(`${s.preview}/${space}/${built}/index.html`)).status, 200);
  });

  test("run records stay private however the path is spelled", async () => {
    const dir = `/${space}/${built}`;
    for (const target of [
      `${dir}/conjure.json`, `${dir}//conjure.json`, `${dir}/.%2Fconjure.json`, `${dir}/x%2F..%2Fconjure.json`,
      `${dir}/CONJURE.JSON`, `${dir}/conjure.json.`, `${dir}/conjure.json%20`, `${dir}/conjure.json::$DATA`,
      `${dir}/transcript.jsonl`, `${dir}//transcript.jsonl`, `${dir}/Transcript.jsonl`, `${dir}/transcript.jsonl%2F.`,
    ]) {
      const r = await raw(s.preview, target);
      assert.equal(r.status, 404, target);
      assert.doesNotMatch(r.text, /coin flipper/, target);
    }
  });
});
