// Runtime for config-added LLMs: one CustomProvider per registry entry, same failover/cool-down
// rules as GoogleRouter, and orderProviders() to line them up next to Google.
import { GoogleRouter, GoogleUnavailable, EXCLUDE, retryAfterMs } from "./google-ai.js";
import { callModel, listModels } from "./llm-adapters.js";
import { withTimeout } from "./deadline.js";
import { parseProviders, GOOGLE_PRIORITY } from "./llm-registry.js";

const LIST_TTL_MS = 6 * 3600_000;
const LIST_RETRY_MS = 60_000;
const ZERO_QUOTA = /limit:\s*0\b|check your plan and billing|insufficient[_ ]quota/i;

export class CustomProvider {
  /** @param {object} entry validated registry entry */
  constructor(entry, { env = process.env, fetchImpl = fetch, now = () => Date.now(), timeoutMs = 120_000 } = {}) {
    Object.assign(this, { entry, name: entry.name, kind: entry.kind, priority: entry.priority, env, fetchImpl, now, timeoutMs });
    this.key = entry.apiKeyEnv ? String(env[entry.apiKeyEnv] ?? "").trim() : "";
    this.cool = new Map();
    this.hostUntil = 0;
    this.listed = null;
    this.listedAt = -Infinity;
    if (entry.kind === "gemini") {
      // Only a list names a model to pin: "auto" is a string, and its first letter is not one.
      const pin = (name, list) => (Array.isArray(list) && list[0] ? { [name]: list[0] } : {});
      const pins = { ...pin("GEMINI_SMART_MODEL", entry.smart), ...pin("GEMINI_FAST_MODEL", entry.fast) };
      this.google = new GoogleRouter({ env: { GEMINI_API_KEY: this.key, ...pins }, fetchImpl, now, timeoutMs });
    }
  }
  /** A provider with a missing required key is absent (OpenAI-compatible local servers need none). */
  get available() {
    return this.kind === "openai" ? !this.entry.apiKeyEnv || Boolean(this.key) : Boolean(this.key);
  }
  async candidates(tier) {
    const e = this.entry;
    let want = tier === "fast" ? (e.fast?.length ? e.fast : e.smart) : e.smart;
    if (want === "auto" || !want?.length) {
      // An empty list (server still starting, a failed call) is asked for again soon, not in six hours.
      if (!this.listed || this.now() - this.listedAt > (this.listed.length ? LIST_TTL_MS : LIST_RETRY_MS)) {
        const found = (await listModels(this.kind, { baseUrl: e.baseUrl, key: this.key, headers: e.headers, fetchImpl: this.fetchImpl }).catch(() => [])).filter((id) => !EXCLUDE.test(id));
        // A failed refresh keeps the models that were listed before.
        if (found.length || !this.listed?.length) this.listed = found;
        this.listedAt = this.now();
      }
      want = this.listed;
    }
    return want;
  }
  /** OpenAI-style body in, OpenAI-style JSON out ({model,...}); throws GoogleUnavailable when nothing answered. */
  async chat(body, { tier = "smart", signal } = {}) {
    if (this.google) return this.google.chat(body, { tier, signal });
    if (this.now() < this.hostUntil) throw new GoogleUnavailable(`${this.name}: cooling down`, []);
    const tried = [];
    for (const model of await this.candidates(tier)) {
      if ((this.cool.get(model) ?? 0) > this.now()) continue;
      let r;
      try {
        r = await callModel(this.kind, { baseUrl: this.entry.baseUrl, key: this.key, headers: this.entry.headers, fetchImpl: this.fetchImpl, signal: withTimeout(signal, this.timeoutMs) }, body, model);
      } catch (err) {
        if (signal?.aborted) throw err;
        this.cool.set(model, this.now() + 60_000);
        tried.push(`${model}: ${err?.name || "network error"}`);
        continue;
      }
      if (r.ok) {
        const msg = r.json?.choices?.[0]?.message;
        if (msg && (msg.tool_calls?.length || String(msg.content ?? "").trim())) return r.json;
        this.cool.set(model, this.now() + 30_000);
        tried.push(`${model}: empty reply`);
        continue;
      }
      tried.push(`${model}: HTTP ${r.status}`);
      // Retry-After: delta-seconds or HTTP-date, capped at 1 h so a junk value cannot bench a model for years.
      const ms = r.status === 429 ? (ZERO_QUOTA.test(r.text) ? 24 * 3600_000 : retryAfterMs(r.headers?.get?.("retry-after"), this.now()) ?? 60_000)
        : r.status === 401 || r.status === 403 ? 10 * 60_000 : r.status === 404 ? 30 * 60_000 : r.status === 400 ? 5 * 60_000 : 60_000;
      this.cool.set(model, this.now() + ms);
      if (r.status === 401 || r.status === 403) break; // the key is wrong for the whole host
    }
    throw new GoogleUnavailable(`${this.name}: no model answered (${tried.join("; ") || "all cooling down"})`, tried);
  }
}

let shared;
/** Config-added providers, built once per process; one warning per bad entry. */
export function sharedCustom(env = process.env, { warn = (m) => console.warn(m), ...opts } = {}) {
  if (shared) return shared;
  const { entries, warnings } = parseProviders(env);
  warnings.forEach((w) => warn(`[llm-registry] skipped: ${w}`));
  shared = entries.map((e) => new CustomProvider(e, { env, ...opts })).filter((p) => {
    if (!p.available) warn(`[llm-registry] skipped: ${p.name}: env var ${p.entry.apiKeyEnv} is not set`);
    return p.available;
  });
  return shared;
}
export const resetSharedCustom = () => { shared = undefined; };

/**
 * Google (priority 10 unless overridden) plus config-added providers, in try order. Equal priorities
 * keep Google first, then file order. AI_PROVIDER_ORDER ("google,mistral") overrides; unnamed ones follow.
 */
export function orderProviders(google, customs = [], env = process.env) {
  const all = [...(google?.available ? [{ name: "google", priority: GOOGLE_PRIORITY, chat: (b, o) => google.chat(b, o) }] : []), ...customs];
  const sorted = all.map((p, i) => [p, i]).sort((a, b) => a[0].priority - b[0].priority || a[1] - b[1]).map(([p]) => p);
  const order = String(env.AI_PROVIDER_ORDER ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (!order.length) return sorted;
  const rank = (p) => { const i = order.indexOf(p.name.toLowerCase()); return i < 0 ? order.length : i; };
  return sorted.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([p]) => p);
}
