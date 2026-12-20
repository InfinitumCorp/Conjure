// Conjure's own domain, declared once: what a prompt, a generation (a build run), an asset,
// a model, a project and a user are, how they connect, and how the headline numbers are computed.
import { Ontology } from "./registry.js";
import { Lineage, nodeId } from "./lineage.js";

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
