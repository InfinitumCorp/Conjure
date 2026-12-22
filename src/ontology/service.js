// One running ontology for the server: the registry, its lineage, the governed actions and the
// audit log, persisted as JSON in the server's data folder (CONJURE_DATA/ontology/).
//
//   ontology.json  object/link/metric definitions plus every object and link (conjure-ontology/1)
//   lineage.json   the provenance graph (conjure-lineage/1)
//   audit.json     the hash-chained action log (conjure-audit/1), mode 0600
//
// Missing files are seeded from Conjure's domain (src/ontology/conjure.js). A stored ontology
// gains any seeded type it lacks, so new releases can add types without a migration step.
// A stored audit log that fails verification is never overwritten: reads keep working and every
// action is refused until an operator looks at it.
import fs from "node:fs/promises";
import path from "node:path";
import { Ontology, OntologyError } from "./registry.js";
import { Lineage } from "./lineage.js";
import { AuditLog, PolicySet } from "./actions.js";
import { QueryEngine } from "./query.js";
import { ingestBuilds } from "./ingest.js";
import { seedConjureOntology, seedConjureLineage, seedConjureActions, CONJURE_POLICIES, CONJURE_LINEAGE_NODES, CONJURE_LINEAGE_EDGES } from "./conjure.js";

const exists = async (file) => fs.access(file).then(() => true, () => false);

export class OntologyService {
  /** @param {{ dir: string, now?: () => Date }} opts */
  constructor({ dir, now } = {}) {
    if (typeof dir !== "string" || !dir) throw new TypeError("OntologyService needs a data folder");
    this.dir = dir;
    this.now = now;
    this.files = { ontology: path.join(dir, "ontology.json"), lineage: path.join(dir, "lineage.json"), audit: path.join(dir, "audit.json") };
    this.auditError = null;
    this.#writes = Promise.resolve();
  }

  #writes;

  async load() {
    const opts = this.now ? { now: this.now } : undefined;
    this.ontology = (await exists(this.files.ontology)) ? await Ontology.load(this.files.ontology, opts) : new Ontology(opts);
    seedConjureOntology(this.ontology);

    if (await exists(this.files.lineage)) {
      this.lineage = await Lineage.load(this.files.lineage, opts);
      this.lineage.syncFromOntology(this.ontology);
      for (const n of CONJURE_LINEAGE_NODES) if (!this.lineage.getNode(n.id)) this.lineage.addNode(n);
      for (const [a, b] of CONJURE_LINEAGE_EDGES) if (!this.lineage.listEdges().some((e) => e.from === a && e.to === b)) this.lineage.addEdge(a, b);
    } else {
      this.lineage = seedConjureLineage(this.ontology, new Lineage(opts));
    }

    let audit;
    if (await exists(this.files.audit)) {
      try {
        audit = await AuditLog.load(this.files.audit, opts);
      } catch (err) {
        // Kept as found: the broken file is evidence. Actions stay off until it is dealt with.
        this.auditError = err instanceof OntologyError ? err.message : `audit log unreadable: ${err.message}`;
        audit = new AuditLog(opts);
      }
    }
    this.policies = new PolicySet(CONJURE_POLICIES);
    this.actions = seedConjureActions(this.ontology, { policies: this.policies, audit });
    this.query = new QueryEngine({ ontology: this.ontology, policies: this.policies });
    await fs.mkdir(this.dir, { recursive: true });
    await this.#queue(["ontology", "lineage"]);
    return this;
  }

  /** Saves run one after another, so two quick actions can't interleave their writes. */
  #queue(which) {
    const run = async () => {
      if (which.includes("ontology")) await this.ontology.save(this.files.ontology);
      if (which.includes("lineage")) await this.lineage.save(this.files.lineage);
      if (which.includes("audit") && !this.auditError) await this.actions.audit.save(this.files.audit);
    };
    this.#writes = this.#writes.then(run, run);
    return this.#writes;
  }

  /**
   * Load real builds (root/<space>/<dir>/conjure.json) into the ontology and save it. Safe to repeat:
   * rows are replaced by id and assets keep the status an action gave them.
   */
  async ingest({ root, spaces, userIdForSpace } = {}) {
    const out = await ingestBuilds({ ontology: this.ontology, lineage: this.lineage, root, spaces, userIdForSpace });
    await this.#queue(["ontology", "lineage"]);
    this.lastIngest = { at: new Date().toISOString(), result: out };
    return out;
  }

  /** The most recent ingest or re-ingest of this process, or null before the first one. */
  ingestStatus() {
    return { configured: Boolean(this.ingestSource?.root), last: this.lastIngest ? { at: this.lastIngest.at, ...this.lastIngest.result } : null };
  }

  /** Where real builds live, set by the server so staff can re-ingest on demand. */
  setIngestSource(source) {
    this.ingestSource = source;
    return this;
  }

  /** Re-scan the configured build folder (and prune builds deleted from disk). */
  async reingest() {
    if (!this.ingestSource?.root) throw new OntologyError("not_found", "no build folder is configured for ingest");
    return this.ingest(this.ingestSource);
  }

  /** Wait for every pending save (tests, shutdown). */
  flush() {
    return this.#writes;
  }

  /**
   * Run a governed action for a principal and persist the result. Every attempt is audited
   * (denied, rejected, dry run, committed), so the audit log is saved whatever the outcome.
   */
  async runAction(name, { principal, target, params, dryRun = false }) {
    if (this.auditError) throw new OntologyError("audit_unavailable", "actions are off: the stored audit log failed verification");
    const before = this.actions.audit.length;
    try {
      const out = this.actions.run(name, { principal, target, params, dryRun });
      await this.#queue(out.outcome === "committed" ? ["ontology", "audit"] : ["audit"]);
      return out;
    } catch (err) {
      if (this.actions.audit.length !== before) await this.#queue(["audit"]);
      throw err;
    }
  }

  /** Schema summary: object types, link types, metrics and the actions this principal may run. */
  schema(principal) {
    return {
      objectTypes: this.ontology.listObjectTypes(),
      linkTypes: this.ontology.listLinkTypes(),
      metrics: this.ontology.listMetrics(),
      actions: this.actions.list(principal),
      revision: this.ontology.revision,
      audit: { length: this.actions.audit.length, ok: !this.auditError, ...(this.auditError ? { error: this.auditError } : {}) },
    };
  }

  /** Every MCP-style tool an agent acting as `principal` may call: the read tools plus its actions. */
  tools(principal) {
    return [...this.query.toolDescriptors(), ...this.actions.toolDescriptors(principal)];
  }

  /** Call a tool from tools(); the principal is the authenticated caller, never part of the input. */
  async callTool(name, input = {}, principal) {
    if (typeof name === "string" && name.startsWith("ontology.action.")) {
      if (input === null || typeof input !== "object" || Array.isArray(input)) throw new OntologyError("invalid_query", "tool input must be an object");
      if (Object.prototype.hasOwnProperty.call(input, "principal")) throw new OntologyError("invalid_query", "principal cannot be passed in tool input");
      const extra = Object.keys(input).filter((k) => !["target", "params", "dryRun"].includes(k));
      if (extra.length) throw new OntologyError("invalid_params", `unknown tool input ${extra.map((k) => JSON.stringify(k)).join(", ")}`);
      if (input.dryRun !== undefined && typeof input.dryRun !== "boolean") throw new OntologyError("invalid_query", "dryRun must be true or false");
      return this.runAction(name.slice("ontology.action.".length), { principal, target: input.target, params: input.params, dryRun: input.dryRun === true });
    }
    return this.query.callTool(name, input, principal);
  }
}
