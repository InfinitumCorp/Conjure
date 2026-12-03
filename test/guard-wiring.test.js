// The real server must wrap both of its listeners in guardRequests: a request that makes a
// handler throw is answered 500 and the process keeps serving. Without the wrapper, the
// rejection is unhandled and Node exits, which takes every other user down with it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import http from "node:http";
import net from "node:net";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The OS picks a free port, so parallel test files never race for the same number.
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function startServer(port, previewPort) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-guard-"));
  const child = spawn(process.execPath, ["src/server.js"], {
    cwd: root,
    env: {
      ...process.env,
      ANTHROPIC_API_KEY: "",
      CONJURE_MOCK: "1",
      PORT: String(port),
      PREVIEW_PORT: String(previewPort),
      CONJURE_OUT: out,
      CONJURE_DATA: path.join(out, "..", path.basename(out) + "-data"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
    if (i === 99) {
      child.kill();
      throw new Error(`server did not start:\n${log}`);
    }
  }
  return { base, child, exited, log: () => log, stop: () => child.kill() };
}

/** Sends a raw request target. Node's client refuses malformed paths, so this goes over a bare socket. */
function rawGet(port, target) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: target }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
  });
}

test("a request whose handler throws gets 500 and the server keeps serving", async () => {
  const port = await freePort();
  const srv = await startServer(port, await freePort());
  try {
    // "//[" is a protocol-relative target with an invalid host, so `new URL(req.url, base)`
    // throws inside the main request handler. The guard must turn that into a 500.
    const bad = await rawGet(port, "//[");
    assert.equal(bad.status, 500);
    assert.deepEqual(JSON.parse(bad.body), { error: "internal error" });
    assert.match(srv.log(), /request failed: GET \/\//);

    const after = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(after.status, 200, "the process must still be serving after the throw");
    assert.deepEqual(await after.json(), { ok: true });
    assert.equal(srv.child.exitCode, null, "the process must not have exited");
  } finally {
    srv.stop();
  }
});
