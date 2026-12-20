// docs/ONTOLOGY.md must keep describing what the code actually seeds and serves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  CONJURE_OBJECT_TYPES, CONJURE_LINK_TYPES, CONJURE_METRICS, CONJURE_ACTIONS,
} from "../src/ontology/conjure.js";
import { PROPERTY_TYPES, CARDINALITIES, AGGREGATES, FORMAT } from "../src/ontology/registry.js";
import { NODE_KINDS, LINEAGE_FORMAT } from "../src/ontology/lineage.js";
import { AUDIT_FORMAT } from "../src/ontology/actions.js";
import { QueryEngine } from "../src/ontology/query.js";
import { seedConjureOntology } from "../src/ontology/conjure.js";

const root = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const docs = await readFile(root("docs/ONTOLOGY.md"), "utf8");
const has = (s) => assert.ok(docs.includes(s), `docs/ONTOLOGY.md does not mention ${JSON.stringify(s)}`);

test("docs name every seeded object type, link, metric and action", () => {
  for (const t of CONJURE_OBJECT_TYPES) has(`\`${t.name}\``);
  for (const l of CONJURE_LINK_TYPES) {
    has(`\`${l.name}\``);
    has(l.cardinality);
    if (l.inverseName) has(`\`${l.inverseName}\``);
  }
  for (const m of CONJURE_METRICS) has(`\`${m.name}\``);
  for (const a of CONJURE_ACTIONS) has(`\`${a.name}\``);
});

test("docs list the property types, cardinalities, aggregates, lineage kinds and file formats", () => {
  for (const t of PROPERTY_TYPES) has(`\`${t}\``);
  for (const c of CARDINALITIES) has(`\`${c}\``);
  for (const a of AGGREGATES) has(`\`${a}\``);
  for (const k of NODE_KINDS) has(`\`${k}\``);
  for (const f of [FORMAT, LINEAGE_FORMAT, AUDIT_FORMAT]) has(f);
});

test("docs list every /api/ontology route that http.js serves", async () => {
  const src = await readFile(root("src/ontology/http.js"), "utf8");
  const routes = [...src.matchAll(/^\/\/\s+(GET|POST)\s+(\/api\/ontology\S*)/gm)].map(([, m, p]) => [m, p]);
  assert.ok(routes.length >= 14, `expected the route list in http.js, found ${routes.length}`);
  for (const [method, path] of routes) {
    const row = new RegExp(`^\\|\\s*${method}\\s*\\|\\s*\`${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\``, "m");
    assert.match(docs, row, `docs/ONTOLOGY.md has no API table row for ${method} ${path}`);
  }
});

test("docs name every read tool an agent is offered", () => {
  const q = new QueryEngine({ ontology: seedConjureOntology() });
  const names = q.toolDescriptors().map((t) => t.name);
  assert.ok(names.length > 0);
  for (const n of names) has(`\`${n}\``);
  has("ontology.action.<name>");
});
