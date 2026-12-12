import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { SearchService } from "../src/search/index.js";

function service(opts = {}) {
  let t = 0;
  const runs = [];
  const svc = new SearchService({
    configured: () => true,
    complete: async () => "",
    research: async (q) => (runs.push(q), { question: q, answer: `answer to ${q} #${runs.length}`, sources: [{ n: 1, url: "https://example.com/", title: "Example" }] }),
    now: () => t,
    ...opts,
  });
  return { svc, runs, advance: (ms) => (t += ms) };
}

describe("search answer cache", () => {
  test("an answer refreshed after it expired moves to the newest slot", async () => {
    const { svc, runs, advance } = service({ cacheMax: 2, cacheMs: 1000 });
    await svc.ask("alpha");
    advance(10);
    await svc.ask("beta");
    advance(1000); // alpha expired, beta expired
    await svc.ask("alpha"); // refreshed
    await svc.ask("gamma"); // must evict something other than the fresh alpha
    assert.deepEqual([...svc.cache.keys()], ["alpha", "gamma"]);
    const before = runs.length;
    const again = await svc.ask("alpha");
    assert.equal(again.cached, true);
    assert.equal(runs.length, before, "the fresh answer was served from the cache");
  });

  test("expired answers are dropped instead of taking up slots", async () => {
    const { svc, advance } = service({ cacheMax: 10, cacheMs: 1000 });
    for (const q of ["a1", "a2", "a3"]) await svc.ask(q);
    advance(1500);
    await svc.ask("fresh");
    assert.deepEqual([...svc.cache.keys()], ["fresh"]);
  });

  test("the cache never holds more than its cap", async () => {
    const { svc } = service({ cacheMax: 3 });
    for (let i = 0; i < 10; i++) await svc.ask(`question ${i}`);
    assert.equal(svc.cache.size, 3);
    assert.deepEqual([...svc.cache.keys()], ["question 7", "question 8", "question 9"]);
  });

  test("a caller editing its answer doesn't change what the next caller gets", async () => {
    const { svc } = service();
    const first = await svc.ask("delta");
    first.sources[0].title = "tampered";
    first.answer = "tampered";
    const second = await svc.ask("delta");
    assert.equal(second.cached, true);
    assert.equal(second.sources[0].title, "Example");
    second.sources[0].url = "https://evil.example/";
    const third = await svc.ask("delta");
    assert.equal(third.sources[0].url, "https://example.com/");
    assert.match(third.answer, /^answer to delta/);
  });
});
