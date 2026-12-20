import { test } from "node:test";
import assert from "node:assert/strict";
import { CustomProvider } from "../src/llm-custom.js";
import { validateEntry } from "../src/llm-registry.js";

/** The models a configured Gemini entry asks for, one per tier. */
async function asked(extra) {
  const { entry } = validateEntry({ name: "g", kind: "gemini", apiKeyEnv: "G_KEY", ...extra });
  const models = [];
  const fetchImpl = async (url, init) => {
    if (String(url).includes("/models?")) return new Response(JSON.stringify({ models: [{ name: "models/gemini-3-flash" }, { name: "models/gemini-3-flash-lite" }] }));
    models.push(JSON.parse(init.body).model);
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
  };
  const provider = new CustomProvider(entry, { env: { G_KEY: "test-key" }, fetchImpl });
  for (const tier of ["smart", "fast"]) await provider.chat({ messages: [] }, { tier });
  return models;
}

test("an added Gemini provider on \"auto\" asks for listed models", async () => {
  const ranked = ["gemini-3-flash", "gemini-3-flash-lite"];
  assert.deepEqual(await asked({}), ranked);
  assert.deepEqual(await asked({ smart: "auto", fast: "auto" }), ranked);
});

test("an added Gemini provider still pins the first model of a list", async () => {
  assert.deepEqual(await asked({ smart: ["gemini-pinned"], fast: ["gemini-pinned-lite", "other"] }), ["gemini-pinned", "gemini-pinned-lite"]);
});
