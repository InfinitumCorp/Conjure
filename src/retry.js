// One short wait and another try for a model call that failed in a passing way. A forecast is
// dozens of calls, and without this a single rate limit or overload threw the whole run away.
import { RETRYABLE_STATUS, parseRetryAfter, retryDelayMs } from "./resilience.js";

const OVERLOADED = 529; // Anthropic
// A server asking for longer than this (a used-up daily allowance) is not worth waiting for.
const MAX_WAIT_MS = 30_000;

/**
 * Calls `send` (which returns a Response) up to `retries` more times while the answer is a
 * retryable status or the connection fails. Timeouts are not retried: they already took long.
 * A caller that gives up (`signal` aborts) is not kept waiting and no further request is sent:
 * the wait between tries ends at once and the abort reason is thrown.
 * @param {() => Promise<Response>} send
 * @param {{ retries?: number, baseMs?: number, signal?: AbortSignal }} [options]
 */
export async function sendWithRetry(send, { retries = 2, baseMs = 1000, signal } = {}) {
  for (let attempt = 0; ; attempt++) {
    let wait;
    try {
      const res = await send();
      if (attempt >= retries || !(RETRYABLE_STATUS.has(res.status) || res.status === OVERLOADED)) return res;
      const asked = parseRetryAfter(res.headers?.get?.("retry-after"));
      if (asked > MAX_WAIT_MS) return res;
      if (signal?.aborted) return res;
      wait = asked ?? retryDelayMs(attempt, { baseMs });
      discard(res);
    } catch (err) {
      // fetch reports a failed connection as a TypeError; anything else is not the network's fault.
      if (attempt >= retries || !(err instanceof TypeError) || signal?.aborted) throw err;
      wait = retryDelayMs(attempt, { baseMs });
    }
    await sleep(wait, signal);
  }
}

/** A response we are not going to read still holds its connection until its body is released. */
function discard(res) {
  try {
    res.body?.cancel?.().catch(() => {});
  } catch {
    // A locked or already-used body has nothing left to release.
  }
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
