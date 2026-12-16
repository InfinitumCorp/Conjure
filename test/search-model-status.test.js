// A model server's HTTP status must not become /v1/search's own: a refused model key is not a
// refused product key, and a wrong model name is not a missing resource.
import { test, before, after, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnServer } from "./helpers.mjs";

describe("/v1/search when the model server refuses", () => {
  let s, fake;
  let modelStatus = 401;

  before(async () => {
    // Stands in for both the search engine and the model server; nothing leaves this computer.
    fake = http.createServer((req, res) => {
      req.resume();
      if (req.url === "/search") {
        // A local page is never fetched, so the answer is written from the snippet alone.
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ results: [{ url: "http://127.0.0.1/page", title: "Rates", snippet: "The key rate is unchanged." }] }));
      }
      res.writeHead(modelStatus, { "content-type": "application/json", "retry-after": "0" });
      res.end(JSON.stringify({ error: { message: `model said ${modelStatus}` } }));
    });
    await new Promise((r) => fake.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${fake.address().port}`;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "conjure-search-status-"));
    s = await spawnServer({
      CONJURE_MOCK: "", CONJURE_ACCESS_TOKEN: "", CONJURE_PROVIDER: "", CONJURE_SEARCH: "", CONJURE_SEARCH_KEY: "",
      CONJURE_LLM_AUTH: "", CONJURE_LLM_KEY: "", GEMINI_API_KEY: "", GOOGLE_API_KEY: "", AI_PROVIDERS_JSON: "", AI_PROVIDERS_FILE: "",
      VEIL_SEARCH_URL: `${url}/search`, CONJURE_LLM_URL: url,
      CONJURE_OUT: path.join(tmp, "out"), CONJURE_DATA: path.join(tmp, "data"),
    });
  });
  after(() => {
    s?.stop();
    fake?.close();
  });

  const ask = async (query) => {
    const r = await fetch(`${s.base}/v1/search`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query }) });
    return { status: r.status, data: await r.json() };
  };

  test("401, 403, 404 and 400 from the model server answer 502", async () => {
    for (const code of [401, 403, 404, 400]) {
      modelStatus = code;
      const r = await ask(`key rate ${code}`);
      assert.equal(r.status, 502, `model ${code}`);
      assert.match(r.data.error, new RegExp(`model said ${code}`));
    }
  });

  test("a rate limit stays 429, so callers know to wait", async () => {
    modelStatus = 429;
    assert.equal((await ask("key rate today")).status, 429);
  });
});
