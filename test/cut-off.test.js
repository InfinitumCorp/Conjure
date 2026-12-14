// A reply cut off by the model's output limit must not have its last tool call run.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { conjure } from "../src/engine.js";
import { OpenWeightsProvider } from "../src/providers.js";
import { fromAnthropic } from "../src/llm-adapters.js";

delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;

const PLAN = { name: "Note", summary: "A note", kind: "document", files: [{ path: "note.txt", purpose: "the note" }], acceptance: ["exists"] };
const call = (id, name, args, extra = {}) => ({ choices: [{ message: { content: "", tool_calls: [{ id, function: { name, arguments: args } }] }, ...extra }] });

async function build(t, cutArguments) {
  const replies = [
    { choices: [{ message: { content: JSON.stringify(PLAN) } }] },
    call("c1", "write_file", cutArguments, { finish_reason: "length" }),
    call("c2", "write_file", JSON.stringify({ path: "note.txt", contents: "the whole note\n" })),
    call("c3", "finish", JSON.stringify({ summary: "done" })),
  ];
  const seen = [];
  const fetchImpl = async (_url, init) => {
    seen.push(JSON.parse(init.body));
    return new Response(JSON.stringify(replies[seen.length - 1]), { status: 200 });
  };
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), "conjure-cut-"));
  t.after(() => fs.rm(outDir, { recursive: true, force: true }));
  const written = [];
  const provider = new OpenWeightsProvider({ baseUrl: "http://m/v1", model: "qwen3:8b", fetchImpl });
  const result = await conjure({ intent: "write a note", provider, outDir, onEvent: (e) => e.type === "file" && written.push(e.bytes) });
  return { seen, written, result };
}

for (const [what, args] of [
  ["half-sent arguments", '{"path":"note.txt","contents":"the who'],
  ["arguments that happen to parse", '{"path":"note.txt","contents":"the who"}'],
]) {
  test(`a cut-off call with ${what} is not run, and the model is told why`, async (t) => {
    const { seen, written, result } = await build(t, args);
    assert.deepEqual(written, [15]);
    const [sent, told] = seen[2].messages.slice(-2);
    assert.equal(sent.tool_calls[0].function.arguments, "{}");
    assert.match(told.content, /hit the output limit/);
    assert.equal(result.verification.ok, true);
  });
}

test("the Anthropic adapter passes on that a reply was cut off", () => {
  const out = fromAnthropic({ stop_reason: "max_tokens", content: [{ type: "tool_use", id: "t", name: "write_file", input: { path: "a" } }] }, "m");
  assert.equal(out.choices[0].finish_reason, "length");
});
