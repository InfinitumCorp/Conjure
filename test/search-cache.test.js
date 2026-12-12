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

describe("concurrent identical searches", () => {
  function gated() {
    const runs = [];
    let release;
    const gate = new Promise((r) => (release = r));
    const svc = new SearchService({
      configured: () => true,
      complete: async () => "",
      research: async (q, { onEvent, signal }) => {
        const run = { q, signal };
        runs.push(run);
        onEvent({ type: "sources", sources: [{ n: 1, url: "https://example.com/" }] });
        await Promise.race([gate, new Promise((_, rej) => signal.addEventListener("abort", () => rej(signal.reason), { once: true }))]);
        onEvent({ type: "answer", answer: `answer ${runs.length}` });
        return { question: q, answer: `answer ${runs.length}`, sources: [{ n: 1, url: "https://example.com/" }] };
      },
    });
    return { svc, runs, release: () => release() };
  }

  test("share one research run and each get their own copy", async () => {
    const { svc, runs, release } = gated();
    const a = svc.ask("Same  Question");
    const b = svc.ask("same question");
    await new Promise((r) => setImmediate(r));
    assert.equal(runs.length, 1);
    release();
    const [ra, rb] = await Promise.all([a, b]);
    assert.equal(ra.answer, "answer 1");
    assert.equal(rb.answer, "answer 1");
    ra.sources[0].url = "https://evil.example/";
    assert.equal(rb.sources[0].url, "https://example.com/");
    assert.equal(svc.inflight.size, 0);
  });

  test("a late joiner gets the events it missed plus the rest", async () => {
    const { svc, release } = gated();
    const a = svc.ask("q");
    await new Promise((r) => setImmediate(r));
    const seen = [];
    const b = svc.ask("q", { onEvent: (e) => seen.push(e.type) });
    release();
    await Promise.all([a, b]);
    assert.deepEqual(seen, ["sources", "answer"]);
  });

  test("one caller cancelling leaves the others running", async () => {
    const { svc, runs, release } = gated();
    const ac = new AbortController();
    const a = svc.ask("q", { signal: ac.signal });
    const b = svc.ask("q");
    await new Promise((r) => setImmediate(r));
    ac.abort();
    await assert.rejects(a, { name: "AbortError" });
    assert.equal(runs[0].signal.aborted, false, "shared run keeps going for the other caller");
    release();
    assert.equal((await b).answer, "answer 1");
  });

  test("the run is cancelled once every caller has left, and a new ask starts fresh", async () => {
    const { svc, runs, release } = gated();
    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const a = svc.ask("q", { signal: ac1.signal });
    const b = svc.ask("q", { signal: ac2.signal });
    await new Promise((r) => setImmediate(r));
    ac1.abort();
    ac2.abort();
    await assert.rejects(a, { name: "AbortError" });
    await assert.rejects(b, { name: "AbortError" });
    assert.equal(runs[0].signal.aborted, true);
    const c = svc.ask("q");
    await new Promise((r) => setImmediate(r));
    assert.equal(runs.length, 2, "did not join the cancelled run");
    release();
    assert.equal((await c).answer, "answer 2");
  });

  test("an already-aborted signal is refused without starting research", async () => {
    const { svc, runs } = gated();
    await assert.rejects(svc.ask("q", { signal: AbortSignal.abort() }), { name: "AbortError" });
    assert.equal(runs.length, 0);
  });
});
