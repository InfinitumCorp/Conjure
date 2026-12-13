// Open-source models for prediction runs through any OpenAI-compatible server:
// Ollama, llama.cpp, vLLM, LocalAI, or a hosted open-model API.
// The vendored engine speaks the Anthropic Messages format; this file translates both ways,
// so the engine stays a clean copy of Nexus.

import { parseJson } from "./vendor/conjure.ts";
import { authHeaders } from "../llm-auth.js";
import { sendWithRetry } from "../retry.js";
import { withTimeout } from "../deadline.js";
import { sharedGoogle, GoogleUnavailable } from "../google-ai.js";
import { sharedCustom, orderProviders } from "../llm-custom.js";
import { toAnthropic, fromAnthropic } from "../llm-adapters.js";
import { redactMessages } from "../resilience.js";

const TIMEOUT_MS = Number(process.env.CONJURE_LLM_TIMEOUT_MS || 600_000);
// "none" turns thinking off on reasoning models (qwen3, gpt-oss) so the token budget goes to the answer.
const REASONING = process.env.CONJURE_LLM_REASONING || "";
// With thinking on, the model reasons before it answers and that reasoning counts against
// max_tokens, so each call gets this much extra room on top of its answer budget.
const THINKING = Boolean(REASONING) && REASONING !== "none";
const THINK_TOKENS = Math.max(0, Number(process.env.CONJURE_LLM_THINK_TOKENS ?? 4096) || 0);
/** max_tokens for a call: the answer budget, plus the thinking budget when thinking is on. */
export const withThinking = (maxTokens, thinking = THINKING, extra = THINK_TOKENS) =>
  typeof maxTokens === "number" && thinking ? maxTokens + extra : maxTokens;
// A Cloudflare Access service token, when the model gateway sits behind Access.
// Yandex Cloud AI Studio (Conjure Russia) also needs the folder ID, sent as OpenAI-Project.
const ACCESS = {
  ...(process.env.CONJURE_LLM_ACCESS_ID && process.env.CONJURE_LLM_ACCESS_SECRET
    ? { "cf-access-client-id": process.env.CONJURE_LLM_ACCESS_ID, "cf-access-client-secret": process.env.CONJURE_LLM_ACCESS_SECRET }
    : {}),
  ...(process.env.CONJURE_LLM_PROJECT ? { "openai-project": process.env.CONJURE_LLM_PROJECT } : {}),
};

/** Some servers inline the model's thinking; the engine only wants the answer. */
const answer = (text) => String(text ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();

/** The model server's own error message, so a used-up free allowance reads as such. */
async function failure(res) {
  const body = await res.json().catch(() => null);
  const message = body?.error?.message || `Model server error ${res.status}`;
  return Object.assign(new Error(message), { status: res.status });
}

const asResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Claude through the Messages API, speaking chat completions like every other server here. */
async function claudeChat({ apiKey, model }, body, { fetchImpl, signal, retryBaseMs }) {
  const res = await sendWithRetry(() => fetchImpl("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify(toAnthropic(body, model)),
    signal: withTimeout(signal, TIMEOUT_MS),
  }), { baseMs: retryBaseMs, signal });
  return res.ok ? asResponse(fromAnthropic(await res.json(), model)) : res;
}

async function chat({ baseUrl, model, apiKey, fetchImpl = fetch, google, custom, claude, tier = "fast", retryBaseMs }, body, signal) {
  // Google's Gemini free tier (when GEMINI_API_KEY is set) and added LLMs go first, by priority.
  // The configured server is the fallback, or Claude when there is no server.
  const chain = orderProviders(
    google === undefined ? sharedGoogle(process.env) : google,
    custom === undefined ? sharedCustom(process.env) : custom,
    process.env,
  );
  if (chain.length) {
    // Credentials pasted into a product's notes don't go to these services (the same as for builds).
    const safe = process.env.CONJURE_OPEN_WEIGHTS_REDACT === "off" ? body : { ...body, messages: redactMessages(body.messages).messages };
    let last;
    for (const p of chain) {
      try {
        const reasoning = p.name === "google" && REASONING ? { reasoning_effort: REASONING } : {};
        return asResponse(await p.chat({ ...reasoning, ...safe }, { tier, signal }));
      } catch (err) {
        if (!(err instanceof GoogleUnavailable)) throw err;
        last = err;
      }
    }
    if (!baseUrl && !claude) return asResponse({ error: { message: last.message } }, 503);
  }
  if (!baseUrl && claude) return claudeChat(claude, body, { fetchImpl, signal, retryBaseMs });
  const headers = { "content-type": "application/json", ...(await authHeaders(apiKey)), ...ACCESS };
  return sendWithRetry(() => fetchImpl(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({ model, ...(REASONING ? { reasoning_effort: REASONING } : {}), ...body, max_tokens: withThinking(body.max_tokens) }),
    signal: withTimeout(signal, TIMEOUT_MS),
  }), { baseMs: retryBaseMs, signal });
}

const JSON_RETRIES = 2;

/** Today's free model allowance from the conjure-llm gateway ({day, used, limit, remaining}), or null. */
export async function modelUsage({ baseUrl = (process.env.CONJURE_LLM_URL || "").replace(/\/+$/, ""), apiKey = process.env.CONJURE_LLM_KEY || "", fetchImpl = fetch } = {}) {
  if (!baseUrl) return null;
  try {
    const res = await fetchImpl(`${baseUrl}/usage`, {
      headers: { ...(await authHeaders(apiKey)), ...ACCESS },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      // Nothing is read from a refusal; release the connection instead of leaving the body pending.
      try { await res.body?.cancel(); } catch { /* already closed */ }
      return null;
    }
    const u = await res.json();
    return typeof u?.used === "number" && typeof u?.limit === "number" ? u : null;
  } catch {
    return null;
  }
}

/** One-shot text completion, the shape the simulation steps use. */
export function openaiComplete(cfg) {
  return async (system, user, opts) => {
    const messages = [{ role: "system", content: system }, { role: "user", content: user }];
    // Steps that ask for JSON get the reply checked with the engine's own parser; smaller open
    // models occasionally slip on syntax, so they're shown the error and asked again.
    const wantsJson = /\bjson\b/i.test(system) || /\bjson\b/i.test(user);
    for (let attempt = 0; ; attempt++) {
      const res = await chat(cfg, { max_tokens: opts?.maxTokens ?? 2000, messages, ...(attempt ? { temperature: 0.2 } : {}) }, opts?.signal);
      if (!res.ok) throw await failure(res);
      const body = await res.json();
      const text = answer(body.choices?.[0]?.message?.content);
      if (!wantsJson || attempt >= JSON_RETRIES) return text;
      try {
        parseJson(text);
        return text;
      } catch (err) {
        messages.push(
          { role: "assistant", content: text },
          { role: "user", content: `That reply was not valid JSON (${err.message}). Send the complete answer again as valid JSON only, with no other text.` },
        );
      }
    }
  };
}

/** Anthropic Messages request (with tools) → chat completion → Anthropic Messages response. */
export function openaiAsAnthropicFetch(cfg) {
  let n = 0;
  return async (_url, init) => {
    const req = JSON.parse(String(init.body));
    const messages = [{ role: "system", content: req.system ?? "" }];
    for (const m of req.messages ?? []) {
      if (typeof m.content === "string") {
        messages.push({ role: m.role, content: m.content });
      } else if (m.role === "assistant") {
        const text = m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
        const calls = m.content
          .filter((b) => b.type === "tool_use")
          .map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
        messages.push({ role: "assistant", content: text, ...(calls.length ? { tool_calls: calls } : {}) });
      } else {
        for (const b of m.content) {
          if (b.type === "tool_result") messages.push({ role: "tool", tool_call_id: b.tool_use_id, content: String(b.content) });
          else if (b.type === "text") messages.push({ role: "user", content: b.text });
        }
      }
    }
    const tools = (req.tools ?? []).map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }));
    const res = await chat({ ...cfg, tier: "smart" }, { max_tokens: req.max_tokens, messages, ...(tools.length ? { tools } : {}) }, init.signal);
    if (!res.ok) throw await failure(res);
    const out = await res.json();
    const msg = out.choices?.[0]?.message ?? {};
    const content = [];
    if (answer(msg.content)) content.push({ type: "text", text: answer(msg.content) });
    for (const c of msg.tool_calls ?? []) {
      let input = {};
      try {
        input = typeof c.function?.arguments === "string" ? JSON.parse(c.function.arguments || "{}") : c.function?.arguments ?? {};
      } catch {
        input = {};
      }
      content.push({ type: "tool_use", id: c.id || `call_${++n}`, name: c.function?.name ?? "", input });
    }
    const body = {
      content,
      stop_reason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn",
      usage: { input_tokens: out.usage?.prompt_tokens ?? 0, output_tokens: out.usage?.completion_tokens ?? 0 },
    };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
}
