// Direct tests for the @conjure client SDK (client/conjure.mjs): mention parsing, reply text,
// the HTTP client, the signed-ticket routes, and the Node http adapters. No network: every call
// goes through a fake fetch.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  ConjureApiError,
  createConjure,
  createConjureRoutes,
  formatForecast,
  hasConjureMention,
  infinitumGeoEnabled,
  parseConjureMention,
  sendWebResponse,
  toWebRequest,
} from "../client/conjure.mjs";

// A fake fetch that records each call and answers from `route(method, pathname, body)`.
function fakeFetch(route) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, method: init.method, headers: init.headers, body });
    const { status = 200, json = {} } = route(init.method, u.pathname, body) ?? {};
    const text = typeof json === "string" ? json : JSON.stringify(json);
    return { ok: status >= 200 && status < 300, status, text: async () => text };
  };
  return Object.assign(fetch, { calls });
}

describe("parseConjureMention", () => {
  test("non-strings and text without a mention give null", () => {
    assert.equal(parseConjureMention(undefined), null);
    assert.equal(parseConjureMention(42), null);
    assert.equal(parseConjureMention("no mention here"), null);
    assert.equal(hasConjureMention("no mention here"), false);
    assert.equal(hasConjureMention("@conjure will it rain?"), true);
  });

  test("emails and longer handles are not mentions", () => {
    assert.equal(parseConjureMention("write to a@conjure.com"), null);
    assert.equal(parseConjureMention("ping @conjured today"), null);
    assert.equal(parseConjureMention("ping @conjure-team today"), null);
  });

  test("the text after the mention is the question, with separators stripped", () => {
    assert.deepEqual(parseConjureMention("@conjure: will it rain?"), { question: "will it rain?", context: "" });
    assert.deepEqual(parseConjureMention("@CONJURE,  will   it\nrain?"), { question: "will it rain?", context: "" });
  });

  test("text before the mention is context when a question follows it", () => {
    assert.deepEqual(parseConjureMention("Deal notes: champion left. @conjure will Acme renew?"), {
      question: "will Acme renew?",
      context: "Deal notes: champion left.",
    });
  });

  test("with nothing after the mention, the text before it is the question and there is no context", () => {
    assert.deepEqual(parseConjureMention("Will we close Acme by March? @conjure"), {
      question: "Will we close Acme by March?",
      context: "",
    });
  });

  test("a bare mention gives an empty question", () => {
    assert.deepEqual(parseConjureMention("   @conjure   "), { question: "", context: "" });
  });

  test("questions are capped at 500 characters", () => {
    const q = parseConjureMention(`@conjure ${"x".repeat(900)}`).question;
    assert.equal(q.length, 500);
  });
});

describe("formatForecast", () => {
  test("a failed run says so, with the error", () => {
    assert.equal(formatForecast({ status: "failed", error: "model timed out" }), "Conjure™ couldn't finish this forecast: model timed out.");
    assert.equal(formatForecast({ status: "failed" }), "Conjure™ couldn't finish this forecast: unknown error.");
  });

  test("a cancelled run says it stopped, not that it is still forecasting", () => {
    assert.equal(
      formatForecast({ status: "cancelled", question: "Will Acme renew?", round: 2, rounds: 5 }),
      'Conjure™ stopped forecasting "Will Acme renew?" before it finished.',
    );
  });

  test("a run still in progress shows the question and the round", () => {
    assert.equal(formatForecast({ status: "running", question: "Will Acme renew?", round: 2, rounds: 5 }), 'Conjure™ is forecasting "Will Acme renew?" (round 2 of 5).');
    assert.equal(formatForecast(undefined), 'Conjure™ is forecasting "" (round 0 of ?).');
  });

  test("a finished forecast gives the outcome, the rounded probability, drivers and signals", () => {
    const text = formatForecast({
      status: "done",
      poles: { for: "Acme renews" },
      agents: 6,
      rounds: 3,
      report: {
        outcome: "Likely yes",
        probability: 0.734,
        confidence: "medium",
        drivers: ["budget cycle", "champion in place", "competitor quiet", "extra driver dropped"],
        signals: ["renewal call booked"],
      },
    });
    assert.equal(
      text,
      [
        "Conjure™ forecast: Likely yes",
        "73% likely that Acme renews (medium confidence, 6 agents over 3 rounds).",
        "Drivers: budget cycle; champion in place; competitor quiet.",
        "Watch: renewal call booked.",
        "A simulation is evidence, not proof.",
      ].join("\n"),
    );
  });

  test("missing poles fall back to 'it happens' and empty lists are left out", () => {
    const text = formatForecast({ agents: 1, rounds: 1, report: { outcome: "No", probability: 0.1, confidence: "low", drivers: [], signals: [] } });
    assert.match(text, /^10% likely that it happens \(low confidence, 1 agents over 1 rounds\)\./m);
    assert.doesNotMatch(text, /Drivers:|Watch:/);
  });
});

test("infinitumGeoEnabled is on only for 1, true, on or yes", () => {
  for (const v of ["1", "true", "ON", "Yes"]) assert.equal(infinitumGeoEnabled({ INFINITUM_GEO_ENABLED: v }), true, v);
  for (const v of ["0", "false", "", "no"]) assert.equal(infinitumGeoEnabled({ INFINITUM_GEO_ENABLED: v }), false, v);
  assert.equal(infinitumGeoEnabled({}), false);
});

test("ConjureApiError carries the status and the parsed body", () => {
  const err = new ConjureApiError("nope", 404, { error: "nope" });
  assert.ok(err instanceof Error);
  assert.equal(err.name, "ConjureApiError");
  assert.equal(err.message, "nope");
  assert.equal(err.status, 404);
  assert.deepEqual(err.body, { error: "nope" });
});

describe("createConjure", () => {
  test("url and key are required", () => {
    assert.throws(() => createConjure({ key: "cjp_x" }), /url is required/);
    assert.throws(() => createConjure({ url: "http://conjure.test" }), /key is required/);
  });

  test("the base URL loses trailing slashes and every call sends the bearer key", async () => {
    const fetch = fakeFetch(() => ({ json: { ok: true } }));
    const api = createConjure({ url: "http://conjure.test///", key: "cjp_test", fetch });
    assert.deepEqual(await api.health(), { ok: true });
    assert.equal(fetch.calls[0].url, "http://conjure.test/v1/health");
    assert.equal(fetch.calls[0].method, "GET");
    assert.equal(fetch.calls[0].headers.authorization, "Bearer cjp_test");
    assert.equal(fetch.calls[0].body, undefined);
  });

  test("start posts the question and leaves clientIp out unless given", async () => {
    const fetch = fakeFetch((method) => (method === "POST" ? { json: { id: "p_1", status: "running" } } : {}));
    const api = createConjure({ url: "http://conjure.test", key: "cjp_test", fetch });
    assert.deepEqual(await api.start({ question: "Q?", context: "C", user: "u_1", source: "deal" }), { id: "p_1", status: "running" });
    assert.deepEqual(fetch.calls[0].body, { question: "Q?", context: "C", user: "u_1", source: "deal" });
    assert.equal(fetch.calls[0].headers["content-type"], "application/json");

    await api.start({ question: "Q?", clientIp: "203.0.113.5" });
    assert.equal(fetch.calls[1].body.clientIp, "203.0.113.5");
  });

  test("ids are encoded in the path", async () => {
    const fetch = fakeFetch(() => ({ json: { id: "a/b" } }));
    const api = createConjure({ url: "http://conjure.test", key: "cjp_test", fetch });
    await api.get("a/b");
    assert.equal(new URL(fetch.calls[0].url).pathname, "/v1/predictions/a%2Fb");
  });

  test("a non-2xx answer throws a ConjureApiError with the server's error message", async () => {
    const fetch = fakeFetch(() => ({ status: 429, json: { error: "daily limit reached" } }));
    const api = createConjure({ url: "http://conjure.test", key: "cjp_test", fetch });
    await assert.rejects(api.list(), (err) => {
      assert.ok(err instanceof ConjureApiError);
      assert.equal(err.status, 429);
      assert.equal(err.message, "daily limit reached");
      return true;
    });
  });

  test("an error with no message or a non-JSON body still gives a useful message", async () => {
    const bare = createConjure({ url: "http://c.test", key: "k", fetch: fakeFetch(() => ({ status: 500, json: {} })) });
    await assert.rejects(bare.list(), { message: "Conjure API 500", status: 500 });
    const html = createConjure({ url: "http://c.test", key: "k", fetch: fakeFetch(() => ({ status: 502, json: "<h1>Bad gateway</h1>" })) });
    await assert.rejects(html.list(), (err) => err.status === 502 && err.message === "<h1>Bad gateway</h1>");
  });

  test("wait reports each distinct status and round once, then returns the finished prediction", async () => {
    const states = [
      { id: "p_1", status: "running", round: 0 },
      { id: "p_1", status: "running", round: 0 },
      { id: "p_1", status: "running", round: 1 },
      { id: "p_1", status: "done", round: 2 },
    ];
    let i = 0;
    const fetch = fakeFetch(() => ({ json: states[Math.min(i++, states.length - 1)] }));
    const seen = [];
    const api = createConjure({ url: "http://c.test", key: "k", fetch, pollMs: 1 });
    const done = await api.wait("p_1", { onProgress: (p) => seen.push(`${p.status}:${p.round}`) });
    assert.equal(done.status, "done");
    assert.deepEqual(seen, ["running:0", "running:1", "done:2"]);
  });

  test("wait stops at the deadline with a 504", async () => {
    const fetch = fakeFetch(() => ({ json: { id: "p_1", status: "running", round: 1 } }));
    const api = createConjure({ url: "http://c.test", key: "k", fetch, pollMs: 1 });
    await assert.rejects(api.wait("p_1", { timeoutMs: 5 }), { status: 504, message: "Timed out waiting for the forecast" });
  });

  test("a request that never answers fails with a 504 after requestTimeoutMs, even if fetch ignores the signal", async () => {
    // A fetch that hangs forever and does not honour its AbortSignal.
    const fetch = async () => new Promise(() => {});
    const api = createConjure({ url: "http://c.test", key: "k", fetch, requestTimeoutMs: 10 });
    await assert.rejects(api.get("p_1"), { status: 504, message: "Conjure API did not answer within 10 ms" });
  });

  test("wait does not hang on one stuck poll: the request timeout ends it", async () => {
    const fetch = async () => new Promise(() => {});
    const api = createConjure({ url: "http://c.test", key: "k", fetch, pollMs: 1, requestTimeoutMs: 10 });
    await assert.rejects(api.wait("p_1", { timeoutMs: 1000 }), { status: 504 });
  });

  test("wait leaves no abort listeners on the caller's signal after many polls", async () => {
    const { getEventListeners } = await import("node:events");
    let n = 0;
    const fetch = fakeFetch(() => ({ json: { id: "p_1", status: ++n < 25 ? "running" : "done", round: n } }));
    const ctrl = new AbortController();
    const api = createConjure({ url: "http://c.test", key: "k", fetch, pollMs: 1 });
    const done = await api.wait("p_1", { signal: ctrl.signal });
    assert.equal(done.status, "done");
    assert.equal(n, 25);
    assert.equal(getEventListeners(ctrl.signal, "abort").length, 0);
  });

  test("wait rejects at once when the caller's signal is already aborted", async () => {
    const fetch = fakeFetch(() => ({ json: { id: "p_1", status: "running", round: 1 } }));
    const ctrl = new AbortController();
    const reason = new Error("stop now");
    ctrl.abort(reason);
    const api = createConjure({ url: "http://c.test", key: "k", fetch, pollMs: 1000 });
    await assert.rejects(api.wait("p_1", { signal: ctrl.signal }), (err) => err === reason);
  });

  test("a request timeout aborts the fetch itself when fetch honours the signal", async () => {
    let seenSignal;
    const fetch = (url, init) => {
      seenSignal = init.signal;
      return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
    };
    const api = createConjure({ url: "http://c.test", key: "k", fetch, requestTimeoutMs: 5 });
    await assert.rejects(api.get("p_1"), { status: 504 });
    assert.equal(seenSignal.aborted, true);
  });

  test("a caller's abort still reaches the request, and is not turned into a timeout", async () => {
    const fetch = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(init.signal.reason)));
    const api = createConjure({ url: "http://c.test", key: "k", fetch, requestTimeoutMs: 60_000 });
    const controller = new AbortController();
    const stop = new Error("user pressed stop");
    setTimeout(() => controller.abort(stop), 5);
    await assert.rejects(api.get("p_1", controller.signal), (err) => err === stop);
  });

  test("handleMention returns null without calling the server when there is no mention", async () => {
    const fetch = fakeFetch(() => ({ json: {} }));
    const api = createConjure({ url: "http://c.test", key: "k", fetch });
    assert.equal(await api.handleMention("just chatting"), null);
    assert.equal(fetch.calls.length, 0);
  });

  test("a bare mention gets a hint and no prediction is started", async () => {
    const fetch = fakeFetch(() => ({ json: {} }));
    const api = createConjure({ url: "http://c.test", key: "k", fetch });
    const out = await api.handleMention("@conjure");
    assert.equal(out.prediction, null);
    assert.match(out.text, /Ask Conjure™ a question after @conjure/);
    assert.equal(fetch.calls.length, 0);
  });

  test("handleMention with wait false starts the run and joins the thread context with the caller's context", async () => {
    const fetch = fakeFetch((method) => (method === "POST" ? { json: { id: "p_9", status: "running", round: 0, rounds: 3, question: "Will Acme renew?" } } : {}));
    const api = createConjure({ url: "http://c.test", key: "k", fetch });
    const out = await api.handleMention("Champion left. @conjure will Acme renew?", { context: "CRM note", user: "u_1", wait: false });
    assert.equal(out.prediction.id, "p_9");
    assert.equal(out.text, 'Conjure™ is forecasting "Will Acme renew?" (round 0 of 3).');
    assert.equal(fetch.calls.length, 1);
    assert.equal(fetch.calls[0].body.question, "will Acme renew?");
    assert.equal(fetch.calls[0].body.context, "Champion left.\n\nCRM note");
    assert.equal(fetch.calls[0].body.user, "u_1");
  });
});

describe("createConjureRoutes", () => {
  // A stand-in Conjure server: starts a prediction as p_1 and finishes it on the next read.
  function stubConjure() {
    const fetch = fakeFetch((method, path) => {
      if (method === "POST" && path === "/v1/predictions") return { json: { id: "p_1", status: "running", round: 0, rounds: 3, question: "Q?" } };
      if (method === "GET" && path === "/v1/predictions/p_1") return { json: { id: "p_1", status: "done", report: { outcome: "Yes", probability: 0.5, confidence: "low", drivers: [], signals: [] }, poles: { for: "it" }, agents: 2, rounds: 3 } };
      return { status: 404, json: { error: "unknown" } };
    });
    return { fetch, conjure: createConjure({ url: "http://c.test", key: "k", fetch, pollMs: 1 }) };
  }
  const jsonReq = (body, { type = "application/json", method = "POST", path = "/api/conjure" } = {}) =>
    new Request(`http://app.test${path}`, { method, headers: type ? { "content-type": type } : {}, body: method === "GET" ? undefined : JSON.stringify(body) });

  test("paths outside the prefix are not owned, so the product's router can take them", async () => {
    const handle = createConjureRoutes({ conjure: null, secret: "s" });
    assert.equal(await handle(new Request("http://app.test/other"), { user: "u_1" }), null);
    assert.equal(await handle(new Request("http://app.test/api/conjurenope"), { user: "u_1" }), null);
  });

  test("a secret is required", () => {
    assert.throws(() => createConjureRoutes({ conjure: null }), /secret is required/);
  });

  test("no signed-in user is a 401, and an unconfigured server is a 503", async () => {
    const { conjure } = stubConjure();
    const handle = createConjureRoutes({ conjure, secret: "s" });
    assert.equal((await handle(jsonReq({ text: "@conjure x?" }))).status, 401);
    const off = createConjureRoutes({ conjure: null, secret: "s" });
    assert.equal((await off(jsonReq({ text: "@conjure x?" }), { user: "u_1" })).status, 503);
  });

  test("POST refuses non-JSON bodies and a missing text field", async () => {
    const { conjure } = stubConjure();
    const handle = createConjureRoutes({ conjure, secret: "s" });
    assert.equal((await handle(jsonReq({ text: "x" }, { type: "text/plain" }), { user: "u_1" })).status, 415);
    assert.equal((await handle(jsonReq({ nope: 1 }), { user: "u_1" })).status, 400);
    assert.equal((await handle(jsonReq({ text: "x".repeat(32001) }), { user: "u_1" })).status, 400);
  });

  test("a message without a mention answers mention:false and starts nothing", async () => {
    const { conjure, fetch } = stubConjure();
    const handle = createConjureRoutes({ conjure, secret: "s" });
    const res = await handle(jsonReq({ text: "hello team" }), { user: "u_1" });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { mention: false });
    assert.equal(fetch.calls.length, 0);
  });

  test("a mention returns the reply and a ticket that only the same person can follow", async () => {
    const { conjure } = stubConjure();
    const handle = createConjureRoutes({ conjure, secret: "s3cret", source: "deal" });
    const res = await handle(jsonReq({ text: "@conjure will Acme renew?", context: "notes" }), { user: "u_1" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const out = await res.json();
    assert.equal(out.mention, true);
    assert.match(out.ticket, /^p_1\.[A-Za-z0-9_-]{32}$/);
    assert.match(out.text, /^Conjure™ is forecasting/);

    const follow = await handle(new Request(`http://app.test/api/conjure/${out.ticket}`), { user: "u_1" });
    assert.equal(follow.status, 200);
    const done = await follow.json();
    assert.match(done.text, /^Conjure™ forecast: Yes/);
    assert.equal(done.prediction.id, "p_1");

    const other = await handle(new Request(`http://app.test/api/conjure/${out.ticket}`), { user: "u_2" });
    assert.equal(other.status, 404);

    const [id, sig] = out.ticket.split(".");
    const flipped = sig.slice(0, -1) + (sig.endsWith("A") ? "B" : "A");
    const tampered = await handle(new Request(`http://app.test/api/conjure/${id}.${flipped}`), { user: "u_1" });
    assert.equal(tampered.status, 404);
  });

  test("the ticket for a mention uses the source the caller sent, and extra context from the product is added", async () => {
    const { conjure, fetch } = stubConjure();
    const handle = createConjureRoutes({ conjure, secret: "s", source: "default-src" });
    await handle(jsonReq({ text: "@conjure will it?", source: "chat" }), { user: "u_1" });
    await handle(jsonReq({ text: "@conjure will it?" }), { user: "u_1", context: "product context" });
    const [first, second] = fetch.calls.filter((c) => c.method === "POST");
    assert.equal(first.body.source, "chat");
    assert.equal(second.body.source, "default-src");
    assert.equal(second.body.context, "product context");
  });

  test("unknown routes under the prefix answer 404", async () => {
    const { conjure } = stubConjure();
    const handle = createConjureRoutes({ conjure, secret: "s" });
    assert.equal((await handle(new Request("http://app.test/api/conjure/not-a-ticket"), { user: "u_1" })).status, 404);
    assert.equal((await handle(new Request("http://app.test/api/conjure", { method: "PUT" }), { user: "u_1" })).status, 404);
  });

  test("an upstream error is passed on as 502, or 429 when the server is rate limiting", async () => {
    const limited = createConjure({ url: "http://c.test", key: "k", fetch: fakeFetch(() => ({ status: 429, json: { error: "slow down" } })) });
    const handle = createConjureRoutes({ conjure: limited, secret: "s" });
    const r429 = await handle(jsonReq({ text: "@conjure x?" }), { user: "u_1" });
    assert.equal(r429.status, 429);
    assert.deepEqual(await r429.json(), { error: "slow down" });

    const broken = createConjure({ url: "http://c.test", key: "k", fetch: fakeFetch(() => ({ status: 500, json: { error: "boom" } })) });
    const r502 = await createConjureRoutes({ conjure: broken, secret: "s" })(jsonReq({ text: "@conjure x?" }), { user: "u_1" });
    assert.equal(r502.status, 502);
  });
});

describe("Node http adapters", () => {
  function fakeIncoming({ method = "GET", url = "/api/conjure", headers = {}, body = null } = {}) {
    const stream = body === null ? Readable.from([]) : Readable.from([Buffer.from(body)]);
    return Object.assign(stream, { method, url, headers });
  }

  test("toWebRequest rebuilds the URL, headers and body", async () => {
    const req = fakeIncoming({
      method: "POST",
      url: "/api/conjure?x=1",
      headers: { host: "app.test", "content-type": "application/json", "x-many": ["a", "b"], "x-skip": undefined },
      body: '{"text":"@conjure hi"}',
    });
    const web = await toWebRequest(req, "https://app.test");
    assert.equal(web.url, "https://app.test/api/conjure?x=1");
    assert.equal(web.method, "POST");
    assert.equal(web.headers.get("x-many"), "a, b");
    assert.equal(web.headers.has("x-skip"), false);
    assert.deepEqual(await web.json(), { text: "@conjure hi" });
  });

  test("toWebRequest sends no body for GET", async () => {
    const web = await toWebRequest(fakeIncoming({ method: "GET", url: "/api/conjure/t" }), "http://localhost");
    assert.equal(web.method, "GET");
    assert.equal(web.body, null);
  });

  test("toWebRequest refuses bodies over 64 KiB", async () => {
    const req = fakeIncoming({ method: "POST", url: "/x", body: "a".repeat(64 * 1024 + 1) });
    await assert.rejects(toWebRequest(req), /body too large/);
  });

  test("sendWebResponse writes status, headers and body", async () => {
    const written = {};
    const res = {
      writeHead(status, headers) { written.status = status; written.headers = headers; },
      end(buf) { written.body = buf.toString("utf8"); },
    };
    await sendWebResponse(res, new Response("hi", { status: 201, headers: { "x-a": "1" } }));
    assert.equal(written.status, 201);
    assert.equal(written.headers["x-a"], "1");
    assert.equal(written.body, "hi");
  });
});

describe("createConjure: the methods the mention path does not reach", () => {
  test("list GETs the product's predictions and returns the array", async () => {
    const fetch = fakeFetch(() => ({ json: [{ id: "p_1", status: "done" }, { id: "p_2", status: "running" }] }));
    const api = createConjure({ url: "http://c.test", key: "k", fetch });
    const list = await api.list();
    assert.deepEqual(list.map((p) => p.id), ["p_1", "p_2"]);
    assert.equal(fetch.calls[0].method, "GET");
    assert.equal(new URL(fetch.calls[0].url).pathname, "/v1/predictions");
    assert.equal(fetch.calls[0].body, undefined);
  });

  test("interview POSTs the agent and question to the prediction's interview route and returns the answer", async () => {
    const fetch = fakeFetch(() => ({ json: { answer: "I would wait." } }));
    const api = createConjure({ url: "http://c.test", key: "k", fetch });
    const out = await api.interview("p/1", "agent_7", "Why wait?");
    assert.deepEqual(out, { answer: "I would wait." });
    assert.equal(fetch.calls[0].method, "POST");
    assert.equal(new URL(fetch.calls[0].url).pathname, "/v1/predictions/p%2F1/interview");
    assert.deepEqual(fetch.calls[0].body, { agentId: "agent_7", question: "Why wait?" });
  });

  test("cancel POSTs an empty body to the prediction's cancel route", async () => {
    const fetch = fakeFetch(() => ({ json: { cancelled: true } }));
    const api = createConjure({ url: "http://c.test", key: "k", fetch });
    assert.deepEqual(await api.cancel("p_1"), { cancelled: true });
    assert.equal(fetch.calls[0].method, "POST");
    assert.equal(new URL(fetch.calls[0].url).pathname, "/v1/predictions/p_1/cancel");
    assert.deepEqual(fetch.calls[0].body, {});
  });

  test("predict starts the run, polls it, and returns the finished prediction", async () => {
    let gets = 0;
    const fetch = fakeFetch((method) => {
      if (method === "POST") return { status: 202, json: { id: "p_9", status: "running", round: 0 } };
      gets += 1;
      return gets < 2
        ? { json: { id: "p_9", status: "running", round: 1 } }
        : { json: { id: "p_9", status: "done", round: 3, report: { outcome: "No" } } };
    });
    const api = createConjure({ url: "http://c.test", key: "k", fetch, pollMs: 1 });
    const done = await api.predict("Will it slip?", { context: "notes", user: "u_1", source: "thread" });
    assert.equal(done.status, "done");
    assert.equal(done.report.outcome, "No");
    assert.equal(fetch.calls[0].method, "POST");
    assert.deepEqual(fetch.calls[0].body, { question: "Will it slip?", context: "notes", user: "u_1", source: "thread" });
    assert.equal(fetch.calls.filter((c) => c.method === "GET").length, 2);
  });

  test("aborting while waiting stops the poll loop with the abort reason", async () => {
    const fetch = fakeFetch(() => ({ json: { id: "p_1", status: "running", round: 1 } }));
    const api = createConjure({ url: "http://c.test", key: "k", fetch, pollMs: 1000 });
    const controller = new AbortController();
    const stop = new Error("user pressed stop");
    setTimeout(() => controller.abort(stop), 20);
    await assert.rejects(api.wait("p_1", { signal: controller.signal }), (err) => err === stop);
    assert.equal(fetch.calls.length, 1, "no poll after the abort");
  });

  test("handleMention with wait on returns the finished forecast as reply text", async () => {
    const fetch = fakeFetch((method) => {
      if (method === "POST") return { status: 202, json: { id: "p_3", status: "running", round: 0 } };
      return { json: { id: "p_3", status: "done", round: 2, rounds: 2, agents: 4, question: "Q?", poles: { for: "the deal closes" }, report: { outcome: "Likely", probability: 0.72, confidence: "medium", drivers: ["budget"], signals: [] } } };
    });
    const api = createConjure({ url: "http://c.test", key: "k", fetch, pollMs: 1 });
    const out = await api.handleMention("@conjure will Acme close in March?", { user: "u_2" });
    assert.equal(out.prediction.id, "p_3");
    assert.match(out.text, /^Conjure™ forecast: Likely/m);
    assert.match(out.text, /72% likely that the deal closes/);
    assert.match(out.text, /Drivers: budget\./);
  });
});
