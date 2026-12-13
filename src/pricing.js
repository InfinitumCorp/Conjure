// Per-million-token list prices (USD) for cost estimates. First-party Claude API
// rates; check current pricing before relying on these for billing.
// Cache writes (5-minute TTL) are billed at 1.25x the input rate.
const PRICES = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
};

export function emptyUsage() {
  return { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
}

export function addUsage(total, u) {
  if (!u) return total;
  for (const k of Object.keys(total)) total[k] += Number(u[k]) || 0;
  return total;
}

/** USD before rounding, or null when the model has no known price. */
function rawCost(model, usage) {
  // A reply may name the dated snapshot of a model listed here without the date.
  const id = String(model).replace(/-\d{8}$/, "");
  if (!Object.hasOwn(PRICES, id)) return null;
  const p = PRICES[id];
  return (
    (usage.input_tokens * p.input +
      usage.output_tokens * p.output +
      usage.cache_read_input_tokens * p.cacheRead +
      usage.cache_creation_input_tokens * p.input * 1.25) /
    1e6
  );
}

const round = (usd) => Math.round(usd * 10000) / 10000;

/** Returns an estimated cost in USD, or null when the model has no known price. */
export function estimateCost(model, usage) {
  const usd = rawCost(model, usage);
  return usd === null ? null : round(usd);
}

/**
 * The billable attempts behind one reply, as [{model, usage}]. With server-side fallback the
 * top-level usage covers only the attempt that answered; usage.iterations lists every one.
 * @param {object} msg            a provider reply
 * @param {string} requested      the model to assume when the reply does not name one
 */
export function attempts(msg, requested) {
  const list = msg.usage?.iterations?.length ? msg.usage.iterations : [msg.usage];
  return list.map((u) => ({ model: u?.model ?? msg.model ?? requested, usage: addUsage(emptyUsage(), u) }));
}

/**
 * Token totals and estimated cost of a run, each attempt at its own model's rate. The cost is
 * null when any attempt's model has no known price. A refused attempt the API does not charge
 * for is still counted, so the estimate errs high.
 */
export function totals(bill) {
  const usage = emptyUsage();
  let usd = 0;
  for (const a of bill) {
    addUsage(usage, a.usage);
    const cost = rawCost(a.model, a.usage);
    usd = usd === null || cost === null ? null : usd + cost;
  }
  return { usage, costUsd: usd === null ? null : round(usd) };
}
