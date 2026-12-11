import { test } from "node:test";
import assert from "node:assert/strict";
import { ClaudeProvider } from "../src/providers.js";

async function sent(messages) {
  let params;
  const client = {
    beta: { messages: { stream: (p) => ((params = p), { on() {}, finalMessage: async () => ({ content: [] }) }) } },
  };
  await new ClaudeProvider({ client }).turn({ system: "s", messages });
  return params.messages;
}

test("another server's tool calls are made acceptable before Claude sees them", async () => {
  const history = [
    { role: "user", content: "build it" },
    {
      role: "assistant",
      content: [
        { type: "tool_use", id: "functions.write_file:0", name: "functions.write_file", input: null },
        { type: "tool_use", id: "b", name: "", input: ["x"] },
      ],
    },
    {
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "functions.write_file:0", is_error: true, content: "input must be an object" },
        { type: "tool_result", tool_use_id: "b", is_error: true, content: "input must be an object" },
      ],
    },
  ];
  const before = structuredClone(history);
  const [first, calls, results] = await sent(history);

  assert.deepEqual(first, history[0]);
  for (const c of calls.content) {
    assert.match(c.id, /^[a-zA-Z0-9_-]+$/);
    assert.match(c.name, /^[a-zA-Z0-9_-]{1,64}$/);
    assert.deepEqual(c.input, {});
  }
  assert.deepEqual(results.content.map((r) => r.tool_use_id), calls.content.map((c) => c.id));
  assert.deepEqual(history, before, "the engine's own history is left alone");
});

test("Claude's own tool calls pass through unchanged", async () => {
  const history = [
    { role: "assistant", content: [{ type: "tool_use", id: "toolu_01Ab-c", name: "write_file", input: { path: "a.js", contents: "" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_01Ab-c", content: "wrote a.js" }] },
  ];
  assert.deepEqual(await sent(history), history);
});
