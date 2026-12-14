// Wire adapters for config-added LLMs (see llm-registry.js). The repo's neutral format is the OpenAI
// chat-completions body/response; "openai" passes it through, "anthropic" maps it to and from the
// Messages API (system, tool_use / tool_result blocks). Non-streamed, like the rest of the forge path.

const ANTHROPIC_VERSION = "2023-06-01";
const join = (base, path) => `${String(base).replace(/\/+$/, "")}${path}`;

/** OpenAI-style assistant/tool messages -> Anthropic messages + system string. */
export function toAnthropic(body, model) {
  const system = [];
  const messages = [];
  const push = (role, blocks) => {
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content.push(...blocks); // Anthropic wants alternating roles
    else messages.push({ role, content: blocks });
  };
  for (const m of body.messages ?? []) {
    const text = typeof m.content === "string" ? m.content : (m.content ?? []).map((p) => p?.text ?? "").join("");
    if (m.role === "system") system.push(text);
    else if (m.role === "tool") push("user", [{ type: "tool_result", tool_use_id: m.tool_call_id, content: text }]);
    else if (m.role === "assistant") {
      const blocks = text ? [{ type: "text", text }] : [];
      for (const c of m.tool_calls ?? []) {
        let input = {};
        try { input = JSON.parse(c.function?.arguments || "{}"); } catch { /* keep {} */ }
        blocks.push({ type: "tool_use", id: c.id, name: c.function?.name, input });
      }
      if (blocks.length) push("assistant", blocks);
    } else push("user", [{ type: "text", text: text || "(empty)" }]);
  }
  if (!messages.length || messages[0].role !== "user") messages.unshift({ role: "user", content: [{ type: "text", text: "(start)" }] });
  const tools = (body.tools ?? []).map((t) => ({ name: t.function?.name, description: t.function?.description ?? "", input_schema: t.function?.parameters ?? { type: "object" } }));
  return {
    model,
    max_tokens: Math.min(Number(body.max_tokens) || 8192, 64_000),
    messages,
    ...(system.length ? { system: system.join("\n\n") } : {}),
    ...(tools.length ? { tools } : {}),
  };
}

/** Anthropic Messages response -> OpenAI chat-completions response. */
export function fromAnthropic(out, model) {
  const blocks = out?.content ?? [];
  const content = blocks.filter((b) => b.type === "text").map((b) => b.text).join("");
  const tool_calls = blocks.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
  return {
    model,
    choices: [{ index: 0, finish_reason: out?.stop_reason === "max_tokens" ? "length" : tool_calls.length ? "tool_calls" : "stop", message: { role: "assistant", content, ...(tool_calls.length ? { tool_calls } : {}) } }],
    usage: { prompt_tokens: out?.usage?.input_tokens ?? 0, completion_tokens: out?.usage?.output_tokens ?? 0 },
  };
}

/** @returns {Promise<{ok:boolean,status:number,text?:string,headers?:any,json?:any}>} an OpenAI-shaped result */
export async function callModel(kind, { baseUrl, key, headers = {}, fetchImpl = fetch, signal }, body, model) {
  const auth = kind === "anthropic"
    ? { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION }
    : key ? { authorization: `Bearer ${key}` } : {};
  const payload = kind === "anthropic" ? toAnthropic(body, model) : { ...body, model };
  const res = await fetchImpl(join(baseUrl, kind === "anthropic" ? "/messages" : "/chat/completions"), {
    method: "POST",
    headers: { "content-type": "application/json", ...auth, ...headers },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) return { ok: false, status: res.status, text: await res.text().catch(() => ""), headers: res.headers };
  const out = await res.json().catch(() => null);
  return { ok: true, status: res.status, json: kind === "anthropic" ? fromAnthropic(out, model) : { ...out, model: out?.model ?? model } };
}

/** GET /models ids for "auto" discovery (OpenAI and Anthropic list shapes). */
export async function listModels(kind, { baseUrl, key, headers = {}, fetchImpl = fetch }) {
  const auth = kind === "anthropic" ? { "x-api-key": key, "anthropic-version": ANTHROPIC_VERSION } : key ? { authorization: `Bearer ${key}` } : {};
  const res = await fetchImpl(join(baseUrl, "/models"), { headers: { ...auth, ...headers }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) {
    // An unread error body keeps its connection open until it is released.
    try {
      res.body?.cancel?.().catch(() => {});
    } catch {
      // A locked or already-used body has nothing left to release.
    }
    return [];
  }
  const out = await res.json().catch(() => null);
  const list = out?.data ?? out?.models;
  if (!Array.isArray(list)) return [];
  return list.map((m) => String(m?.id ?? m?.name ?? m)).filter(Boolean);
}
