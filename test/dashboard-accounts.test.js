// The staff dashboard lists accounts for the owner, with Block and Restore. The page's own script
// runs here against a small stand-in for the DOM and the admin API.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../public/dashboard.html", import.meta.url), "utf8");
const script = /<script>\n([\s\S]*?)<\/script>/.exec(html)[1];
const settle = () => new Promise((r) => setTimeout(r, 20));

async function open({ role = "admin", users = [] } = {}) {
  const elements = new Map();
  const element = () => ({
    innerHTML: "", textContent: "", value: "", checked: false, hidden: false, disabled: false, dataset: {},
    listeners: {}, addEventListener(type, fn) { this.listeners[type] = fn; }, setAttribute() {}, getAttribute() { return "false"; },
  });
  const $ = (id) => elements.get(id) ?? elements.set(id, element()).get(id);
  const calls = [];
  const asked = [];
  const listeners = {};
  const page = { answer: true };
  const overview = () => ({
    me: { name: "Owner", role }, live: false, search: false, products: [], known: {}, recent: [], allowance: null,
    queue: { running: 0, concurrency: 2, queued: 0 }, day: { total: 0, successRate: null, avgMs: null },
    ...(role === "admin" ? { accounts: users.length } : {}),
  });
  vm.runInNewContext(script, {
    document: {
      getElementById: $, hidden: false, documentElement: { classList: { toggle() {} } },
      addEventListener: (type, fn) => { listeners[type] = fn; },
    },
    localStorage: { getItem: () => null, setItem() {} },
    setInterval: () => 0,
    confirm: (q) => (asked.push(q), page.answer),
    alert: (m) => assert.fail(m),
    fetch: async (path, opts = {}) => {
      calls.push(`${opts.method ?? "GET"} ${path}`);
      const body = path === "/api/admin/overview" ? overview() : path === "/api/admin/users" ? users : { geoRouting: false };
      return { ok: true, status: 200, json: async () => body };
    },
  });
  await settle();
  const click = async (dataset) => {
    await listeners.click({ target: { dataset } });
    await settle();
  };
  return { $, calls, asked, click, page };
}

const people = [
  { id: "u_a", name: "<img src=x onerror=alert(1)>", createdAt: "2026-12-01T00:00:00Z", lastSignInAt: "2026-12-10T00:00:00Z", buildsThisMonth: 3 },
  { id: "u_b", name: "bob", createdAt: "2026-12-02T00:00:00Z", buildsThisMonth: 0, revokedAt: "2026-12-11T00:00:00Z" },
];

test("the owner sees each account with the action that applies, names escaped", async () => {
  const { $ } = await open({ users: people });
  assert.equal($("accounts").hidden, false);
  assert.equal($("accountsLink").hidden, false);
  const rows = $("userRows").innerHTML;
  assert.ok(!rows.includes("<img"), "a name is text, not markup");
  assert.match(rows, /data-block="u_a"/);
  assert.match(rows, /data-restore="u_b"/);
  assert.doesNotMatch(rows, /data-block="u_b"|data-restore="u_a"/);
});

test("Block asks first; Restore calls the API", async () => {
  const { calls, asked, click, page } = await open({ users: people });
  page.answer = false;
  await click({ block: "u_a", name: "alice" });
  assert.match(asked[0], /Block alice\?/);
  assert.ok(!calls.some((c) => c.startsWith("POST")), "declining changes nothing");
  page.answer = true;
  await click({ block: "u_a", name: "alice" });
  assert.ok(calls.includes("POST /api/admin/users/u_a/revoke"));
  await click({ restore: "u_b", name: "bob" });
  assert.ok(calls.includes("POST /api/admin/users/u_b/restore"));
});

test("no Accounts section for non-admin staff or a server with no accounts", async () => {
  for (const options of [{ role: "staff", users: people }, { users: [] }]) {
    const { $, calls } = await open(options);
    assert.equal($("accounts").hidden, true);
    assert.equal($("accountsLink").hidden, true);
    assert.ok(!calls.includes("GET /api/admin/users"));
  }
});
