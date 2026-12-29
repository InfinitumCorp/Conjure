// Metrics for a flat build folder (conjure's own --out dir): every <dir>/conjure.json is loaded
// into an in-memory Conjure ontology and the governed metrics are read from it.
import fs from "node:fs/promises";
import path from "node:path";
import { Ontology } from "./registry.js";
import { QueryEngine } from "./query.js";
import { seedConjureOntology } from "./conjure.js";
import { ingestBuild, MAX_BUILDS_PER_SPACE } from "./ingest.js";

const MAX_MANIFEST_BYTES = 1024 * 1024;

export async function buildStats(root) {
  const ontology = seedConjureOntology(new Ontology());
  const entries = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  let skipped = 0;
  let builds = 0;
  for (const e of entries.filter((d) => d.isDirectory()).slice(0, MAX_BUILDS_PER_SPACE)) {
    let manifest;
    try {
      const file = path.join(root, e.name, "conjure.json");
      const st = await fs.lstat(file);
      if (!st.isFile() || st.size > MAX_MANIFEST_BYTES) {
        skipped++; // symlink, special file or oversized manifest: never read it
        continue;
      }
      manifest = JSON.parse(await fs.readFile(file, "utf8"));
    } catch {
      continue; // not a build folder
    }
    try {
      ingestBuild(ontology, { space: "local", dir: e.name, manifest, userId: "local" });
      builds++;
    } catch {
      skipped++;
    }
  }
  const q = new QueryEngine({ ontology });
  const m = (name, opts) => q.aggregate(name, opts);
  return {
    builds,
    skipped,
    count: m("generation_count").value,
    successRate: m("generation_success_rate").value,
    latencyAvgMs: m("generation_latency_avg_ms").value,
    latencyP95Ms: m("generation_latency_p95_ms").value,
    byModel: m("generation_count", { groupByLink: { link: "usesModel", property: "name" } }),
  };
}
