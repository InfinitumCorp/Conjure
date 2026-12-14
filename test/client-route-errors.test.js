// The drop-in routes pass on the caller's own errors; only Conjure's side is a 502.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createConjure, createConjureRoutes } from "../client/conjure.mjs";

/** Routes whose Conjure server answers as `upstream()` says. */
function routes(upstream) {
  const fetch = async (url, init) => {
    const [status, body] = upstream(init.method);
    return new Response(JSON.stringify(body), { status });
  };
  const conjure = createConjure({ url: "http://conjure.invalid", key: "cjp_test", fetch });
  return createConjureRoutes({ conjure, secret: "s3cret" });
}

const ask = (handle) => handle(new Request("http://product.invalid/api/conjure", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text: "@conjure will the launch slip?" }),
}), { user: "u1" });

const follow = (handle, ticket) => handle(new Request(`http://product.invalid/api/conjure/${ticket}`), { user: "u1" });

test("a question Conjure rejects is a 400 with its reason", async () => {
  const res = await ask(routes(() => [400, { error: "Keep the question under 2000 characters" }]));
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "Keep the question under 2000 characters" });
});

test("a forecast that is gone is a 404, not an outage", async () => {
  const handle = routes((method) => (method === "POST"
    ? [202, { id: "pr_1", status: "queued" }]
    : [404, { error: "no such prediction" }]));
  const { ticket } = await (await ask(handle)).json();
  const res = await follow(handle, ticket);
  assert.equal(res.status, 404);
  assert.deepEqual(await res.json(), { error: "no such prediction" });
});

test("a wrong key, address or server fault stays a 502", async () => {
  for (const status of [401, 403, 404, 500]) {
    assert.equal((await ask(routes(() => [status, { error: "no" }]))).status, 502, `POST ${status}`);
  }
  for (const status of [400, 401, 403, 500]) {
    const handle = routes((method) => (method === "POST" ? [202, { id: "pr_1", status: "queued" }] : [status, { error: "no" }]));
    const { ticket } = await (await ask(handle)).json();
    assert.equal((await follow(handle, ticket)).status, 502, `GET ${status}`);
  }
  assert.equal((await ask(routes(() => [429, { error: "daily limit" }]))).status, 429);
});
