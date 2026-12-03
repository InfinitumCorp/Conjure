// Add any LLM by configuration alone. AI_PROVIDERS_JSON (inline) and/or AI_PROVIDERS_FILE (a path)
// hold a JSON array of entries:
//   {"name":"mistral","kind":"openai","baseUrl":"https://api.mistral.ai/v1","apiKeyEnv":"MISTRAL_API_KEY",
//    "smart":["mistral-large-latest"],"fast":["mistral-small-latest"],"priority":20,"headers":{},"enabled":true}
// kind: "openai" (any OpenAI-compatible server), "anthropic" (Messages API), "gemini" (Google provider).
// smart/fast: a list tried in order, or "auto" (discover through GET /models). The key is read from the
// env var named by apiKeyEnv; an entry that embeds a literal key is rejected. A bad entry is skipped
// with one warning. Failover and cool-downs match google-ai.js; keys are never logged.
import fs from "node:fs";

export const GOOGLE_PRIORITY = 10;
const KINDS = new Set(["openai", "anthropic", "gemini"]);
const SECRET_FIELDS = /^(api[-_]?key|key|token|secret|password|authorization|bearer)$/i;
const SECRET_HEADERS = /^(authorization|x-api-key|api-key|x-goog-api-key|proxy-authorization)$/i;
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const LIKELY_KEY = /^(sk-|sk_|AIza|gsk_|xai-|pk-|Bearer\s)/i;

/** Validate one raw entry; returns {entry} or {error}. Never echoes a key value. */
export function validateEntry(raw, i = 0) {
  const label = `AI_PROVIDERS entry #${i + 1}${raw?.name ? ` (${String(raw.name).slice(0, 40)})` : ""}`;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: `${label}: not an object` };
  for (const k of Object.keys(raw)) if (SECRET_FIELDS.test(k)) return { error: `${label}: field "${k}" would hold a literal key; use apiKeyEnv (an env var name)` };
  for (const k of Object.keys(raw.headers ?? {})) if (SECRET_HEADERS.test(k)) return { error: `${label}: header "${k}" would hold a literal key; use apiKeyEnv` };
  if (!/^[a-z0-9][a-z0-9._-]{0,40}$/i.test(raw.name ?? "")) return { error: `${label}: "name" is required (letters, digits, . _ -)` };
  if (!KINDS.has(raw.kind)) return { error: `${label}: kind must be openai, anthropic or gemini` };
  if (raw.apiKeyEnv != null && (!ENV_NAME.test(raw.apiKeyEnv) || LIKELY_KEY.test(raw.apiKeyEnv))) return { error: `${label}: apiKeyEnv must be an env var NAME, not a key` };
  if (raw.kind !== "gemini" && !/^https?:\/\//i.test(raw.baseUrl ?? "")) return { error: `${label}: baseUrl must be an http(s) URL` };
  if (raw.kind !== "openai" && !raw.apiKeyEnv) return { error: `${label}: ${raw.kind} needs apiKeyEnv` };
  const list = (v) => (v === "auto" ? "auto" : Array.isArray(v) ? v.map(String).filter(Boolean) : v == null ? [] : null);
  const smart = list(raw.smart), fast = list(raw.fast);
  if (smart === null || fast === null) return { error: `${label}: smart/fast must be a list of model ids or "auto"` };
  const priority = raw.priority == null ? 50 : Number(raw.priority);
  if (!Number.isFinite(priority)) return { error: `${label}: priority must be a number` };
  const headers = Object.fromEntries(Object.entries(raw.headers ?? {}).map(([k, v]) => [k, String(v)]));
  return { entry: { name: raw.name, kind: raw.kind, baseUrl: raw.baseUrl, apiKeyEnv: raw.apiKeyEnv, smart: smart.length || smart === "auto" ? smart : "auto", fast, priority, headers, enabled: raw.enabled !== false } };
}

/** @returns {{entries: object[], warnings: string[]}} valid entries only, in file order */
export function parseProviders(env = process.env, { readFile = (p) => fs.readFileSync(p, "utf8") } = {}) {
  const warnings = [];
  const raws = [];
  const load = (label, text) => {
    try {
      const arr = JSON.parse(text);
      if (!Array.isArray(arr)) throw new Error("expected a JSON array");
      raws.push(...arr);
    } catch (e) {
      warnings.push(`${label}: ${e.message}`);
    }
  };
  if (env.AI_PROVIDERS_JSON?.trim()) load("AI_PROVIDERS_JSON", env.AI_PROVIDERS_JSON);
  if (env.AI_PROVIDERS_FILE?.trim()) {
    let text = null;
    try { text = readFile(env.AI_PROVIDERS_FILE.trim()); } catch (e) { warnings.push(`AI_PROVIDERS_FILE: cannot read (${e.code || "error"})`); }
    if (text != null) load("AI_PROVIDERS_FILE", text);
  }
  const entries = [];
  const seen = new Set();
  raws.forEach((raw, i) => {
    const { entry, error } = validateEntry(raw, i);
    if (error) return warnings.push(error);
    if (seen.has(entry.name.toLowerCase())) return warnings.push(`AI_PROVIDERS entry "${entry.name}": duplicate name, skipped`);
    seen.add(entry.name.toLowerCase());
    if (entry.enabled) entries.push(entry);
  });
  return { entries, warnings };
}
