# Conjure Ontology

Conjure has a governed semantic layer in the style of Databricks Unity Ontology and Palantir Foundry.
It defines once **what Conjure's business objects are, how they connect, and how the headline
numbers are calculated**. People and AI agents then query that one definition and don't have to
guess which file to read or how to compute a KPI.

Everything lives in `src/ontology/` (plain ESM, no extra dependencies):

| File | What it holds |
| --- | --- |
| `registry.js` | `Ontology`: object types, link types, governed metrics, validated object and link writes, save/load |
| `lineage.js` | `Lineage`: a provenance DAG from sources through transformations, objects, fields and metrics to consumers, plus impact analysis |
| `actions.js` | `PolicySet` (row and column rules), `ActionRegistry` (governed actions with dry runs), `AuditLog` (append-only, SHA-256 hash chain) |
| `query.js` | `QueryEngine`: policy-aware search, neighbours, multi-hop traversal, paths, metric aggregation, MCP-style read tools |
| `conjure.js` | Conjure's own domain: seeded types, links, metrics, lineage, policies and actions |
| `service.js` | `OntologyService`: loads and seeds everything and saves it under `CONJURE_DATA/ontology/` |
| `http.js` | The `/api/ontology` routes, mounted by `src/server.js` |
| `index.js` | Re-exports all of the above |

Tests: `test/ontology.test.js`, `test/ontology-lineage.test.js`, `test/ontology-actions.test.js`,
`test/ontology-query.test.js`, `test/ontology-api.test.js` and `test/ontology-docs.test.js`. All of them
run with `npm test`.

## 1. Object types

An object type has a name (PascalCase), a primary key, typed properties, a description, tags and an
optional deprecation note.

```js
ontology.registerObjectType({
  name: "Asset",
  primaryKey: "id",
  description: "A file or bundle a generation produced.",
  tags: ["core", "output"],
  properties: {
    id: "string",                                    // shorthand for { type: "string" }
    path: { type: "string", required: true },
    status: { type: "enum", values: ["draft", "published", "archived"], required: true },
    publishedAt: { type: "date", nullable: true },
  },
});
```

* Property types: `string`, `integer`, `number`, `boolean`, `date` (ISO 8601), `enum` (with `values`), `json`.
* Property options: `required`, `nullable`, `values`, `description` and `deprecated`.
* Every write (`putObject`, `patchObject`) is checked against the schema. Unknown properties, wrong
  types, missing required fields and enum values that aren't listed are refused with an `OntologyError`.
* **Versioning.** `updateObjectType(def)` bumps the type's `version` and records the change in its
  history (`added`, `removed`, `changed`, `breaking`, `at`). A breaking change (removed property,
  changed type, optional to required, nullable to not nullable, dropped enum value, new required
  property) is refused unless you pass `{ allowBreaking: true }`. Even then every stored object must
  still pass the new schema, and the primary key can never change.
* `deprecateObjectType(name, reason)` marks a type deprecated without removing any data.

## 2. Link types

```js
ontology.registerLinkType({
  name: "producesAsset", source: "Generation", target: "Asset",
  cardinality: "one-to-many", inverseName: "producedBy",
});
ontology.link("producesAsset", "gen-1", "asset-9");
```

* Links are directional, from source type to target type. `inverseName` names the reverse direction
  for traversal.
* Cardinality is one of `one-to-one`, `one-to-many`, `many-to-one` or `many-to-many`. It is checked on
  every `link()` call. Linking a second Generation to an asset that already has a producer fails, for
  example.
* Both ends must exist and have the declared types.

## 3. Governed metrics

A metric has **one canonical computation**. Agents ask for `generation_success_rate` by name and
never write their own formula.

```js
ontology.registerMetric({
  name: "generation_success_rate",
  objectType: "Generation",
  aggregate: "ratio",
  where: { status: { in: ["done", "failed"] } },   // the population
  numerator: { status: "done" },                    // the share of it that counts
  unit: "ratio",
});
```

* Aggregates: `count`, `sum`, `avg`, `min`, `max`, `percentile` (nearest rank, with `percentile: 0-100`)
  and `ratio` (with `numerator`).
* `property` must exist and be numeric for `sum`, `avg`, `min`, `max` and `percentile`.
* `ontology.evaluateMetric(name, { where, groupBy })` and `QueryEngine.aggregate()` both use the same
  `computeAggregate`, so a number is computed the same way wherever it is asked for.

### Filter language (`where`)

Used by metrics, search, preconditions and policies:

```js
{ status: "done" }                         // equality
{ latencyMs: { gte: 100, lt: 5000 } }      // eq, ne, gt, gte, lt, lte
{ status: { in: ["done", "failed"] } }     // in, nin
{ path: { contains: ".html" } }            // substring, or array membership
{ error: { exists: true } }                // not null and not undefined
```

## 4. Conjure's seeded domain

Seeded by `seedConjureOntology()` in `src/ontology/conjure.js`. On load, `OntologyService` also adds
any seeded definitions that are missing from the stored files.

**Object types**

| Type | Key properties |
| --- | --- |
| `User` | `role` (owner, admin, member), `plan`, `blocked`, `createdAt`. It holds no secrets and no contact details. |
| `Project` | `name`, `ownerId`, `createdAt` |
| `Prompt` | `text`, `userId`, `createdAt` |
| `Model` | `provider`, `name`, `tier` (smart, fast, open, custom) |
| `Generation` | `status` (queued, running, done, failed, cancelled), `verified`, `latencyMs`, `startedAt`, `finishedAt`, `userId`, `error` |
| `Asset` | `path`, `mime`, `bytes`, `status` (draft, published, archived), `publishedAt`, `archivedAt` |

**Link types**

| Link | From -> To | Cardinality | Inverse |
| --- | --- | --- | --- |
| `fromPrompt` | Generation -> Prompt | many-to-one | `generations` |
| `usesModel` | Generation -> Model | many-to-one | `generationsOnModel` |
| `producesAsset` | Generation -> Asset | one-to-many | `producedBy` |
| `containsAsset` | Project -> Asset | one-to-many | `inProject` |

**Metrics**

| Metric | Computation |
| --- | --- |
| `generation_success_rate` | done / (done + failed). Cancelled and in-flight runs are left out. |
| `generation_failure_rate` | failed / (done + failed). Cancelled and in-flight runs are left out. |
| `generation_latency_avg_ms` | mean `latencyMs` of generations that ended done |
| `generation_latency_p95_ms` | 95th percentile (nearest rank) `latencyMs` of generations that ended done |
| `generation_count` | number of generations in any state |
| `asset_published_count` | number of assets whose status is published |
| `asset_archived_count` | number of assets whose status is archived |
| `asset_published_rate` | published assets over draft or published ones; archived left out |
| `asset_archived_rate` | archived assets over all assets |
| `generation_done_rate` | done generations over all generations |
| `generation_failed_rate` | failed generations over all generations |
| `generation_cancelled_rate` | cancelled generations over all generations |
| `generation_running_rate` | running generations over all generations |
| `generation_queued_rate` | queued generations over all generations |
| `asset_draft_rate` | draft assets over all assets |
| `generation_latency_p5_ms` | 5th percentile wall time of done generations |
| `generation_latency_p10_ms` | 10th percentile wall time of done generations |
| `generation_latency_p20_ms` | 20th percentile wall time of done generations |
| `generation_latency_p30_ms` | 30th percentile wall time of done generations |
| `generation_latency_p40_ms` | 40th percentile wall time of done generations |
| `generation_latency_p80_ms` | 80th percentile wall time of done generations |
| `generation_latency_p85_ms` | 85th percentile wall time of done generations |
| `generation_latency_p70_ms` | 70th percentile wall time of done generations |
| `generation_latency_p60_ms` | 60th percentile wall time of done generations |
| `generation_latency_p25_ms` | 25th percentile wall time of done generations |
| `generation_latency_p75_ms` | 75th percentile wall time of done generations |
| `generation_latency_p90_ms` | 90th percentile wall time of done generations |
| `generation_latency_p99_ms` | 99th percentile wall time of done generations |
| `asset_draft_count` | number of assets whose status is draft |
| `generation_cancelled_count` | number of generations whose status is cancelled |
| `generation_queued_count` | number of generations whose status is queued |
| `generation_running_count` | number of generations whose status is running |
| `generation_failed_count` | number of generations whose status is failed |
| `generation_done_count` | number of generations whose status is done |
| `generation_latency_max_ms` | slowest wall time of generations that ended done |
| `generation_latency_min_ms` | fastest wall time of generations that ended done |
| `generation_latency_total_ms` | total wall time of generations that ended done |
| `generation_latency_p50_ms` | median (nearest rank) wall time of generations that ended done |
| `prompt_count` | number of prompts recorded |
| `project_count` | number of projects (spaces) recorded |
| `user_count` | number of users recorded |
| `model_count` | number of distinct models used |
| `asset_count` | number of assets in any state |
| `asset_bytes_total` | total size in bytes of all assets whose size is known |
| `asset_published_bytes_total` | total size in bytes of published assets whose size is known |
| `asset_archived_bytes_total` | total size in bytes of archived assets whose size is known |
| `asset_draft_bytes_total` | total size in bytes of draft assets whose size is known |
| `asset_bytes_max` | size in bytes of the largest asset whose size is known |
| `asset_bytes_min` | size in bytes of the smallest asset whose size is known |
| `asset_bytes_avg` | mean size in bytes of assets whose size is known |
| `generation_count` | number of generations in any state |

**Actions**: `regenerate`, `publish_asset`, `archive_asset`, `restore_asset`, `unpublish_asset`, `cancel_generation`, `requeue_generation`, `block_user` and `unblock_user`. See section 6.

## 4a. Live data: loading real builds

`src/ontology/ingest.js` fills the ontology from the builds Conjure already makes. For every
`OUT/<space>/<deliverable>/conjure.json` it writes one `Project` (the account's space), one
`Prompt` (the intent), one `Generation` (done when verification passed, else failed; latency is the
build's `durationMs`), one `Model` (`m:<provider>/<model>`) and one `Asset` per file (size from disk,
MIME from the extension), and links them with `fromPrompt`, `usesModel`, `producesAsset` and
`containsAsset`. Ids are `p:<space>/<dir>`, `g:<space>/<dir>`, `a:<space>/<dir>/<file>`.

* The server ingests every build at start-up and the finished build's account after each run.
* It is safe to repeat. Rows are replaced by id, a refined build moves to its new model or prompt, and
  an asset keeps the status an action gave it (`published`, `archived`).
* Builds are only read. An unreadable record is skipped, and file names with `..` are never read from disk.
* It records a run on the `engine.run`, `workspace.files` and `conjure.json` lineage nodes.
* Builds deleted from disk are pruned on the next ingest: their Generation, Prompt and Assets go (links with them); Models and Projects stay. A folder that can't be read (not just missing) prunes nothing. Staff can trigger a re-scan with `POST /api/ontology/reingest`.

## 5. Lineage and provenance

`Lineage` is a directed acyclic graph. Node ids look like `<kind>:<name>`, where the kind is one of
`source`, `transformation`, `object`, `field`, `link`, `metric` or `consumer`:

```
source:workspace/conjure.json -> transformation:engine.run -> object:Generation -> field:Generation.status
                                                                                 -> metric:generation_success_rate
object:Generation -> consumer:api/history
```

* Every node and edge has `createdAt` and `updatedAt`. `recordRun(id)` stamps `lastRunAt`.
  Cycles and self-loops are refused.
* `syncFromOntology(ontology)` builds the **governed** part from the registry: object -> each field,
  object types -> the link types between them, and the object and each field a metric reads (its
  `property`, `where` and `numerator`) -> the metric. Governed nodes that no longer exist are removed.
  Nodes you add by hand are kept.
* `seedConjureLineage()` adds Conjure's real sources (`conjure.json`, `transcript.jsonl`, model settings,
  access users), transformations (`engine.run`, `workspace.files`) and consumers (`/api/history`,
  `/api/status`, `/api/download`).
* **Impact analysis**: `impactOf(id)` and `impactOfField(type, prop)` return the direct and transitive
  downstream nodes, grouped by kind. Before you change `Generation.status`, ask which metrics,
  objects and API consumers depend on it. `upstream(id)` answers where a value comes from.
  `downstream`, `walk` and `shortest paths` accept `maxDepth` and kind filters.

## 6. Governed actions, policies and audit

### Policies (`PolicySet`)

* **Row rules**: `{ name, objectType, roles, where? }`. A principal sees a row when some rule for its role
  matches. `where` may bind to the caller with `$principal.id` (or another `$principal.*` field).
  A binding that can't be resolved fails closed. A type with no rules is open to any signed-in
  principal.
* **Column rules**: `{ objectType, property, read, write }`. Columns a principal may not read are
  removed from every result. Filtering, sorting or grouping on a hidden column is refused with
  `forbidden`, so a filter can't be used to probe hidden values.
* Conjure's policies (`CONJURE_POLICIES`): owners and admins see every row. Members see only their own
  `User`, `Prompt` and `Generation` rows. `Generation.error` is readable by owners and admins only.
  `User.blocked` is staff-only, and only owners write `User.plan`.

### Action types (`ActionRegistry`)

```js
actions.register({
  name: "archive_asset",
  objectType: "Asset",
  roles: ["owner", "admin"],
  parameters: { reason: { type: "string", maxLength: 500 } },
  preconditions: [{ where: { status: { ne: "archived" } }, message: "the asset is already archived" }],
  set: { status: "archived", archivedAt: "$now" },       // simple patch of the target
  // plan: (ctx) => [...ops]                              // or computed operations
});
```

`run(name, { principal, target, params, dryRun })` checks these in order:

1. The principal is well formed and not blocked, and its role may run the action. Otherwise the result is `forbidden`.
2. The target exists **and the principal can see it**. A hidden row is reported as `not_found`.
3. The parameters are typed and validated (`string`, `integer`, `number`, `boolean`, `date`, `enum`,
   with `required`, `min`, `max` and `maxLength`). Unknown parameters are refused.
4. The preconditions are checked against the current row. Otherwise the result is `precondition_failed`.
5. The plan is built (`put`, `patch` and `link` operations). Every written column is checked against the
   column write rules.
6. On a **dry run**, the planned operations are returned and nothing is changed.
7. Otherwise the plan is applied **all or nothing**: on any error, objects and links are rolled back.

Seeded actions:

| Action | On | Roles | Effect |
| --- | --- | --- | --- |
| `regenerate` | Generation (done, failed or cancelled) | owner, admin, member | puts a new queued Generation `<id>-r<n>` linked to the same Prompt and to the same Model, or to `params.modelId` |
| `publish_asset` | Asset (draft) | owner, admin | `status = published`, `publishedAt = now` |
| `archive_asset` | Asset (not archived) | owner, admin | `status = archived`, `archivedAt = now` |
| `restore_asset` | Asset (archived) | owner, admin | `status = draft`, `archivedAt = null` |
| `unpublish_asset` | Asset (published) | owner, admin | `status = draft`, `publishedAt = null` |
| `cancel_generation` | Generation (queued or running) | owner, admin, member | `status = cancelled` |
| `requeue_generation` | Generation (failed or cancelled) | owner, admin, member | `status = queued`, clears `error`, `finishedAt`, `latencyMs` |
| `block_user` | User (not blocked) | owner, admin | `blocked = true` |
| `unblock_user` | User (blocked) | owner, admin | `blocked = false` |

### Audit log (`AuditLog`)

Every attempt is recorded: committed, dry runs, denied, rejected and failed. Each entry holds the
action, actor, role, target, object type, outcome, code, reason, cleaned parameters, a plan summary
(field names only) and a timestamp. Entries are frozen. Each entry's `hash` is SHA-256 over the
previous hash plus the canonical JSON of the entry, so `verify()` detects an edited, dropped, reordered
or re-hashed entry. `AuditLog.load()` refuses a file that fails verification.

If the stored `audit.json` fails verification when the server starts, `OntologyService` **keeps the
file as found**, turns actions off (`503 audit_unavailable`) and keeps reads working.

## 7. Query engine

`QueryEngine` (`service.query`) builds an adjacency index and rebuilds it only when
`ontology.revision` changes.

* `search(type, { where, text, sort, order, limit, offset, principal })` filters, does a
  case-insensitive text match, sorts with nulls last and pages the results. `limit` is at most 1000.
* `neighbours(type, pk, { links, direction })` returns one hop, `in`, `out` or both.
* `traverse(type, pk, { links, direction, types, maxDepth, limit })` is a breadth-first walk with
  `maxDepth` of at most 6. Each node records the hop that reached it, and `truncated` is set when a
  limit cut the walk short.
* `paths(from, to, { links, direction, maxDepth, maxPaths })` returns the shortest simple paths
  first, by iterative deepening.
* `aggregate(metric, { where, groupBy, groupByLink })` groups by properties or by a linked
  object's property, for example success rate by `usesModel.tier`. Rows with no link go in a `null`
  group.

With a principal, hidden rows are dropped and never walked through, and hidden columns are redacted.

## 8. Persistence

`OntologyService` stores three files in `CONJURE_DATA/ontology/` with mode 0600, each written
atomically (temporary file, then rename) and one save at a time:

| File | Format tag | Contents |
| --- | --- | --- |
| `ontology.json` | `conjure-ontology/1` | types with version history, links, metrics, objects, link edges |
| `lineage.json` | `conjure-lineage/1` | nodes and edges with timestamps |
| `audit.json` | `conjure-audit/1` | the hash-chained entries |

The audit file is saved after every action attempt, and the ontology after every committed action.
Loading validates every object against its type again.

## 9. HTTP API

Mounted at `/api/ontology` by `src/server.js`. The caller is **always** taken from the server's own
sign-in: the owner (or local mode) is `owner`, staff admins are `admin`, signed-in users are `member`
and product keys are refused. Blocked accounts are passed through as blocked, so their actions are
denied. A `principal` field in a request body or tool input is refused with `invalid_query`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/ontology` | schema: object types, link types, metrics and the actions you may run |
| GET | `/api/ontology/tools` | MCP-style tool descriptors |
| POST | `/api/ontology/tools/call` | `{ name, input }`: call one tool |
| GET | `/api/ontology/objects/:type` | search: `?where=<json>&text=&sort=&order=&limit=&offset=` |
| GET | `/api/ontology/objects/:type/:pk` | one object (redacted) |
| GET | `/api/ontology/objects/:type/:pk/neighbours` | `?links=a,b&direction=in\|out` |
| GET | `/api/ontology/objects/:type/:pk/traverse` | `?links=&direction=&types=&maxDepth=&limit=` |
| POST | `/api/ontology/paths` | `{ from, to, links?, direction?, maxDepth?, maxPaths? }` |
| GET | `/api/ontology/metrics/:name` | `?where=<json>&groupBy=a,b&groupByLink=link[.property]` |
| GET | `/api/ontology/lineage` | the whole lineage graph |
| GET | `/api/ontology/lineage/impact` | `?node=<id>` or `?type=&field=`, plus `&maxDepth=` |
| GET | `/api/ontology/lineage/upstream` | `?node=<id>` or `?type=&field=` |
| POST | `/api/ontology/actions/:name` | `{ target, params?, dryRun? }`. Returns 201 when committed and 200 for a dry run |
| GET | `/api/ontology/ingest` | Staff only. `{configured, last}`: when the last ingest ran in this process and its counts (`spaces, builds, assets, skipped, pruned`); `last` is null before the first one |
| POST | `/api/ontology/reingest` | Staff only. Re-scans the build folder, loads new builds and prunes deleted ones. Returns `{spaces, builds, assets, skipped, pruned}` |
| GET | `/api/ontology/audit` | `?action=&actor=&outcome=&target=&limit=`. Staff also get the `verify` chain check. Members see only their own entries |

Errors are JSON `{ error, code }`:

| Code | Status |
| --- | --- |
| `unauthenticated` | 401 |
| `forbidden` | 403 |
| `not_found` | 404 |
| `precondition_failed`, `conflict`, `duplicate` | 409 |
| `audit_unavailable` | 503 |
| validation errors (`invalid_query`, `invalid_params`, ...) | 400 |

Example: a dry run of publishing an asset.

```sh
curl -s -X POST localhost:4317/api/ontology/actions/publish_asset \
  -H 'content-type: application/json' -b "$COOKIE" \
  -d '{"target":"asset-9","dryRun":true}'
# { "ok": true, "outcome": "dry_run", "plan": [{ "op": "patch", "type": "Asset", ... }], "audit": { ... } }
```

## 10. Agent (MCP-style) surface

`GET /api/ontology/tools` returns tool descriptors, each with a `name`, a `description` and an
`inputSchema` (JSON Schema):

* Read tools: `ontology.search`, `ontology.neighbours`, `ontology.traverse`, `ontology.paths` and `ontology.metric`.
* One `ontology.action.<name>` tool for each action the caller's role may run. Its input is
  `{ target, params, dryRun }`.

Agents call a tool with `POST /api/ontology/tools/call {"name": "...", "input": {...}}`. The same
policies, dry runs and audit apply as for the REST routes.

## 11. Extending

1. **A new object type or link**: add it to `CONJURE_OBJECT_TYPES` or `CONJURE_LINK_TYPES` in
   `src/ontology/conjure.js`. Existing data folders pick it up on the next start. To change an existing
   type, use `updateObjectType`. A breaking change needs `allowBreaking` and data that still fits.
2. **A new metric**: add one entry to `CONJURE_METRICS`. Lineage edges from the fields it reads are
   derived automatically.
3. **A new action**: add it to `CONJURE_ACTIONS` with `roles`, typed `parameters`, `preconditions`, and
   either `set` (a patch of the target, where `$now`, `$param.<name>` and `$principal.<field>` resolve) or `plan(ctx)`
   returning `put`, `patch` or `link` operations. It gets dry runs, audit, an HTTP route and an
   agent tool automatically.
4. **A new policy**: add row or column rules to `CONJURE_POLICIES`.
5. **New lineage**: add to `CONJURE_LINEAGE_NODES` and `CONJURE_LINEAGE_EDGES`, using real file and
   route names.
6. Add tests next to the existing `test/ontology-*.test.js` files. `npm test` runs every `test/*.test.js`.

## Command line: `conjure stats`

`conjure stats [--out <dir>]` loads every `<dir>/*/conjure.json` into an in-memory Conjure ontology (the same `ingestBuild` the server uses) and prints the governed metrics `generation_count`, `generation_success_rate`, `generation_latency_avg_ms` and `generation_latency_p95_ms`. Nothing is written to disk. The code is `src/ontology/stats.js`.
