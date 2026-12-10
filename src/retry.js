// One short wait and another try for a model call that failed in a passing way. A forecast is
// dozens of calls, and without this a single rate limit or overload threw the whole run away.
import { RETRYABLE_STATUS, parseRetryAfter, retryDelayMs } from "./resilience.js";

const OVERLOADED = 529; // Anthropic
// A server asking for longer than this (a used-up daily allowance) is not worth waiting for.
const MAX_WAIT_MS = 30_000;

/**
 * Calls `send` (which returns a Response) up to `retries` more times while the answer is a
 * retryable status or the connection fails. Timeouts are not retried: they already took long.
 * @param {() => Promise<Response>} send
 */
export async function sendWithRetry(send, { retries = 2, baseMs = 1000 } = {}) {
  for (let attempt = 0; ; attempt++) {
    let wait;
    try {
      const res = await send();
      if (attempt >= retries || !(RETRYABLE_STATUS.has(res.status) || res.status === OVERLOADED)) return res;
      const asked = parseRetryAfter(res.headers?.get?.("retry-after"));
      if (asked > MAX_WAIT_MS) return res;
      wait = asked ?? retryDelayMs(attempt, { baseMs });
    } catch (err) {
      // fetch reports a failed connection as a TypeError; anything else is not the network's fault.
      if (attempt >= retries || !(err instanceof TypeError)) throw err;
      wait = retryDelayMs(attempt, { baseMs });
    }
    await new Promise((r) => setTimeout(r, wait));
  }
}
