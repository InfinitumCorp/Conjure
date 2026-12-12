// Hosted-service bridge between the vendored prediction engine and this server's models.
// The engine's agent loop speaks the neutral router contract (`chat` with tools) from Nexus;
// every provider configured here — direct Claude, an OpenAI-compatible host through
// openaiAsAnthropicFetch, Google's free tier through the same translator, or the offline
// mock — answers on the Anthropic Messages wire format. This file owns both directions of
// that translation so the vendored code stays byte-identical to Nexus.

import { AiError } from "./vendor/ai.ts";
import { sendWithRetry } from "../retry.js";
import { withTimeout } from "../deadline.js";

const TIMEOUT_MS = Number(process.env.CONJURE_LLM_TIMEOUT_MS || 600_000);

/** Neutral conversation turn → Anthropic Messages content block list. */
function neutralToBlocks(m) {
  if (m.role === "tool") return [{ type: "tool_result", tool_use_id: String(m.toolCallId ?? ""), content: String(m.content ?? "") }];
  const blocks = [];
  const text = typeof m.content === "string" ? m.content.trim() : "";
  if (text) blocks.push({ type: "text", text });
  for (const c of m.toolCalls ?? []) {
    blocks.push({ type: "tool_use", id: String(c.id), name: String(c.name), input: c.arguments && typeof c.arguments === "object" ? c.arguments : {} });
  }
  return blocks;
}

/**
 * A minimal AiRouter over any Anthropic Messages endpoint behind `fetchImpl`.
 * Consecutive tool results are merged into one user message, as the Messages API expects.
 */
export function anthropicRouter({ apiKey, model, fetchImpl, maxTokens = 3000, retryBaseMs } = {}) {
  const doFetch = fetchImpl ?? globalThis.fetch;
  return {
    async chat({ system = "", messages = [], tools = [], maxTokens: mt, signal }) {
      // Coalesce runs of "tool" turns so roles stay strictly alternating.
      const wire = [];
      for (const m of messages) {
        const role = m.role === "tool" ? "user" : m.role;
        const block = neutralToBlocks(m);
        const last = wire.at(-1);
        if (last?.role === role && role === "user" && Array.isArray(last.content)) last.content.push(...block);
        else wire.push(last?.role === role ? { ...last, content: [...(Array.isArray(last.content) ? [] : [{ type: "text", text: last.content }]), ...block] } : { role, content: block });
      }
      let res;
      try {
        const send = () => doFetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "content-type": "application/json", ...(apiKey ? { "x-api-key": apiKey } : {}), "anthropic-version": "2023-06-01" },
          body: JSON.stringify({
            model,
            max_tokens: mt ?? maxTokens,
            ...(system ? { system } : {}),
            ...(tools.length ? { tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
            messages: wire.map((m) => (Array.isArray(m.content) ? m : { ...m, content: [{ type: "text", text: String(m.content) }] })),
          }),
          signal: withTimeout(signal, TIMEOUT_MS),
        });
        // A translator passed as fetchImpl retries its own server calls.
        res = fetchImpl ? await send() : await sendWithRetry(send, { baseMs: retryBaseMs, signal });
      } catch (err) {
        const why = err?.name === "TimeoutError" ? "timed out" : err?.cause?.code || err?.message || "network error";
        throw new AiError(`the model did not answer (${why})`);
      }
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new AiError(`API error ${res.status}${body?.error?.message ? `: ${String(body.error.message).slice(0, 200)}` : ""}`, res.status);
      }
      const body = await res.json();
      const blocks = Array.isArray(body.content) ? body.content : [];
      return {
        text: blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n"),
        toolCalls: blocks
          .filter((b) => b.type === "tool_use")
          .map((b) => ({ id: String(b.id ?? ""), name: String(b.name ?? ""), arguments: b.input && typeof b.input === "object" ? b.input : {} })),
        usage: { inputTokens: Number(body.usage?.input_tokens ?? 0), outputTokens: Number(body.usage?.output_tokens ?? 0) },
      };
    },
  };
}

/** A plain-text completion backed by the same wire, for callers that want exactly one answer. */
export function claudeComplete(llm = {}) {
  const inner = anthropicRouter(llm);
  return async (system, user, opts) => {
    const reply = await inner.chat({
      system,
      messages: [{ role: "user", content: user }],
      maxTokens: opts?.maxTokens,
      signal: opts?.signal,
    });
    return reply.text;
  };
}
