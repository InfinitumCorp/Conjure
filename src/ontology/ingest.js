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
const MAX_FILE_NAME = 512;

const MIME = Object.freeze({
  html: "text/html", htm: "text/html", css: "text/css", js: "text/javascript", mjs: "text/javascript",
  json: "application/json", md: "text/markdown", txt: "text/plain", svg: "image/svg+xml",
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  py: "text/x-python", ts: "text/typescript", csv: "text/csv", xml: "application/xml",
});

// "./a.html", "a.html" and "sub//a.html" name the same file once cleaned; "" / "." / ".." escapes are rejected.
export const cleanFile = (f) => {
  if (typeof f !== "string" || !f || f.length > MAX_FILE_NAME || f.includes("\0")) return null;
  const n = path.posix.normalize(f.replace(/\\/g, "/")).replace(/\/+$/, "");
  return n === "" || n === "." || n === ".." || n.startsWith("../") || n.startsWith("/") || path.win32.isAbsolute(f) ? null : n;
};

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
  // Every row id below embeds the key; reject up front so no User/Project is written for an unusable build.
  if (`p:${key}`.length > 256 || String(userId).length > 256 || String(space).length > 256) throw new RangeError("build id too long for the ontology");
  const createdAt = iso(manifest.createdAt) ?? new Date(0).toISOString();
  const last = Array.isArray(manifest.history) ? manifest.history.at(-1) : null;
  const finishedAt = iso(last?.at) ?? createdAt;
  const duration = Number.isFinite(manifest.durationMs) && manifest.durationMs >= 0 ? Math.round(manifest.durationMs) : null;
  const startedAt = duration === null ? createdAt : new Date(Date.parse(createdAt) - duration).toISOString();
  const ok = manifest.verification?.ok === true;

  if (!ontology.hasObject("User", userId)) {
    ontology.putObject("User", { id: userId, role: "member", createdAt });
  }

  if (!ontology.hasObject("Project", space)) {
    ontology.putObject("Project", { id: space, name: `${userId} builds`, ownerId: userId, createdAt });
  }

  const promptId = `p:${key}`;
  ontology.putObject("Prompt", { id: promptId, text: String(manifest.intent ?? "").slice(0, MAX_TEXT) || "(no intent recorded)", userId, createdAt });

  const provider = typeof manifest.provider === "string" && manifest.provider ? manifest.provider.slice(0, 100) : "unknown";
  const modelName = typeof manifest.model === "string" && manifest.model ? manifest.model.slice(0, 100) : "unknown";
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

  const files = (Array.isArray(manifest.files) ? manifest.files : []).map(cleanFile).filter((f) => f !== null).filter((f, i, all) => all.indexOf(f) === i).filter((f) => `a:${key}/${f}`.length <= 256).slice(0, MAX_FILES_PER_BUILD); // an over-long id would throw after the Generation was written
  const assets = [];
  for (const file of files) {
    const id = `a:${key}/${file}`;
    const prev = ontology.getObject("Asset", id);
    let bytes;
    try { bytes = bytesOf?.(file); } catch { bytes = undefined; }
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
  // A refined build can drop files; their Assets would otherwise linger as ghosts.
  const keep = new Set(assets);
  for (const old of ontology.linked("producesAsset", "Generation", genId)) {
    if (!keep.has(old.object.id)) ontology.deleteObject("Asset", old.object.id);
  }
  return { generation: genId, assets };
}

const MAX_MANIFEST_BYTES = 1024 * 1024;

/**
 * Scan OUT/<space>/<dir>/conjure.json for the given spaces and ingest every build found. A build
 * whose record is unreadable or invalid is skipped and counted, never fatal.
 * @param {{ ontology: any, lineage?: any, root: string, spaces?: string[], userIdForSpace?: (space: string) => string }} opts
 */
export async function ingestBuilds({ ontology, lineage, root, spaces, userIdForSpace = (s) => s }) {
  const found = { spaces: 0, builds: 0, assets: 0, skipped: 0, pruned: 0 };
  let latest = null;
  // A folder that is simply gone counts as empty (its builds were deleted); any other read error
  // (permissions, I/O) is "unknown", and nothing is pruned for it.
  const readDirs = async (dir) => {
    try {
      return (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory());
    } catch (err) {
      return err?.code === "ENOENT" ? [] : null;
    }
  };
  let list = spaces;
  if (!list) {
    const top = await readDirs(root);
    list = top === null ? [] : [...new Set([...top.map((e) => e.name), ...spacesInOntology(ontology)])];
  }
  for (const space of list) {
    // A space name is one folder under root; "..", "." or a separator would read outside it.
    if (typeof space !== "string" || !space || space === "." || space === ".." || /[\\/\0]/.test(space)) {
      found.skipped++;
      continue;
    }
    const base = path.join(root, space);
    const all = await readDirs(base);
    const dirs = (all ?? []).slice(0, MAX_BUILDS_PER_SPACE);
    const seen = new Set();
    let any = false;
    for (const d of dirs) {
      let manifest;
      try {
        const mp = path.join(base, d.name, "conjure.json");
        const mst = await fs.lstat(mp); // a symlinked or oversized record is not a build record
        if (!mst.isFile() || mst.size > MAX_MANIFEST_BYTES) {
          found.skipped++;
          continue;
        }
        manifest = JSON.parse(await fs.readFile(mp, "utf8"));
      } catch {
        continue; // not a build folder
      }
      try {
        const sizes = new Map();
        for (const f of Array.isArray(manifest.files) ? manifest.files.slice(0, MAX_FILES_PER_BUILD) : []) {
          const clean = cleanFile(f);
          if (clean === null) continue;
          const st = await fs.lstat(path.join(base, d.name, clean)).catch(() => null); // lstat: a symlink must not leak its target size
          if (st?.isFile()) sizes.set(clean, st.size);
        }
        const out = ingestBuild(ontology, { space, dir: d.name, manifest, userId: userIdForSpace(space), bytesOf: (f) => sizes.get(f) });
        seen.add(d.name);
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
    // A build is gone when its folder (or record) no longer exists; only prune on a trustworthy listing.
    if (all !== null && all.length <= MAX_BUILDS_PER_SPACE) found.pruned += pruneSpace(ontology, space, seen);
  }
  if (lineage && latest) {
    for (const id of ["transformation:engine.run", "transformation:workspace.files", "source:workspace/conjure.json"]) {
      if (lineage.getNode(id)) lineage.recordRun(id, latest);
    }
  }
  return found;
}

const spacesInOntology = (ontology) => {
  const out = new Set();
  for (const g of ontology.listObjects("Generation")) {
    const m = /^g:([^/]+)\//.exec(g.id);
    if (m) out.add(m[1]);
  }
  return out;
};

/**
 * Remove the Generation, Prompt and Assets of builds in `space` that are no longer on disk (their
 * folder is not in `seen`). Models and the Project stay: they are shared. Returns how many builds went.
 */
export function pruneSpace(ontology, space, seen) {
  const prefix = `g:${space}/`;
  let n = 0;
  for (const g of ontology.listObjects("Generation")) {
    if (!g.id.startsWith(prefix)) continue;
    const dir = g.id.slice(prefix.length).split("/")[0];
    if (seen.has(dir)) continue;
    for (const a of ontology.linked("producesAsset", "Generation", g.id)) ontology.deleteObject("Asset", a.object.id);
    ontology.deleteObject("Prompt", `p:${space}/${dir}`);
    ontology.deleteObject("Generation", g.id);
    n++;
  }
  return n;
}
