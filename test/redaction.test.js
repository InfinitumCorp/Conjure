import test from "node:test";
import assert from "node:assert/strict";
import { redactSecrets } from "../src/resilience.js";

// Made-up keys, joined at run time so secret scanners don't take them for real ones.
const body = "Ab3_dE6-".repeat(6);
const plain = "Ab3dE6gH".repeat(4);
const KEYS = [
  ["api-key", ["sk", "proj", body].join("-")],
  ["api-key", ["sk", "svcacct", body].join("-")],
  ["api-key", ["sk", "admin", body].join("-")],
  ["stripe-key", ["sk", "live", plain].join("_")],
  ["stripe-key", ["rk", "test", plain].join("_")],
  ["conjure-key", ["cjp", "scalvs", body.slice(0, 32)].join("_")],
  ["conjure-key", ["cjp", "my-app", body.slice(0, 31) + "-"].join("_")],
];

test("current API key formats are redacted whole", () => {
  for (const [kind, key] of KEYS) {
    const r = redactSecrets(`our key is ${key}, keep it`);
    assert.equal(r.text, `our key is [REDACTED:${kind}], keep it`);
    assert.equal(r.count, 1);
  }
});

test("names that only look a little like keys are left alone", () => {
  for (const text of ["a task-proj-management-dashboard-for-teams", "the sk_live_ prefix", "cjp_<slug>_... is a product key", "sk-proj-short"]) {
    assert.deepEqual(redactSecrets(text), { text, count: 0 });
  }
});
