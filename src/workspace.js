// Sandboxed workspace: every path the model supplies is untrusted and is
// confined to the workspace root before any read or write.
import fs from "node:fs/promises";
import path from "node:path";
import { isTempOf } from "./atomic-write.js";

const MAX_FILE_BYTES = 512 * 1024;
const MAX_FILES = 60;
// Conjure's own records, which don't count toward the file limit.
const RECORDS = new Set(["conjure.json", "transcript.jsonl"]);
const RESERVED_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export class Workspace {
  constructor(root) {
    this.root = path.resolve(root);
  }

  async init() {
    await fs.mkdir(this.root, { recursive: true });
    return this;
  }

  resolve(relPath) {
    if (typeof relPath !== "string" || relPath.trim() === "") {
      throw new WorkspaceError("path must be a non-empty string");
    }
    if (relPath.includes(String.fromCharCode(0))) throw new WorkspaceError("path contains a null byte");
    // Windows device names (CON, NUL, COM1...) open a device, not a file, and break the zip on Windows.
    if (relPath.split(/[\\/]+/).some((seg) => RESERVED_NAME.test(seg))) {
      throw new WorkspaceError(`reserved file name: ${relPath}`);
    }
    // Treat "\" as a separator on every OS, so "..\x" cannot escape on Linux,
    // and reject drive-letter and rooted paths outright.
    const norm = relPath.replace(/\\/g, "/");
    if (/^[a-zA-Z]:/.test(norm) || norm.startsWith("/")) {
      throw new WorkspaceError(`path escapes the workspace: ${relPath}`);
    }
    const target = path.resolve(this.root, norm);
    const rel = path.relative(this.root, target);
    if (rel === "" || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) {
      throw new WorkspaceError(`path escapes the workspace: ${relPath}`);
    }
    return target;
  }

  async write(relPath, contents) {
    if (typeof contents !== "string") throw new WorkspaceError("contents must be a string");
    if (Buffer.byteLength(contents) > MAX_FILE_BYTES) {
      throw new WorkspaceError(`file too large (max ${MAX_FILE_BYTES} bytes)`);
    }
    const target = this.resolve(relPath);
    const existing = (await this.list()).filter((f) => !RECORDS.has(f));
    const rel = this.rel(target);
    if (!RECORDS.has(rel) && !existing.includes(rel) && existing.length >= MAX_FILES) {
      throw new WorkspaceError(`too many files (max ${MAX_FILES})`);
    }
    const missing = await this.missingFolders(path.dirname(target));
    try {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, contents, "utf8");
    } catch (err) {
      // Folders made for a file that was never written would block a later file of the same
      // name. rmdir only removes an empty one; the original failure is the one to report.
      for (const dir of missing) await fs.rmdir(dir).catch(() => {});
      throw err;
    }
    return rel;
  }

  /** The folders between the root and `dir` that don't exist yet, deepest first. */
  async missingFolders(dir) {
    const missing = [];
    for (let d = dir; d !== this.root; d = path.dirname(d)) {
      try {
        await fs.stat(d);
        break;
      } catch {
        missing.push(d);
      }
    }
    return missing;
  }

  async read(relPath) {
    return fs.readFile(this.resolve(relPath), "utf8");
  }

  async list() {
    return (await this.entries()).files;
  }

  /** Every file and every folder below the root, sorted, so a folder comes before what is in it. */
  async entries() {
    const files = [];
    const folders = [];
    const walk = async (dir) => {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          folders.push(this.rel(full));
          await walk(full);
        // A half-written record left by a killed process is not one of the build's files.
        } else if (dir !== this.root || !isTempOf(e.name, "conjure.json")) files.push(this.rel(full));
      }
    };
    await walk(this.root);
    return { files: files.sort(), folders: folders.sort() };
  }

  rel(full) {
    return path.relative(this.root, full).split(path.sep).join("/");
  }
}

export class WorkspaceError extends Error {}
