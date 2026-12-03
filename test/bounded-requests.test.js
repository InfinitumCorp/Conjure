// A caller's abort signal must not remove the time limit on outbound requests. Each case hands the
// call a signal that never aborts and a fetch that never answers (but does honour its signal), and
// checks that the call still ends on its own time limit.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { OpenWeightsProvider } from "../src/providers.js";
import { webSearch } from "../src/search/index.js";
import { veilSearch } from "../src/search/veil.js";

// Never answers; rejects only when its signal aborts, as a real fetch does.
const hangs = (url, init) =>
  new Promise((_, reject) => {
    init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true });
  });

const YANDEX_ENV = { CONJURE_SEARCH_KEY: "k", CONJURE_SEARCH_FOLDER: "f" };
const VEIL_ENV = { VEIL_SEARCH_URL: "https://infinitumveil.app/api/search" };

describe("outbound requests keep their time limit when the caller passes a signal", () => {
  test("a hung model call times out even though the run passed a signal", async () => {
    const prev = process.env.CONJURE_OPEN_WEIGHTS_RETRIES;
    process.env.CONJURE_OPEN_WEIGHTS_RETRIES = "0";
    try {
      const p = new OpenWeightsProvider({ baseUrl: "http://m/v1", model: "qwen3:8b", fetchImpl: hangs, timeoutMs: 50 });
      const caller = new AbortController();
      const started = Date.now();
      await assert.rejects(
        p.turn({ system: "s", messages: [{ role: "user", content: "go" }], signal: caller.signal }),
      );
      assert.ok(Date.now() - started < 2000, "the call ended on its time limit, not on a stuck signal");
      assert.equal(caller.signal.aborted, false, "the caller's signal was never aborted");
    } finally {
      if (prev === undefined) delete process.env.CONJURE_OPEN_WEIGHTS_RETRIES;
      else process.env.CONJURE_OPEN_WEIGHTS_RETRIES = prev;
    }
  });

  test("a hung Yandex search times out with a caller signal, and VEIL answers instead", async () => {
    const caller = new AbortController();
    const hosts = [];
    const fetchImpl = async (url, init) => {
      hosts.push(new URL(url).hostname);
      if (url.includes("searchapi")) return hangs(url, init);
      return Response.json({ results: [{ url: "https://www.cbr.ru/rate", title: "Key rate", snippet: "16%" }] });
    };
    const started = Date.now();
    const r = await webSearch("key rate", { fetchImpl, env: { ...YANDEX_ENV, ...VEIL_ENV }, signal: caller.signal, timeoutMs: 50 });
    assert.ok(Date.now() - started < 2000, "Yandex gave up on its time limit");
    assert.equal(r[0].url, "https://www.cbr.ru/rate");
    assert.deepEqual(hosts, ["searchapi.api.cloud.yandex.net", "infinitumveil.app"]);
  });

  test("a hung VEIL search times out with a caller signal", async () => {
    const caller = new AbortController();
    const started = Date.now();
    await assert.rejects(
      veilSearch("key rate", { fetchImpl: hangs, env: VEIL_ENV, signal: caller.signal, timeoutMs: 50 }),
    );
    assert.ok(Date.now() - started < 2000, "Yandex gave up on its time limit");
  });
});
