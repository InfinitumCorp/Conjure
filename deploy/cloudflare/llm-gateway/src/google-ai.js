// Google Gemini API free tier (Google AI Studio key, NOT Vertex, never paid) as the FIRST model
// provider. The key (GEMINI_API_KEY or GOOGLE_API_KEY) belongs to an AI Studio project on
// theinfinitumcorp@gmail.com; it lives only in server env / Worker secrets, never in clients.
//
// "auto/best": the model is never hard-coded. The model list is fetched (cached ~6 h) and ranked:
//   smart ("best"): gemini-4-*, newest Flash (stable first), newest Pro, gemma-4-31b-it, Flash-Lite, small Gemma
//   fast  ("auto"): newest Flash-Lite (stable first), small Gemma, big Gemma, then newest Flash
// The free tier has no Pro quota (429 limit 0 -> cooled 24 h); Flash 503 "high demand" -> cooled 60 s.
// A failing model (429, 403, 404, 5xx, timeout, ...) is cooled down and the next ranked model is
// tried; when all fail, GoogleUnavailable is thrown so the caller falls through to its other providers.
// A geo-block (400 "User location is not supported", e.g. Russia) cools the whole host for 1 hour.
// Identical copy lives in deploy/cloudflare/llm-gateway/src/google-ai.js (checked by a test).
//
// Privacy: the free tier lets Google use prompts to improve its products. Never send end-to-end
// encrypted content or keys through here.

export const GOOGLE_BASE = "https://generativelanguage.googleapis.com/v1beta";
export const STATIC_FALLBACK = ["gemini-flash-latest", "gemini-flash-lite-latest"];
const LIST_TTL_MS = 6 * 3600_000;
const LIST_RETRY_MS = 5 * 60_000;
const HOST_GEO_MS = 3600_000;

// Models that list but can never answer a chat turn (live-tested): speech, image, music, agents, embeddings...
export const EXCLUDE = /embed|tts|image|imagen|nano-banana|lyria|omni|transcribe|robotics|computer-use|antigravity|deep-research|customtools|live|audio|aqa|veo|learnlm|tuning|vision-only/i;

// Cool-down lengths. A zero-quota 429 means the free tier has no quota for that model at all (Pro).
const COOL_QUOTA_ZERO_MS = 24 * 3600_000;
const COOL_BUSY_MS = 60_000;
const COOL_RETRY_AFTER_MAX_MS = 3600_000; // a hostile or buggy Retry-After must not bench a model for days

/** Retry-After (delta-seconds or HTTP-date) in ms, capped at one hour; null when absent or unusable. */
export function retryAfterMs(value, now = Date.now()) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  let ms = null;
  if (/^\d+(\.\d+)?$/.test(raw)) ms = Number(raw) * 1000;
  else {
    const at = Date.parse(raw);
    if (Number.isFinite(at)) ms = at - now;
  }
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return Math.min(ms, COOL_RETRY_AFTER_MAX_MS);
}
const ZERO_QUOTA = /limit:\s*0\b|"?quotaValue"?\s*[:=]\s*"?0"?(?![\d.])|check your plan and billing/i;

export class GoogleUnavailable extends Error {
  constructor(message, tried = []) {
    super(message);
    this.name = "GoogleUnavailable";
    this.tried = tried;
  }
}

/** The API key from env, or "" (then the provider is absent). */
export const googleKey = (env = {}) => String(env.GEMINI_API_KEY || env.GOOGLE_API_KEY || "").trim();

const stripPrefix = (id) => String(id).replace(/^models\//, "");

/** Family + version + size parsed from an id, or null when not a chat-capable text model we rank. */
function describe(id) {
  const v = (re) => {
    const m = id.match(re);
    return m ? Number(m[1]) : 0;
  };
  let family;
  if (/^gemini-/.test(id)) {
    // Gemini 4 models are gemini-4-<element> (argon, carbon, hydrogen, neon): no pro/flash word.
    family = /flash-lite/.test(id) ? "flashlite" : /flash/.test(id) ? "flash" : /pro/.test(id) ? "pro" : /^gemini-4-[a-z]+$/.test(id) ? "gemini4" : null;
  } else if (/^gemma-/.test(id)) family = "gemma";
  if (!family) return null;
  const latest = /-latest$/.test(id);
  const version = latest ? 0 : v(/^(?:gemini|gemma)-(\d+(?:\.\d+)?)/);
  const size = v(/(\d+(?:\.\d+)?)b(?:-|$)/);
  const stable = !/preview|exp|-\d{2}-\d{2,4}|thinking/.test(id);
  return { id, family, version, size, stable };
}

const byNewest = (a, b) => b.stable - a.stable || b.version - a.version || b.size - a.size || (a.id < b.id ? -1 : 1);

/** @param {{name:string, supportedGenerationMethods?:string[]}[]} models raw /models entries */
export function rankModels(models) {
  const fams = { gemini4: [], pro: [], flash: [], flashlite: [], gemma: [] };
  for (const m of models ?? []) {
    const id = stripPrefix(m?.name ?? m?.id ?? m ?? "");
    const methods = m?.supportedGenerationMethods;
    if (Array.isArray(methods) && !methods.includes("generateContent")) continue;
    if (!id || EXCLUDE.test(id)) continue;
    const d = describe(id);
    if (d) fams[d.family].push(d);
  }
  for (const k of Object.keys(fams)) fams[k].sort(byNewest);
  const ids = (...ks) => [...new Set(ks.flatMap((k) => fams[k].map((d) => d.id)))];
  const gemma = fams.gemma.map((d) => d.id); // newest version first, biggest first
  // Fast order wants the small Gemma first: newest version, then smallest size.
  const gemmaSmallFirst = [...fams.gemma].sort((a, b) => b.version - a.version || a.size - b.size || (a.id < b.id ? -1 : 1)).map((d) => d.id);
  const uniq = (a) => [...new Set(a)];
  return {
    // best: Gemini 4, Flash, Pro, biggest Gemma, Flash-Lite, then the other Gemma
    smart: uniq([...ids("gemini4", "flash", "pro"), ...gemma.slice(0, 1), ...ids("flashlite"), ...gemma.slice(1)]),
    // auto: Flash-Lite, small Gemma first, big Gemma, then Flash
    fast: uniq([...ids("flashlite"), ...gemmaSmallFirst, ...ids("flash")]),
  };
}

/** Drops one leading <thought>..</thought> / <think>..</think> block (Gemma 4 opens every reply with one). */
export const stripThought = (text) => String(text ?? "").replace(/^\s*<(thought|think)>[\s\S]*?<\/\1>\s*/i, "");

/** Streaming version: feed deltas to push(); text is held back until the closing tag (or proven absent). */
export class ThoughtStripper {
  constructor() {
    this.buf = "";
    this.done = false;
  }
  push(delta) {
    if (this.done) return delta;
    this.buf += delta;
    const lead = this.buf.replace(/^\s+/, "");
    const open = lead.match(/^<(thought|think)>/i);
    if (!open) {
      // Could still become an opening tag: wait while the buffer is a prefix of one.
      const l = lead.toLowerCase();
      if (l && ("<thought>".startsWith(l) || "<think>".startsWith(l))) return "";
      this.done = true;
      return this.take();
    }
    const close = this.buf.search(new RegExp(`</${open[1]}>`, "i"));
    if (close < 0) return "";
    this.done = true;
    this.buf = this.buf.slice(close + open[1].length + 3).replace(/^\s+/, "");
    return this.take();
  }
  take() {
    const out = this.buf;
    this.buf = "";
    return out;
  }
  /** Call at end of stream: whatever is still buffered (an unterminated block is dropped). */
  end() {
    if (this.done) return "";
    this.done = true;
    return /^\s*<(thought|think)>/i.test(this.buf) ? "" : this.take();
  }
}

const sleepless = () => Date.now();

export class GoogleRouter {
  /** @param {{env?: Record<string,string|undefined>, fetchImpl?: typeof fetch, now?: () => number, timeoutMs?: number}} [o] */
  constructor({ env = {}, fetchImpl = fetch, now = sleepless, timeoutMs = 60_000 } = {}) {
    this.env = env;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.cool = new Map(); // model id -> until
    this.hostUntil = 0;
    this.ranked = null;
    this.listed = null; // the last ranking that came from Google's own list
    this.rankedAt = -Infinity;
    this.rankedTtl = LIST_TTL_MS;
  }

  get key() {
    return googleKey(this.env);
  }
  get available() {
    return Boolean(this.key);
  }

  async ranking() {
    if (this.ranked && this.now() - this.rankedAt < this.rankedTtl) return this.ranked;
    let ranked = null;
    try {
      const res = await this.fetchImpl(`${GOOGLE_BASE}/models?pageSize=1000`, {
        headers: { "x-goog-api-key": this.key },
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const out = await res.json();
        const r = rankModels(out?.models ?? []);
        if (r.smart.length || r.fast.length) ranked = r;
      } else if (res.status === 400) {
        const t = await res.text().catch(() => "");
        if (/location is not supported/i.test(t)) this.hostUntil = this.now() + HOST_GEO_MS;
      } else {
        await res.body?.cancel?.().catch(() => {}); // release the socket
      }
    } catch { /* list call failed: fall back below */ }
    if (ranked) {
      this.rankedTtl = LIST_TTL_MS;
      this.listed = ranked;
    } else if (this.listed) {
      ranked = this.listed; // a failed refresh keeps the models that were listed before
      this.rankedTtl = LIST_RETRY_MS;
    } else {
      let list = null;
      try {
        const parsed = JSON.parse(this.env.GEMINI_MODELS_JSON || "null");
        if (Array.isArray(parsed) && parsed.length) list = parsed.map(String);
      } catch {}
      list ??= STATIC_FALLBACK;
      ranked = { smart: list, fast: list };
      this.rankedTtl = LIST_RETRY_MS; // retry the list call soon
    }
    this.ranked = ranked;
    this.rankedAt = this.now();
    return ranked;
  }

  /** Candidate model ids for a tier, pins first. */
  async candidates(tier) {
    const r = await this.ranking();
    const pin = String((tier === "fast" ? this.env.GEMINI_FAST_MODEL : this.env.GEMINI_SMART_MODEL) || "").trim();
    return [...new Set([...(pin ? [stripPrefix(pin)] : []), ...(tier === "fast" ? r.fast : r.smart)])];
  }

  coolDown(model, ms) {
    this.cool.set(model, this.now() + ms);
  }

  /**
   * One OpenAI-style chat completion body in, OpenAI-style JSON out ({model, ...}).
   * Throws GoogleUnavailable when nothing answered, so the caller can fail over.
   */
  async chat(body, { tier = "smart", signal } = {}) {
    if (!this.available) throw new GoogleUnavailable("Google AI is not configured");
    if (this.now() < this.hostUntil) throw new GoogleUnavailable("Google AI is cooling down (not available from this location)");
    const tried = [];
    for (const model of await this.candidates(tier)) {
      if (signal?.aborted) throw signal.reason ?? new Error("aborted");
      if (this.now() < this.hostUntil) break;
      if ((this.cool.get(model) ?? 0) > this.now()) continue;
      let res;
      try {
        res = await this.fetchImpl(`${GOOGLE_BASE}/openai/chat/completions`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${this.key}` },
          body: JSON.stringify({ ...body, model }),
          signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs),
        });
      } catch (err) {
        if (signal?.aborted) throw err;
        tried.push(`${model}: ${err?.name === "TimeoutError" ? "timed out" : "unreachable"}`);
        this.coolDown(model, 30_000);
        continue;
      }
      if (res.ok) {
        const out = await res.json().catch(() => null);
        const msg = out?.choices?.[0]?.message;
        if (msg && typeof msg.content === "string") msg.content = stripThought(msg.content); // Gemma 4 thinks out loud first
        if (msg && (msg.tool_calls?.length || (typeof msg.content === "string" && msg.content.trim()))) return { ...out, model };
        tried.push(`${model}: empty reply`);
        this.coolDown(model, 30_000);
        continue;
      }
      const text = await res.text().catch(() => "");
      tried.push(`${model}: ${res.status}`);
      if (res.status === 400 && /location is not supported/i.test(text)) {
        this.hostUntil = this.now() + HOST_GEO_MS; // geo-block: do not retry (or route around it)
        break;
      }
      if (res.status === 429) {
        // Zero quota (the free tier has no Pro): not coming back today. Otherwise honour Retry-After (capped).
        const ms = ZERO_QUOTA.test(text) ? COOL_QUOTA_ZERO_MS : retryAfterMs(res.headers?.get?.("retry-after")) ?? COOL_BUSY_MS;
        this.coolDown(model, ms);
      } else if (res.status === 503) this.coolDown(model, COOL_BUSY_MS); // "high demand": move on, try again in a minute
      else if (res.status === 403 || res.status === 404) this.coolDown(model, 30 * 60_000);
      else if (res.status === 401) this.coolDown(model, 10 * 60_000);
      else if (res.status === 400) this.coolDown(model, 5 * 60_000);
      else this.coolDown(model, 30_000);
    }
    throw new GoogleUnavailable(`No Google free model available (${tried.join("; ") || "all cooling down"})`, tried);
  }
}

let shared;
/** One router per process, so cooldowns are shared by every caller. null when no key is set. */
export function sharedGoogle(env = process.env) {
  if (!googleKey(env)) return null;
  shared ??= new GoogleRouter({ env });
  return shared;
}
/** For tests. */
export const resetSharedGoogle = () => { shared = undefined; };
