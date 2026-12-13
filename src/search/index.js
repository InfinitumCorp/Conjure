// Conjure Search as a service: the model, Yandex search and the crawler wired together, with a short
// cache so a repeated question (a product retrying, a refreshed page) doesn't search and crawl twice.
import { modelSetup } from "../predict/service.js";
import { fetchPage } from "./crawl.js";
import { research, asBrief } from "./research.js";
import { searchConfigured as yandexConfigured, yandexSearch } from "./yandex.js";
import { veilSearch, veilUrl } from "./veil.js";

/** True when this server can search the web: Yandex Search, VEIL Search, or both. */
export function searchConfigured(env = process.env) {
  if (env.CONJURE_SEARCH === "off") return false;
  return yandexConfigured(env) || Boolean(veilUrl(env));
}

/** Yandex first when it's set up (it signs with the VM's account); VEIL takes over if Yandex fails or isn't set. */
export async function webSearch(query, o = {}) {
  const env = o.env ?? process.env;
  const veil = Boolean(veilUrl(env));
  if (yandexConfigured(env)) {
    try {
      return await yandexSearch(query, o);
    } catch (err) {
      if (!veil || o.signal?.aborted) throw err;
    }
  }
  return veilSearch(query, o);
}

const CACHE_MS = 10 * 60_000;
const CACHE_MAX = 200;

export class SearchService {
  /**
   * @param {{ search?: Function, fetchPage?: Function, complete?: Function, configured?: () => boolean,
   *   research?: typeof research, now?: () => number, cacheMs?: number, cacheMax?: number }} [deps] tests swap these
   */
  constructor(deps = {}) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.cacheMs = deps.cacheMs ?? CACHE_MS;
    this.cacheMax = Math.max(1, deps.cacheMax ?? CACHE_MAX);
    this.cache = new Map(); // question -> { at, result }; insertion order = least recently stored first
    this.inflight = new Map(); // question -> shared run (see #share) so identical concurrent asks research once
  }

  get configured() {
    return this.deps.configured ? this.deps.configured() : searchConfigured();
  }

  /** The model's one-shot completion, or null in mock mode (search needs a real model). */
  complete() {
    if (this.deps.complete) return this.deps.complete;
    const setup = modelSetup();
    return setup.mode === "mock" ? null : setup.complete;
  }

  /**
   * Answers a question from the web. Throws with a readable message when search isn't available.
   * @param {string} question
   * @param {{ onEvent?: (e: object) => void, signal?: AbortSignal, fresh?: boolean }} [o]
   */
  async ask(question, { onEvent = () => {}, signal, fresh = false } = {}) {
    if (!this.configured) throw Object.assign(new Error("Web search isn't switched on for this server."), { status: 503 });
    const complete = this.complete();
    if (!complete) throw Object.assign(new Error("Web search needs a live model; this server is in offline mode."), { status: 503 });
    const key = `${fresh ? "f:" : ""}${String(question).trim().toLowerCase().replace(/\s+/g, " ")}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.cacheMs) {
      // A copy, so a caller that edits its answer can't change what the next caller is served.
      const r = { ...structuredClone(hit.result), cached: true };
      onEvent({ type: "sources", sources: r.sources });
      onEvent({ type: "answer", ...r });
      return r;
    }
    if (hit) this.cache.delete(key); // expired
    signal?.throwIfAborted();
    let run = this.inflight.get(key);
    if (!run) run = this.#start(key, question, complete, fresh);
    return this.#join(run, onEvent, signal);
  }

  /** Starts one research run that every concurrent caller of the same question shares. */
  #start(key, question, complete, fresh) {
    const controller = new AbortController();
    const run = { key, controller, subscribers: new Set(), events: [], promise: null };
    const fanOut = (e) => {
      run.events.push(e);
      for (const fn of run.subscribers) {
        try {
          fn(e);
        } catch {
          // one caller's broken stream must not stop the others
        }
      }
    };
    run.promise = (async () => {
      try {
        const result = await (this.deps.research ?? research)(question, {
          complete,
          search: this.deps.search ?? ((q, o) => webSearch(q, o)),
          fetchPage: this.deps.fetchPage ?? fetchPage,
          onEvent: fanOut,
          signal: controller.signal,
          fresh,
        });
        // Re-insert so a refreshed answer moves to the newest slot instead of keeping its old place at the front.
        this.cache.delete(key);
        this.cache.set(key, { at: this.now(), result: structuredClone(result) });
        const t = this.now();
        for (const [k, e] of this.cache) if (t - e.at >= this.cacheMs) this.cache.delete(k);
        while (this.cache.size > this.cacheMax) this.cache.delete(this.cache.keys().next().value);
        return result;
      } finally {
        if (this.inflight.get(key) === run) this.inflight.delete(key);
      }
    })();
    run.promise.catch(() => {}); // callers that are still waiting see the error; nobody left means nothing to report
    this.inflight.set(key, run);
    return run;
  }

  /**
   * Waits on a shared run for one caller. Events seen so far are replayed, so a late joiner still gets the
   * sources. The caller's abort only detaches that caller; the run is cancelled once every caller has left.
   */
  async #join(run, onEvent, signal) {
    for (const e of run.events) onEvent(e);
    const sub = (e) => onEvent(e); // its own entry, even when two callers pass the same function
    run.subscribers.add(sub);
    let onAbort;
    const aborted = new Promise((_, reject) => {
      if (!signal) return;
      onAbort = () => reject(signal.reason ?? new DOMException("This operation was aborted", "AbortError"));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    aborted.catch(() => {});
    try {
      const result = await Promise.race([run.promise, aborted]);
      return structuredClone(result); // each caller gets its own copy to edit
    } finally {
      run.subscribers.delete(sub);
      if (onAbort) signal.removeEventListener("abort", onAbort);
      if (run.subscribers.size === 0 && !run.controller.signal.aborted && signal?.aborted) {
        // Unlist first, so a caller arriving now starts a fresh run instead of joining a cancelled one.
        if (this.inflight.get(run.key) === run) this.inflight.delete(run.key);
        run.controller.abort(signal.reason);
      }
    }
  }

  /** For forecasts: the research plus a plain-text brief to seed the simulation. */
  async brief(question, { signal } = {}) {
    const r = await this.ask(question, { signal });
    return { ...r, brief: asBrief(r) };
  }
}
