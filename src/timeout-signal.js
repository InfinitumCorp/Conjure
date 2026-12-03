// One abort signal for an outbound request: it fires when the caller aborts, or after `ms`,
// whichever comes first. A caller's signal must not switch the timeout off; a hung upstream
// would otherwise hold the request until somebody cancels it by hand.

/**
 * @param {number} ms  the longest the request may take
 * @param {AbortSignal} [signal]  the caller's signal, if any
 * @returns {AbortSignal}
 */
export function boundedSignal(ms, signal) {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * A positive whole number from an environment value, or `fallback`. A bad value (text, 0, a negative
 * number, NaN) must not reach a timer: AbortSignal.timeout(NaN) fires at once, and a concurrency of
 * NaN never lets a queued run start.
 * @param {unknown} value  the raw env string (or undefined)
 * @param {number} fallback
 * @returns {number}
 */
export function limitFromEnv(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
