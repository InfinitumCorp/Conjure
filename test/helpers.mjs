// Shared by the tests that run the real server in a child process.
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Generous: test files run in parallel, and a cold start on a busy machine takes many seconds.
const START_TIMEOUT_MS = 60_000;

/** A port nothing is listening on right now (fixed ranges collide between parallel test files). */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/**
 * Starts src/server.js in mock mode on free ports and waits until it answers.
 * A server that doesn't start is killed, so a failure never leaves the test run hanging.
 */
export async function spawnServer(env = {}, options = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await startOnce(env, options);
    } catch (err) {
      // Another test file can take a port between picking it and listening on it.
      if (attempt >= 3 || !err.message.includes("EADDRINUSE")) throw err;
    }
  }
}

// Lets a test deliver SIGTERM on every platform: Windows has no way to send one to a process.
const SIGNAL_RELAY = "data:text/javascript,process.on('message',(s)=>process.emit(s));process.channel.unref()";

async function startOnce(env, { signals = false }) {
  const port = await freePort();
  const previewPort = await freePort();
  const child = spawn(process.execPath, [...(signals ? ["--import", SIGNAL_RELAY] : []), "src/server.js"], {
    cwd: root,
    env: { ...process.env, ANTHROPIC_API_KEY: "", CONJURE_MOCK: "1", PORT: String(port), PREVIEW_PORT: String(previewPort), ...env },
    stdio: ["ignore", "pipe", "pipe", ...(signals ? ["ipc"] : [])],
  });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (child.exitCode === null && Date.now() < deadline) {
    try {
      // Both ports must be this child's own: another test's server may answer on a port we picked.
      if (log.includes("Conjure UI on") && log.includes("previews on") && (await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(2000) })).ok) {
        return { base, preview: `http://127.0.0.1:${previewPort}`, log: () => log, stop: () => child.kill(), child };
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  // Give the pipes a moment to deliver why it exited.
  if (child.exitCode !== null) await new Promise((r) => setTimeout(r, 100));
  child.kill();
  throw new Error(`server did not start:\n${log}`);
}
