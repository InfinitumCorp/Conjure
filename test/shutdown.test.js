// Stopping the server ends runs cleanly instead of cutting them off mid-write.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnServer } from "./helpers.mjs";

test("SIGTERM cancels a running build, says why, and exits", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-stop-"));
  const s = await spawnServer(
    { CONJURE_OUT: path.join(dir, "out"), CONJURE_DATA: path.join(dir, "data"), CONJURE_MOCK_DELAY: "60000", CONJURE_ACCESS_TOKEN: "" },
    { signals: true },
  );
  t.after(async () => {
    s.stop();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const exited = new Promise((r) => s.child.once("exit", (code) => r(code)));
  const res = await fetch(`${s.base}/api/conjure`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ intent: "a click counter" }) });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let text = dec.decode((await reader.read()).value, { stream: true });
  s.child.send("SIGTERM");
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
  }
  assert.match(text, /server is restarting/);
  assert.equal(await exited, 0);
});
