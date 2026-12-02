// Conjure Search wiring: which engine answers (Yandex first, VEIL as the fallback), the on/off switch,
// and the answer cache (fresh questions, the brief, and eviction). Everything here is stubbed; no network.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { searchConfigured, webSearch, SearchService } from "../src/search/index.js";

const YANDEX_ENV = { CONJURE_SEARCH_KEY: "k", CONJURE_SEARCH_FOLDER: "f" };
const VEIL_ENV = { VEIL_SEARCH_URL: "https://infinitumveil.app/api/search" };

// Yandex answers with base64 XML in rawData; one document is enough for these tests.
const yandexXml = `<?xml version="1.0"?><yandexsearch><response><results><grouping><group><doc><url>https://cbr.ru/a</url><domain>cbr.ru</domain><title>Key rate</title><passages><passage>Held at 16%.</passage></passages></doc></group></grouping></response></yandexsearch>`;
const yandexOk = () => Response.json({ rawData: Buffer.from(yandexXml, "utf8").toString("base64") });

describe("which engine answers", () => {
  test("Yandex answers first, and VEIL is not asked when Yandex works", async () => {
    const hosts = [];
    const fetchImpl = async (url) => {
      hosts.push(new URL(url).hostname);
      return url.includes("searchapi") ? yandexOk() : Response.json({ results: [] });
    };
    const r = await webSearch("key rate", { fetchImpl, env: { ...YANDEX_ENV, ...VEIL_ENV } });
    assert.equal(r[0].url, "https://cbr.ru/a");
    assert.deepEqual(hosts, ["searchapi.api.cloud.yandex.net"]);
  });

  test("an aborted search is not retried on VEIL", async () => {
    const controller = new AbortController();
    const hosts = [];
    const fetchImpl = async (url) => {
      hosts.push(new URL(url).hostname);
      if (url.includes("searchapi")) {
        controller.abort();
        throw new Error("The operation was aborted");
      }
      return Response.json({ results: [] });
    };
    await assert.rejects(
      webSearch("key rate", { fetchImpl, env: { ...YANDEX_ENV, ...VEIL_ENV }, signal: controller.signal }),
      /aborted/,
    );
    assert.deepEqual(hosts, ["searchapi.api.cloud.yandex.net"], "VEIL was not called after the abort");
  });

  test("with VEIL alone, the query goes straight to VEIL", async () => {
    const hosts = [];
    const fetchImpl = async (url) => {
      hosts.push(new URL(url).hostname);
      return Response.json({ results: [{ url: "https://www.cbr.ru/rate", title: "Key rate", snippet: "16%" }] });
    };
    const r = await webSearch("key rate", { fetchImpl, env: VEIL_ENV });
    assert.equal(r[0].domain, "cbr.ru");
    assert.deepEqual(hosts, ["infinitumveil.app"]);
  });

  test("the on/off switch wins over any configured engine", () => {
    assert.equal(searchConfigured({ ...YANDEX_ENV, ...VEIL_ENV, CONJURE_SEARCH: "off" }), false);
    assert.equal(searchConfigured({ ...YANDEX_ENV, CONJURE_SEARCH: "on" }), true);
    assert.equal(searchConfigured(VEIL_ENV), true);
    assert.equal(searchConfigured({ CONJURE_LLM_AUTH: "yandex-vm", CONJURE_LLM_PROJECT: "p" }), true, "VM auth with the model folder");
    assert.equal(searchConfigured({ CONJURE_LLM_AUTH: "yandex-vm" }), false, "VM auth alone has no folder");
    assert.equal(searchConfigured({}), false);
  });
});

describe("the answer cache", () => {
  // A planner that searches the question itself, a search that returns one page per question, and an
  // answer that cites it. Each question gets its own URL so the sources stay distinct.
  const complete = async (system, user) => (/search queries/.test(system) ? JSON.stringify([user]) : "Answer [1].");
  const search = (calls) => async (q) => {
    calls.n++;
    return [{ url: `https://cbr.ru/${encodeURIComponent(q)}`, domain: "cbr.ru", title: q, snippet: "The key rate is 16%." }];
  };
  const fetchPage = async (url) => ({ url, title: "Key rate", text: "The key rate is 16% and was held. ".repeat(20) });

  test("a fresh question is cached apart from the normal one", async () => {
    const calls = { n: 0 };
    const svc = new SearchService({ configured: () => true, complete, search: search(calls), fetchPage });
    await svc.ask("bank rate today");
    await svc.ask("bank rate today", { fresh: true });
    assert.equal(calls.n, 2, "the fresh ask searched again");
    const again = await svc.ask("bank rate today", { fresh: true });
    assert.equal(again.cached, true);
    assert.equal(calls.n, 2);
  });

  test("the brief carries the answer's sources", async () => {
    const svc = new SearchService({ configured: () => true, complete, search: search({ n: 0 }), fetchPage });
    const r = await svc.brief("bank rate today");
    assert.match(r.brief, /Sources:\n\[1\] bank rate today: https:\/\/cbr\.ru\//);
    assert.equal(r.answer, "Answer [1].");
  });

  test("the cache holds 200 answers and drops the oldest first", async () => {
    const calls = { n: 0 };
    const svc = new SearchService({ configured: () => true, complete, search: search(calls), fetchPage });
    for (let i = 0; i < 201; i++) await svc.ask(`question number ${i}`);
    assert.equal(calls.n, 201);
    await svc.ask("question number 200");
    assert.equal(calls.n, 201, "the newest answer is still cached");
    await svc.ask("question number 0");
    assert.equal(calls.n, 202, "the oldest answer was dropped to make room");
  });
});
