// Staff preferences. Missing file means every setting is at its default.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export function conjureDataDir() {
  return path.resolve(process.env.CONJURE_DATA || "conjure-data");
}

export class SettingsStore {
  constructor(file) {
    this.file = file;
    this.data = { geoRouting: false };
    // Saves run one after another: two toggles at once must not share a temp file.
    this.writing = Promise.resolve();
  }

  async load() {
    // A missing file is the normal first run. A file that exists but cannot be read or parsed still
    // loads as defaults (the server keeps starting), but it is named on the server log so a switch
    // that turned itself off is visible. The next save rewrites the file.
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, "utf8"));
      this.data.geoRouting = parsed?.geoRouting === true;
    } catch (err) {
      this.data.geoRouting = false;
      if (err?.code !== "ENOENT") {
        const reason = err instanceof SyntaxError ? "is not valid JSON" : `could not be read (${err?.code || err?.message})`;
        console.warn(`conjure: settings file ${path.basename(this.file)} ${reason}; geo routing is off until it is saved again`);
      }
    }
    return this;
  }

  get geoRouting() {
    return this.data.geoRouting === true;
  }

  view() {
    return { geoRouting: this.geoRouting };
  }

  async setGeoRouting(on) {
    this.data.geoRouting = on === true;
    await this.save();
    return this.geoRouting;
  }

  // Queued behind the previous save; each write reads the setting when it runs, so the file
  // always holds the newest value.
  save() {
    const run = this.writing.then(() => this.writeFile());
    this.writing = run.catch(() => {});
    return run;
  }

  async writeFile() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(tmp, JSON.stringify({ geoRouting: this.geoRouting }, null, 2), { mode: 0o600 });
      await fs.rename(tmp, this.file);
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }
}
