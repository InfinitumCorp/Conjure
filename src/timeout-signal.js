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
