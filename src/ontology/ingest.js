// Loads Conjure's real builds into the ontology: OUT/<space>/<deliverable>/conjure.json becomes
// a Prompt, a Generation, a Model, the Assets (one per file) and a Project per account, linked as
// declared in conjure.js. Running it again is safe: rows are replaced by id, an asset keeps the
// status an action gave it (published, archived), and no build is ever written to.
//
// Ids are stable and readable: p:<space>/<dir>, g:<space>/<dir>, a:<space>/<dir>/<file>,
// m:<provider>/<model>, and the project is the space itself.
import fs from "node:fs/promises";
import path from "node:path";

export const MAX_BUILDS_PER_SPACE = 5000;
export const MAX_FILES_PER_BUILD = 500;
const MAX_TEXT = 4000;

const MIME = Object.freeze({
  html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript",
  json: "application/json", md: "text/markdown", txt: "text/plain", svg: "image/svg+xml",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  py: "text/x-python", ts: "text/typescript", csv: "text/csv", xml: "application/xml",
});

const mimeOf = (file) => MIME[path.extname(file).slice(1).toLowerCase()] ?? "application/octet-stream";
const iso = (v) => {
  const t = typeof v === "string" || typeof v === "number" ? new Date(v) : null;
  return t && !Number.isNaN(t.getTime()) ? t.toISOString() : null;
};

/**
 * Put one build's rows into the ontology. Returns { generation, assets } ids.
 * @param {import("./registry.js").Ontology} ontology
 * @param {{ space: string, dir: string, manifest: object, userId?: string, bytesOf?: (file: string) => number | undefined }} build
 */
export function ingestBuild(ontology, { space, dir, manifest, userId = space, bytesOf }) {
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) throw new TypeError("manifest must be an object");
  const key = `${space}/${dir}`;
  const createdAt = iso(manifest.createdAt) ?? new Date(0).toISOString();
  const last = Array.isArray(manifest.history) ? manifest.history.at(-1) : null;
  const finishedAt = iso(last?.at) ?? createdAt;
  const duration = Number.isFinite(manifest.durationMs) && manifest.durationMs >= 0 ? Math.round(manifest.durationMs) : null;
  const startedAt = duration === null ? createdAt : new Date(Date.parse(createdAt) - duration).toISOString();
  const ok = manifest.verification?.ok === true;

  if (!ontology.hasObject("Project", space)) {
    ontology.putObject("Project", { id: space, name: `${userId} builds`, ownerId: userId, createdAt });
  }

  const promptId = `p:${key}`;
  ontology.putObject("Prompt", { id: promptId, text: String(manifest.intent ?? "").slice(0, MAX_TEXT) || "(no intent recorded)", userId, createdAt });

  const provider = typeof manifest.provider === "string" && manifest.provider ? manifest.provider : "unknown";
  const modelName = typeof manifest.model === "string" && manifest.model ? manifest.model : "unknown";
  const modelId = `m:${provider}/${modelName}`;
  if (!ontology.hasObject("Model", modelId)) ontology.putObject("Model", { id: modelId, provider, name: modelName });

  const genId = `g:${key}`;
  ontology.putObject("Generation", {
    id: genId,
    status: ok ? "done" : "failed",
    verified: ok,
    latencyMs: duration,
    startedAt,
    finishedAt,
    userId,
    error: ok ? null : "verification failed",
  });
  // A refined build can move to another model or prompt text; many-to-one links must be replaced.
  for (const [link, to] of [["fromPrompt", promptId], ["usesModel", modelId]]) {
    for (const old of ontology.linked(link, "Generation", genId)) if (old.object.id !== to) ontology.unlink(link, genId, old.object.id);
    ontology.link(link, genId, to);
  }

  const files = (Array.isArray(manifest.files) ? manifest.files : []).filter((f) => typeof f === "string" && f).slice(0, MAX_FILES_PER_BUILD);
  const assets = [];
  for (const file of files) {
    const id = `a:${key}/${file}`;
    const prev = ontology.getObject("Asset", id);
    const bytes = bytesOf?.(file);
    ontology.putObject("Asset", {
      id,
      path: `${dir}/${file}`,
      mime: mimeOf(file),
      ...(Number.isInteger(bytes) && bytes >= 0 ? { bytes } : {}),
      status: prev?.status ?? "draft",
      publishedAt: prev?.publishedAt ?? null,
      archivedAt: prev?.archivedAt ?? null,
    });
    ontology.link("producesAsset", genId, id);
    ontology.link("containsAsset", space, id);
    assets.push(id);
  }
  return { generation: genId, assets };
}

/**
 * Scan OUT/<space>/<dir>/conjure.json for the given spaces and ingest every build found. A build
 * whose record is unreadable or invalid is skipped and counted, never fatal.
 * @param {{ ontology: any, lineage?: any, root: string, spaces?: string[], userIdForSpace?: (space: string) => string }} opts
 */
export async function ingestBuilds({ ontology, lineage, root, spaces, userIdForSpace = (s) => s }) {
  const found = { spaces: 0, builds: 0, assets: 0, skipped: 0 };
  let latest = null;
  const list = spaces ?? (await fs.readdir(root, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const space of list) {
    const base = path.join(root, space);
    const dirs = (await fs.readdir(base, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).slice(0, MAX_BUILDS_PER_SPACE);
    let any = false;
    for (const d of dirs) {
      let manifest;
      try {
        manifest = JSON.parse(await fs.readFile(path.join(base, d.name, "conjure.json"), "utf8"));
      } catch {
        continue; // not a build folder
      }
      try {
        const sizes = new Map();
        for (const f of Array.isArray(manifest.files) ? manifest.files.slice(0, MAX_FILES_PER_BUILD) : []) {
          if (typeof f !== "string" || f.split(/[\\/]/).includes("..")) continue;
          const st = await fs.stat(path.join(base, d.name, f)).catch(() => null);
          if (st?.isFile()) sizes.set(f, st.size);
        }
        const out = ingestBuild(ontology, { space, dir: d.name, manifest, userId: userIdForSpace(space), bytesOf: (f) => sizes.get(f) });
        found.builds++;
        found.assets += out.assets.length;
        any = true;
        const at = iso(manifest.history?.at?.(-1)?.at) ?? iso(manifest.createdAt);
        if (at && (!latest || at > latest)) latest = at;
      } catch {
        found.skipped++;
      }
    }
    if (any) found.spaces++;
  }
  if (lineage && latest) {
    for (const id of ["transformation:engine.run", "transformation:workspace.files", "source:workspace/conjure.json"]) {
      if (lineage.getNode(id)) lineage.recordRun(id, latest);
    }
  }
  return found;
}
