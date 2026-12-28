// Conjure's own domain, declared once: what a prompt, a generation (a build run), an asset,
// a model, a project and a user are, how they connect, and how the headline numbers are computed.
import { Ontology, OntologyError } from "./registry.js";
import { Lineage, nodeId } from "./lineage.js";
import { ActionRegistry, PolicySet } from "./actions.js";

export const GENERATION_STATUSES = Object.freeze(["queued", "running", "done", "failed", "cancelled"]);
export const ASSET_STATUSES = Object.freeze(["draft", "published", "archived"]);

export const CONJURE_OBJECT_TYPES = Object.freeze([
  {
    name: "User",
    primaryKey: "id",
    description: "A signed-in account. Holds no secrets and no contact details.",
    tags: ["core", "identity"],
    properties: {
      id: { type: "string", description: "Account id" },
      role: { type: "enum", values: ["owner", "admin", "member"], required: true },
      plan: { type: "string" },
      blocked: { type: "boolean" },
      createdAt: { type: "date" },
    },
  },
  {
    name: "Project",
    primaryKey: "id",
    description: "A product or workspace that groups generated assets.",
    tags: ["core"],
    properties: {
      id: "string",
      name: { type: "string", required: true },
      ownerId: { type: "string", required: true },
      createdAt: "date",
    },
  },
  {
    name: "Prompt",
    primaryKey: "id",
    description: "The one-line intent a user asked Conjure to build.",
    tags: ["core"],
    properties: {
      id: "string",
      text: { type: "string", required: true },
      userId: "string",
      createdAt: "date",
    },
  },
  {
    name: "Model",
    primaryKey: "id",
    description: "A model a generation ran on (provider plus model name).",
    tags: ["core", "llm"],
    properties: {
      id: "string",
      provider: { type: "string", required: true },
      name: { type: "string", required: true },
      tier: { type: "enum", values: ["smart", "fast", "open", "custom"] },
    },
  },
  {
    name: "Generation",
    primaryKey: "id",
    description: "One build run that turns a prompt into a deliverable.",
    tags: ["core", "run"],
    properties: {
      id: "string",
      status: { type: "enum", values: [...GENERATION_STATUSES], required: true },
      verified: { type: "boolean" },
      latencyMs: { type: "integer", nullable: true, description: "Wall time from start to finish" },
      startedAt: "date",
      finishedAt: { type: "date", nullable: true },
      userId: "string",
      error: { type: "string", nullable: true },
    },
  },
  {
    name: "Asset",
    primaryKey: "id",
    description: "A file or bundle a generation produced.",
    tags: ["core", "output"],
    properties: {
      id: "string",
      path: { type: "string", required: true },
      mime: "string",
      bytes: "integer",
      status: { type: "enum", values: [...ASSET_STATUSES], required: true },
      publishedAt: { type: "date", nullable: true },
      archivedAt: { type: "date", nullable: true },
    },
  },
]);

export const CONJURE_LINK_TYPES = Object.freeze([
  { name: "fromPrompt", source: "Generation", target: "Prompt", cardinality: "many-to-one", inverseName: "generations", description: "Generation-from-Prompt" },
  { name: "usesModel", source: "Generation", target: "Model", cardinality: "many-to-one", inverseName: "generationsOnModel", description: "Generation-uses-Model" },
  { name: "producesAsset", source: "Generation", target: "Asset", cardinality: "one-to-many", inverseName: "producedBy", description: "Generation-produces-Asset" },
  { name: "containsAsset", source: "Project", target: "Asset", cardinality: "one-to-many", inverseName: "inProject", description: "Project-contains-Asset" },
]);

export const CONJURE_METRICS = Object.freeze([
  {
    name: "generation_success_rate",
    objectType: "Generation",
    aggregate: "ratio",
    where: { status: { in: ["done", "failed"] } },
    numerator: { status: "done" },
    unit: "ratio",
    description: "Finished generations that ended done, over all done or failed ones. Cancelled and in-flight runs are left out.",
    tags: ["kpi"],
  },
  {
    name: "generation_failure_rate",
    objectType: "Generation",
    aggregate: "ratio",
    where: { status: { in: ["done", "failed"] } },
    numerator: { status: "failed" },
    unit: "ratio",
    description: "Finished generations that ended failed, over all done or failed ones. Cancelled and in-flight runs are left out.",
    tags: ["kpi"],
  },
  {
    name: "generation_latency_avg_ms",
    objectType: "Generation",
    aggregate: "avg",
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "Mean wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p99_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 99,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "99th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p95_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 95,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "95th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_count",
    objectType: "Generation",
    aggregate: "count",
    unit: "generations",
    description: "Number of generations in any state.",
    tags: ["volume"],
  },
  {
    name: "asset_published_count",
    objectType: "Asset",
    aggregate: "count",
    where: { status: "published" },
    unit: "assets",
    description: "Number of assets whose status is published.",
    tags: ["volume"],
  },
  {
    name: "asset_archived_count",
    objectType: "Asset",
    aggregate: "count",
    where: { status: "archived" },
    unit: "assets",
    description: "Number of assets whose status is archived.",
    tags: ["volume"],
  },
  {
    name: "asset_published_rate",
    objectType: "Asset",
    aggregate: "ratio",
    where: { status: { in: ["draft", "published"] } },
    numerator: { status: "published" },
    unit: "ratio",
    description: "Live assets that are published, over all draft or published ones. Archived assets are left out.",
    tags: ["kpi"],
  },
  {
    name: "asset_archived_rate",
    objectType: "Asset",
    aggregate: "ratio",
    numerator: { status: "archived" },
    unit: "ratio",
    description: "Share of all assets whose status is archived.",
    tags: ["kpi"],
  },
  {
    name: "generation_done_rate",
    objectType: "Generation",
    aggregate: "ratio",
    numerator: { status: "done" },
    unit: "ratio",
    description: "Share of all generations whose status is done, in-flight and cancelled runs included in the denominator.",
    tags: ["kpi"],
  },
  {
    name: "generation_failed_rate",
    objectType: "Generation",
    aggregate: "ratio",
    numerator: { status: "failed" },
    unit: "ratio",
    description: "Share of all generations whose status is failed, in-flight and cancelled runs included in the denominator.",
    tags: ["kpi"],
  },
  {
    name: "generation_cancelled_rate",
    objectType: "Generation",
    aggregate: "ratio",
    numerator: { status: "cancelled" },
    unit: "ratio",
    description: "Share of all generations whose status is cancelled.",
    tags: ["kpi"],
  },
  {
    name: "generation_running_rate",
    objectType: "Generation",
    aggregate: "ratio",
    numerator: { status: "running" },
    unit: "ratio",
    description: "Share of all generations whose status is running.",
    tags: ["kpi"],
  },
  {
    name: "generation_queued_rate",
    objectType: "Generation",
    aggregate: "ratio",
    numerator: { status: "queued" },
    unit: "ratio",
    description: "Share of all generations whose status is queued.",
    tags: ["kpi"],
  },
  {
    name: "asset_draft_rate",
    objectType: "Asset",
    aggregate: "ratio",
    numerator: { status: "draft" },
    unit: "ratio",
    description: "Share of all assets whose status is draft.",
    tags: ["kpi"],
  },
  {
    name: "asset_draft_count",
    objectType: "Asset",
    aggregate: "count",
    where: { status: "draft" },
    unit: "assets",
    description: "Number of assets whose status is draft.",
    tags: ["volume"],
  },
  {
    name: "generation_cancelled_count",
    objectType: "Generation",
    aggregate: "count",
    where: { status: "cancelled" },
    unit: "generations",
    description: "Number of generations whose status is cancelled.",
    tags: ["volume"],
  },
  {
    name: "generation_queued_count",
    objectType: "Generation",
    aggregate: "count",
    where: { status: "queued" },
    unit: "generations",
    description: "Number of generations whose status is queued.",
    tags: ["volume"],
  },
  {
    name: "generation_running_count",
    objectType: "Generation",
    aggregate: "count",
    where: { status: "running" },
    unit: "generations",
    description: "Number of generations whose status is running.",
    tags: ["volume"],
  },
  {
    name: "generation_failed_count",
    objectType: "Generation",
    aggregate: "count",
    where: { status: "failed" },
    unit: "generations",
    description: "Number of generations whose status is failed.",
    tags: ["volume"],
  },
  {
    name: "generation_latency_p5_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 5,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "5th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p10_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 10,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "10th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p20_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 20,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "20th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p30_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 30,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "30th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p80_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 80,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "80th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p85_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 85,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "85th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p70_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 70,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "70th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p60_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 60,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "60th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p40_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 40,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "40th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p25_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 25,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "25th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p75_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 75,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "75th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_p90_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 90,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "90th percentile (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_done_count",
    objectType: "Generation",
    aggregate: "count",
    where: { status: "done" },
    unit: "generations",
    description: "Number of generations whose status is done.",
    tags: ["volume"],
  },
  {
    name: "generation_latency_p50_ms",
    objectType: "Generation",
    aggregate: "percentile",
    percentile: 50,
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "Median (nearest rank) wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_max_ms",
    objectType: "Generation",
    aggregate: "max",
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "Slowest wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "prompt_count",
    objectType: "Prompt",
    aggregate: "count",
    unit: "prompts",
    description: "Number of prompts recorded.",
    tags: ["volume"],
  },
  {
    name: "project_count",
    objectType: "Project",
    aggregate: "count",
    unit: "projects",
    description: "Number of projects (spaces) recorded.",
    tags: ["volume"],
  },
  {
    name: "user_count",
    objectType: "User",
    aggregate: "count",
    unit: "users",
    description: "Number of users recorded.",
    tags: ["volume"],
  },
  {
    name: "model_count",
    objectType: "Model",
    aggregate: "count",
    unit: "models",
    description: "Number of distinct models used.",
    tags: ["volume"],
  },
  {
    name: "asset_count",
    objectType: "Asset",
    aggregate: "count",
    unit: "assets",
    description: "Number of assets in any state.",
    tags: ["volume"],
  },
  {
    name: "asset_bytes_total",
    objectType: "Asset",
    aggregate: "sum",
    property: "bytes",
    unit: "bytes",
    description: "Total size of all assets whose size is known.",
    tags: ["volume", "storage"],
  },
  {
    name: "asset_published_bytes_total",
    objectType: "Asset",
    aggregate: "sum",
    property: "bytes",
    where: { status: "published" },
    unit: "bytes",
    description: "Total size of published assets whose size is known.",
    tags: ["volume", "storage"],
  },
  {
    name: "asset_bytes_max",
    objectType: "Asset",
    aggregate: "max",
    property: "bytes",
    unit: "bytes",
    description: "Size of the largest asset whose size is known.",
    tags: ["storage"],
  },
  {
    name: "asset_bytes_min",
    objectType: "Asset",
    aggregate: "min",
    property: "bytes",
    unit: "bytes",
    description: "Size of the smallest asset whose size is known.",
    tags: ["storage"],
  },
  {
    name: "asset_bytes_avg",
    objectType: "Asset",
    aggregate: "avg",
    property: "bytes",
    unit: "bytes",
    description: "Mean size of assets whose size is known.",
    tags: ["storage"],
  },
  {
    name: "generation_latency_min_ms",
    objectType: "Generation",
    aggregate: "min",
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "Fastest wall time of generations that ended done.",
    tags: ["kpi", "latency"],
  },
  {
    name: "generation_latency_total_ms",
    objectType: "Generation",
    aggregate: "sum",
    property: "latencyMs",
    where: { status: "done" },
    unit: "ms",
    description: "Total wall time spent on generations that ended done.",
    tags: ["latency", "volume"],
  },
]);

/** Add Conjure's object types, links and metrics to an ontology (a new one if none is given). */
export function seedConjureOntology(ontology = new Ontology()) {
  for (const t of CONJURE_OBJECT_TYPES) if (!ontology.getObjectType(t.name)) ontology.registerObjectType(t);
  for (const l of CONJURE_LINK_TYPES) if (!ontology.getLinkType(l.name)) ontology.registerLinkType(l);
  for (const m of CONJURE_METRICS) if (!ontology.getMetric(m.name)) ontology.registerMetric(m);
  return ontology;
}

// Where Conjure's ontology data comes from and who reads it. The ids name real files and routes.
export const CONJURE_LINEAGE_NODES = Object.freeze([
  { id: "source:workspace/conjure.json", description: "Per-deliverable build record written by the engine (src/workspace.js)", owner: "engine" },
  { id: "source:workspace/transcript.jsonl", description: "Per-deliverable model transcript", owner: "engine" },
  { id: "source:settings/models", description: "Configured model providers (src/llm-registry.js, src/settings.js)", owner: "settings" },
  { id: "source:access/users", description: "Users and product keys (src/access.js)", owner: "access" },
  { id: "transformation:engine.run", description: "Build run: prompt -> plan -> files -> verification (src/engine.js)" },
  { id: "transformation:workspace.files", description: "Files a run left in its deliverable folder (src/workspace.js)" },
  { id: "consumer:api/history", description: "GET /api/history" },
  { id: "consumer:api/status", description: "GET /api/status (plan usage)" },
  { id: "consumer:api/download", description: "GET /api/download (zipped deliverable)" },
]);

export const CONJURE_LINEAGE_EDGES = Object.freeze([
  ["source:workspace/conjure.json", "transformation:engine.run"],
  ["source:workspace/transcript.jsonl", "transformation:engine.run"],
  ["transformation:engine.run", nodeId.object("Generation")],
  ["transformation:engine.run", nodeId.object("Prompt")],
  ["source:settings/models", nodeId.object("Model")],
  ["source:access/users", nodeId.object("User")],
  ["transformation:workspace.files", nodeId.object("Asset")],
  ["transformation:engine.run", "transformation:workspace.files"],
  [nodeId.object("Generation"), "consumer:api/history"],
  [nodeId.object("Prompt"), "consumer:api/history"],
  [nodeId.metric("generation_count"), "consumer:api/status"],
  [nodeId.object("Asset"), "consumer:api/download"],
]);

/** Lineage for Conjure: the governed graph derived from the ontology plus its real sources and consumers. */
export function seedConjureLineage(ontology, lineage = new Lineage({ now: ontology.now })) {
  lineage.syncFromOntology(ontology);
  for (const n of CONJURE_LINEAGE_NODES) lineage.addNode(n);
  for (const [a, b] of CONJURE_LINEAGE_EDGES) lineage.addEdge(a, b);
  return lineage;
}

// ---- governance: who may see what, and the actions agents may take ----

/**
 * Owners and admins see every row; members see their own users, prompts and generations.
 * A generation's error text can hold internal paths and model output, so only owners and
 * admins read it. Asset and Model rows are open to any signed-in principal.
 */
export const CONJURE_POLICIES = Object.freeze({
  rows: [
    { name: "staff-all-users", objectType: "User", roles: ["owner", "admin"] },
    { name: "member-self", objectType: "User", roles: ["member"], where: { id: "$principal.id" } },
    { name: "staff-all-prompts", objectType: "Prompt", roles: ["owner", "admin"] },
    { name: "member-own-prompts", objectType: "Prompt", roles: ["member"], where: { userId: "$principal.id" } },
    { name: "staff-all-generations", objectType: "Generation", roles: ["owner", "admin"] },
    { name: "member-own-generations", objectType: "Generation", roles: ["member"], where: { userId: "$principal.id" } },
  ],
  columns: [
    { objectType: "Generation", property: "error", read: ["owner", "admin"], write: ["owner", "admin"] },
    { objectType: "User", property: "plan", read: ["owner", "admin", "member"], write: ["owner"] },
    { objectType: "User", property: "blocked", read: ["owner", "admin"], write: ["owner", "admin"] },
  ],
});

/** Plan for regenerate: a new queued Generation for the same prompt, on the same or a chosen model. */
function planRegenerate({ now, params, principal, target, ontology }) {
  const prompt = ontology.linked("fromPrompt", "Generation", target.id)[0]?.object;
  const prevModel = ontology.linked("usesModel", "Generation", target.id)[0]?.object;
  const modelId = params.modelId ?? prevModel?.id;
  if (params.modelId !== undefined && !ontology.hasObject("Model", params.modelId)) {
    throw new OntologyError("precondition_failed", `regenerate: model ${JSON.stringify(params.modelId)} does not exist`);
  }
  let n = 1;
  while (ontology.hasObject("Generation", `${target.id}-r${n}`)) n++;
  const id = `${target.id}-r${n}`;
  const ops = [{
    op: "put",
    type: "Generation",
    object: { id, status: "queued", verified: false, latencyMs: null, startedAt: now, finishedAt: null, userId: principal.id },
  }];
  if (prompt) ops.push({ op: "link", link: "fromPrompt", source: id, target: prompt.id });
  if (modelId !== undefined) ops.push({ op: "link", link: "usesModel", source: id, target: modelId });
  return ops;
}

export const CONJURE_ACTIONS = Object.freeze([
  {
    name: "regenerate",
    objectType: "Generation",
    description: "Queue a new generation for the same prompt, optionally on another model",
    roles: ["owner", "admin", "member"],
    parameters: { modelId: { type: "string", maxLength: 256, description: "Model.id to run on; defaults to the original model" } },
    preconditions: [{ where: { status: { in: ["done", "failed", "cancelled"] } }, message: "only a finished generation can be regenerated" }],
    plan: planRegenerate,
  },
  {
    name: "publish_asset",
    objectType: "Asset",
    description: "Publish a draft asset",
    roles: ["owner", "admin"],
    parameters: { note: { type: "string", maxLength: 500 } },
    preconditions: [{ where: { status: "draft" }, message: "only a draft asset can be published" }],
    set: { status: "published", publishedAt: "$now" },
  },
  {
    name: "archive_asset",
    objectType: "Asset",
    description: "Archive an asset so it is no longer offered",
    roles: ["owner", "admin"],
    parameters: { reason: { type: "string", maxLength: 500 } },
    preconditions: [{ where: { status: { ne: "archived" } }, message: "the asset is already archived" }],
    set: { status: "archived", archivedAt: "$now" },
  },
  {
    name: "restore_asset",
    objectType: "Asset",
    description: "Restore an archived asset to draft",
    roles: ["owner", "admin"],
    parameters: { reason: { type: "string", maxLength: 500 } },
    preconditions: [{ where: { status: "archived" }, message: "only an archived asset can be restored" }],
    set: { status: "draft", archivedAt: null },
  },
  {
    name: "unpublish_asset",
    objectType: "Asset",
    description: "Withdraw a published asset back to draft",
    roles: ["owner", "admin"],
    parameters: { reason: { type: "string", maxLength: 500 } },
    preconditions: [{ where: { status: "published" }, message: "only a published asset can be unpublished" }],
    set: { status: "draft", publishedAt: null },
  },
  {
    name: "cancel_generation",
    objectType: "Generation",
    description: "Cancel a queued or running generation",
    roles: ["owner", "admin", "member"],
    parameters: { reason: { type: "string", maxLength: 500 } },
    preconditions: [{ where: { status: { in: ["queued", "running"] } }, message: "only a queued or running generation can be cancelled" }],
    set: { status: "cancelled" },
  },
  {
    name: "requeue_generation",
    objectType: "Generation",
    description: "Put a failed or cancelled generation back in the queue",
    roles: ["owner", "admin", "member"],
    parameters: { reason: { type: "string", maxLength: 500 } },
    preconditions: [{ where: { status: { in: ["failed", "cancelled"] } }, message: "only a failed or cancelled generation can be requeued" }],
    set: { status: "queued", error: null, finishedAt: null, latencyMs: null },
  },
  {
    name: "block_user",
    objectType: "User",
    description: "Block a user so they can no longer act",
    roles: ["owner", "admin"],
    parameters: { reason: { type: "string", maxLength: 500 } },
    preconditions: [{ where: { blocked: { ne: true } }, message: "the user is already blocked" }],
    set: { blocked: true },
  },
  {
    name: "unblock_user",
    objectType: "User",
    description: "Lift a block on a user",
    roles: ["owner", "admin"],
    parameters: { reason: { type: "string", maxLength: 500 } },
    preconditions: [{ where: { blocked: true }, message: "only a blocked user can be unblocked" }],
    set: { blocked: false },
  },
]);

/** Conjure's governed action surface: policies plus the three seeded actions, over one ontology. */
export function seedConjureActions(ontology, { policies = new PolicySet(CONJURE_POLICIES), audit } = {}) {
  const actions = new ActionRegistry({ ontology, policies, audit });
  for (const a of CONJURE_ACTIONS) actions.register(a);
  return actions;
}
