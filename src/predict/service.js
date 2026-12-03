// Live prediction runs for "@conjure" mentions. Each run is the Nexus swarm engine
// (src/predict/vendor, synced from infinitum-nexus): build the world, run rounds, write a report.
// Runs are queued (CONJURE_PREDICT_CONCURRENCY at a time), saved to disk and streamed live.
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { EventEmitter } from "node:events";
import { createSimulation, step, writeReport, interview, estimateCalls, claudeComplete, ConjureError } from "./vendor/conjure.ts";
import { mockComplete, mockReportFetch } from "./mock.js";
import { openaiComplete, openaiAsAnthropicFetch } from "./openai.js";
import { mockMode } from "../config.js";
import { limitFromEnv } from "../timeout-signal.js";

const MAX_QUESTION = 500;
const MAX_CONTEXT = 30000;
const GEO_TAG = /^[A-Za-z0-9_.:@!+-]{1,64}$/;

/** Keeps a server-built geo annotation. Drops anything that is not a route label. */
function storedGeo(geo) {
  if (!geo || typeof geo !== "object") return undefined;
  const country = typeof geo.country === "string" && GEO_TAG.test(geo.country) ? geo.country : null;
  const categories = Array.isArray(geo.categories)
    ? [...new Set(geo.categories.filter((c) => typeof c === "string" && GEO_TAG.test(c)))].slice(0, 32)
    : [];
  const route = typeof geo.route === "string" && /^(country|category):[A-Za-z0-9_.:@!+-]{1,64}$/.test(geo.route) ? geo.route : null;
  if (!route) return undefined;
  return { country, categories, route };
}

/** A caller's signal reaches every model call: Stop ends the request that is in flight. */
function withSignal(complete, signal) {
  return signal ? (system, user, opts) => complete(system, user, { ...opts, signal }) : complete;
}

function withFetchSignal(fetchImpl, signal) {
  return signal ? (url, init) => fetchImpl(url, { ...init, signal }) : fetchImpl;
}

export function modelSetup({ mock, delayMs, signal } = {}) {
  const apiKey = process.env.ANTHROPIC_API_KEY || "";
  const openUrl = (process.env.CONJURE_LLM_URL || "").replace(/\/+$/, "");
  // Live only: the scripted mock runs only under CONJURE_MOCK=1 (the test suite) or when a
  // caller passes mock explicitly in code; never as a fallback for a missing model.
  const useMock = mock === true || mockMode();
  if (!useMock && !apiKey && !openUrl) throw new ConjureError("No live model is configured on this server");
  if (useMock) return { mode: "mock", model: "mock", complete: mockComplete({ delayMs }), llm: { apiKey: "mock", model: "mock", fetchImpl: mockReportFetch() } };
  if (openUrl) {
    // An open-source model on an OpenAI-compatible server (Ollama by default) takes precedence.
    const model = process.env.CONJURE_LLM_MODEL || "qwen2.5:3b";
    const cfg = { baseUrl: openUrl, model, apiKey: process.env.CONJURE_LLM_KEY || "" };
    const fetchImpl = withFetchSignal(openaiAsAnthropicFetch(cfg), signal);
    return { mode: "live", model, complete: withSignal(openaiComplete(cfg), signal), llm: { apiKey: "open", model, maxTokens: 3000, fetchImpl } };
  }
  const model = process.env.CONJURE_PREDICT_MODEL || process.env.CONJURE_MODEL || "claude-opus-5-5";
  const fetchImpl = withFetchSignal(fetch, signal);
  return { mode: "live", model, complete: claudeComplete({ apiKey, model, fetchImpl }), llm: { apiKey, model, maxTokens: 3000, fetchImpl } };
}

/** What products and the dashboard see: no API internals, the feed trimmed to what matters. */
export function publicView(rec, { full = false } = {}) {
  const sim = rec.sim;
  const view = {
    id: rec.id, product: rec.product, user: rec.user, source: rec.source, status: rec.status, error: rec.error,
    question: rec.question, mode: rec.mode, createdAt: rec.createdAt, startedAt: rec.startedAt, finishedAt: rec.finishedAt,
    round: sim?.round ?? 0, rounds: sim?.rounds ?? rec.rounds, agents: sim?.personas.length ?? rec.agents,
    poles: sim?.poles, stats: sim?.stats ?? [], report: sim?.report ? { ...sim.report, steps: undefined } : undefined,
    calls: sim?.calls ?? 0, maxCalls: sim?.maxCalls,
    research: rec.research || undefined,
    sources: rec.sources,
  };
  if (rec.geo) view.geo = rec.geo;
  if (full && sim) {
    view.summary = sim.seedSummary;
    view.entities = sim.entities;
    view.personas = sim.personas.map(({ memory: _m, ...p }) => p);
    view.feed = sim.feed.slice(-60);
  }
  return view;
}

export class PredictionService extends EventEmitter {
  constructor({ dir, concurrency = limitFromEnv(process.env.CONJURE_PREDICT_CONCURRENCY, 2), delayMs = 0, onFinish, research } = {}) {
    super();
    this.setMaxListeners(200);
    this.dir = dir;
    this.concurrency = Math.max(1, concurrency);
    this.delayMs = delayMs;
    this.onFinish = onFinish;
    // (question, { signal }) => research result; set when web search is available.
    this.research = research;
    this.records = new Map();
    // File names of records that failed to load (not valid JSON); they are not shown.
    this.skipped = [];
    this.queue = [];
    this.running = 0;
    this.writing = Promise.resolve();
  }

  async load() {
    await fs.mkdir(this.dir, { recursive: true });
    for (const f of await fs.readdir(this.dir)) {
      if (!f.endsWith(".json")) continue;
      try {
        const rec = JSON.parse(await fs.readFile(path.join(this.dir, f), "utf8"));
        // A run cut off by a restart can't resume mid-round; mark it so callers aren't left waiting.
        if (rec.status === "queued" || rec.status === "running") Object.assign(rec, { status: "failed", error: "the server restarted during this run; start it again", finishedAt: new Date().toISOString() });
        this.records.set(rec.id, rec);
      } catch {
        // Skipped, not loaded: the run is not shown. Say so on the server log so the loss is visible.
        this.skipped.push(f);
        console.warn(`conjure: prediction record ${f} is not valid JSON and was not loaded`);
      }
    }
  }

  /**
   * Writes one run record. Saves queue behind each other, and each stringifies the record when it
   * runs, so the file holds the newest state. Overlapping saves (two interview answers finishing
   * together, or a progress save and a final save) used to share one temp file, and the second
   * rename failed with ENOENT.
   */
  save(rec) {
    const run = this.writing.then(() => this.writeRecord(rec));
    this.writing = run.catch(() => {});
    return run;
  }

  async writeRecord(rec) {
    const file = path.join(this.dir, `${rec.id}.json`);
    const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    const { controller: _c, ...data } = rec;
    try {
      await fs.writeFile(tmp, JSON.stringify(data));
      await fs.rename(tmp, file);
    } catch (err) {
      await fs.rm(tmp, { force: true }).catch(() => {});
      throw err;
    }
  }

  get(id) {
    return this.records.get(id);
  }

  list({ product } = {}) {
    return [...this.records.values()].filter((r) => !product || r.product === product).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  stats() {
    return { queued: this.queue.length, running: this.running, concurrency: this.concurrency };
  }

  /** Validates input and queues a run. Throws ConjureError for bad input. */
  async create({ product, user, source, question, context, agents, rounds, mock, research, geo }) {
    const q = typeof question === "string" ? question.trim() : "";
    if (!q) throw new ConjureError("Ask a question after @conjure");
    if (!mock && !mockMode() && !process.env.ANTHROPIC_API_KEY && !process.env.CONJURE_LLM_URL) throw new ConjureError("No live model is configured on this server");
    if (q.length > MAX_QUESTION) throw new ConjureError(`Keep the question under ${MAX_QUESTION} characters`);
    if (context !== undefined && typeof context !== "string") throw new ConjureError("context must be text");
    if ((context ?? "").length > MAX_CONTEXT) throw new ConjureError(`Keep the context under ${MAX_CONTEXT} characters`);
    const a = Math.max(4, Math.min(60, Math.round(Number(agents) || 16)));
    const r = Math.max(1, Math.min(8, Math.round(Number(rounds) || 3)));
    const rec = {
      id: `pr_${crypto.randomBytes(9).toString("base64url")}`, product, user: typeof user === "string" ? user.slice(0, 120) : undefined,
      source: typeof source === "string" ? source.slice(0, 120) : undefined, question: q, context: (context ?? "").trim(),
      agents: a, rounds: r, mock: Boolean(mock), research: Boolean(research) && !mock && Boolean(this.research), status: "queued", createdAt: new Date().toISOString(),
      estimate: estimateCalls(a, r).calls,
    };
    const clean = storedGeo(geo);
    if (clean) rec.geo = clean;
    this.records.set(rec.id, rec);
    await this.save(rec);
    this.queue.push(rec);
    this.emitUpdate(rec);
    this.pump();
    return rec;
  }

  emitUpdate(rec) {
    this.emit(`update:${rec.id}`, publicView(rec));
    this.emit("update", rec);
  }

  cancel(rec) {
    if (rec.status === "queued") {
      this.queue = this.queue.filter((x) => x !== rec);
      Object.assign(rec, { status: "cancelled", finishedAt: new Date().toISOString() });
      this.save(rec).catch(() => {});
      this.emitUpdate(rec);
      return true;
    }
    if (rec.status === "running") {
      rec.controller?.abort();
      return true;
    }
    return false;
  }

  pump() {
    while (this.running < this.concurrency && this.queue.length) {
      const rec = this.queue.shift();
      this.running++;
      this.run(rec).finally(() => {
        this.running--;
        this.pump();
      });
    }
  }

  async run(rec) {
    const controller = new AbortController();
    const setup = modelSetup({ mock: rec.mock, delayMs: this.delayMs, signal: controller.signal });
    rec.controller = controller;
    rec.mode = setup.mode;
    rec.model = setup.model;
    rec.status = "running";
    rec.startedAt = new Date().toISOString();
    this.emitUpdate(rec);
    const checkCancel = () => {
      if (controller.signal.aborted) throw new ConjureError("cancelled");
    };
    try {
      let seed = rec.context;
      if (rec.research) {
        // Ground the world in today's web: a cited brief from Conjure Search, ahead of any notes.
        try {
          const r = await this.research(rec.question, { signal: controller.signal });
          rec.sources = r.sources.filter((s) => s.cited || s.read).map(({ n, url, title, domain }) => ({ n, url, title, domain }));
          seed = `${r.brief}${seed ? `

Notes from the product:
${seed}` : ""}`;
          this.emitUpdate(rec);
        } catch (err) {
          if (controller.signal.aborted) throw err;
          rec.researchError = String(err?.message || err).slice(0, 200);
        }
        checkCancel();
      }
      if (seed.length < 40) {
        // A bare "@conjure question" has no background: draft a neutral brief to seed the world.
        seed = await setup.complete(
          "You write a neutral background brief for a forecasting simulation: who is involved, the current situation, and the forces on each side. Don't forecast. Plain prose, 120-200 words.",
          `Question: ${rec.question}${seed ? `\nNotes: ${seed}` : ""}`,
          { maxTokens: 600 },
        );
        if (seed.trim().length < 40) seed = `${rec.question}\n\n${seed}`.padEnd(41, ".");
      }
      checkCancel();
      rec.sim = await createSimulation(setup.complete, { id: rec.id, question: rec.question, seed, agents: rec.agents, rounds: rec.rounds });
      this.emitUpdate(rec);
      await this.save(rec);
      while (rec.sim.status !== "done") {
        checkCancel();
        await step(setup.complete, rec.sim);
        this.emitUpdate(rec);
        await this.save(rec);
      }
      checkCancel();
      await writeReport(setup.llm, rec.sim);
      rec.status = "done";
    } catch (err) {
      if (controller.signal.aborted) rec.status = "cancelled";
      else {
        rec.status = "failed";
        rec.error = err instanceof ConjureError ? err.message : /API error 401/.test(err.message) ? "the model API key was refused" : err.message?.slice(0, 300) || "unexpected error";
        if (!(err instanceof ConjureError)) console.error(`prediction ${rec.id}:`, err);
      }
    } finally {
      delete rec.controller;
      rec.finishedAt = new Date().toISOString();
      rec.ms = Date.parse(rec.finishedAt) - Date.parse(rec.startedAt);
      await this.save(rec).catch(() => {});
      this.emitUpdate(rec);
      this.onFinish?.(rec);
    }
  }

  async ask(rec, agentId, question) {
    if (!rec.sim || rec.status !== "done") throw new ConjureError("Interview agents after the forecast finishes");
    // Old offline demo forecasts have a scripted world; there is nothing live to interview.
    if (rec.mode === "mock" && !mockMode()) throw new ConjureError("That was an offline demo forecast; ask a new question for a live one");
    const setup = modelSetup({ mock: rec.mode === "mock" });
    const q = typeof question === "string" ? question : "";
    const answer = await interview(setup.complete, rec.sim, String(agentId ?? ""), q, (rec.interviews ?? []).filter((x) => x.agentId === agentId));
    (rec.interviews ??= []).push({ agentId, q: q.slice(0, 1000), a: answer, at: new Date().toISOString() });
    await this.save(rec);
    return answer;
  }
}
