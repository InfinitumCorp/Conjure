// A server with no sign-in must not answer a web page that points its own domain at 127.0.0.1.
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { isLocalName } from "../src/guard.js";
import { spawnServer } from "./helpers.mjs";

/** fetch won't let a caller choose the Host header; http.request will. */
function call(base, target, host, { method = "GET", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${target}`, { method, headers: { ...headers, host } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    });
    req.on("error", reject);
    req.end(body);
  });
}

test("IP addresses, localhost and declared names are local; other domains are not", () => {
  for (const host of [undefined, "localhost:4317", "LOCALHOST", "localhost.", "app.localhost", "127.0.0.1:4317", "10.0.2.2:4317", "[::1]:4317"]) {
    assert.equal(isLocalName(host), true, String(host));
  }
  for (const host of ["evil.example:4317", "localhost.evil.example", "127.0.0.1.evil.example", "evillocalhost", "a b"]) {
    assert.equal(isLocalName(host), false, host);
  }
  assert.equal(isLocalName("conjure.example:443", ["conjure.example"]), true);
});

describe("the open local server", () => {
  let s, tmp;
  before(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-host-"));
    s = await spawnServer({
      CONJURE_OUT: path.join(tmp, "out"), CONJURE_DATA: path.join(tmp, "data"),
      CONJURE_ACCESS_TOKEN: "", HOST: "127.0.0.1", CONJURE_PUBLIC_URL: "https://declared.example", CONJURE_FRONT_HOSTS: "",
    });
  });
  after(() => s?.stop());

  test("refuses reads and writes addressed to another domain", async () => {
    const host = "rebound.evil.example:4317";
    for (const target of ["/", "/api/history", "/api/status", "/v1/health"]) {
      assert.equal(await call(s.base, target, host), 403, target);
    }
    const headers = { "content-type": "application/json", origin: `http://${host}` };
    assert.equal(await call(s.base, "/api/settings", host, { method: "POST", headers, body: '{"geoRouting":true}' }), 403);
  });

  test("answers its own and the declared names", async () => {
    for (const host of ["localhost:4317", "127.0.0.1", "declared.example"]) {
      assert.equal(await call(s.base, "/api/status", host), 200, host);
    }
  });
});
