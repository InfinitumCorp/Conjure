#!/usr/bin/env node
// Web UI for Conjure. Binds to 127.0.0.1 by default (HOST to change). When
// CONJURE_ACCESS_TOKEN is set (cloud deploys), every page and API call needs a login.
import crypto from "node:crypto";
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { isTempOf } from "./atomic-write.js";
import { conjure, refine, ConjureError, ConjureCancelled } from "./engine.js";
import { makeProvider, liveModelConfigured, mockMode, DEFAULT_OUT } from "./config.js";
import { ModelServerError } from "./providers.js";
import { zipDeliverable } from "./zip.js";
import { cidConfig, startSignIn, finishSignIn, clearPending } from "./cid.js";
import { AccessStore, KNOWN_PRODUCTS } from "./access.js";
import { PlanLookup } from "./plans.js";
import { PredictionService, publicView, modelSetup } from "./predict/service.js";
import { SearchService } from "./search/index.js";
import { modelUsage } from "./predict/openai.js";
import { GuessGuard, clientIp, isLocalName } from "./guard.js";
import { ConjureError as PredictError } from "./predict/vendor/conjure.ts";
import { annotate, chooseClientIp, geoDataDir, geoEnabled } from "./geo.js";
import { SettingsStore } from "./settings.js";
import { OntologyService } from "./ontology/service.js";
import { handleOntology, ontologyPrincipal } from "./ontology/http.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.resolve(here, "..", "public");
const OUT = DEFAULT_OUT;
const PORT = Number(process.env.PORT || 4317);
// Conjured output is served from a separate port (a different origin), so
// generated code can't reach the Conjure API with same-origin access.
const PREVIEW_PORT = Number(process.env.PREVIEW_PORT || PORT + 1);
const HOST = process.env.HOST || "127.0.0.1";
// Public URL of the preview server when it sits behind a proxy (e.g. https://preview.example.com).
const PREVIEW_ORIGIN = process.env.PREVIEW_ORIGIN || `http://localhost:${PREVIEW_PORT}`;
const ACCESS_TOKEN = process.env.CONJURE_ACCESS_TOKEN || "";
// People sign in with Cumulus ID. CID_ISSUER can point at a mirror that loads in Russia.
const CID = cidConfig(process.env, { clientId: "conjure" });
const PUBLIC_URL = (process.env.CONJURE_PUBLIC_URL || "").replace(/\/+$/, "");
const ABORT_ON_DISCONNECT = process.env.CONJURE_ABORT_ON_DISCONNECT === "1";
const MOCK_DELAY = Number(process.env.CONJURE_MOCK_DELAY || 0);
// Staff, product keys, predictions and usage. Kept outside OUT: the preview server serves OUT.
const DATA = path.resolve(process.env.CONJURE_DATA || "conjure-data");
const access = await new AccessStore({ file: path.join(DATA, "access.json"), ownerToken: ACCESS_TOKEN }).load();
const settings = await new SettingsStore(path.join(DATA, "settings.json")).load();
// The governed ontology (objects, links, metrics, lineage, actions, audit), stored in DATA/ontology.
// A stored file that fails validation turns the ontology API off; the server itself still starts.
let ontology = null;
try {
  ontology = await new OntologyService({ dir: path.join(DATA, "ontology") }).load();
  if (ontology.auditError) console.error(`ontology: ${ontology.auditError}; actions are off`);
} catch (err) {
  console.error(`ontology unavailable: ${err.message}`);
}
// Which account owns a build space: the user whose space hash matches, else the space itself.
const userIdForSpace = (space) => {
  const u = access.data.users.find((x) => access.spaceFor(x) === space);
  return u ? u.id : space;
};
ontology?.setIngestSource({ root: OUT, userIdForSpace });
const ingestOntology = (spaces) =>
  ontology?.ingest({ root: OUT, spaces, userIdForSpace }).catch((err) => console.error(`ontology ingest failed: ${err.message}`));
if (ontology) await ingestOntology();
let geoWarned = false;
function geoAnnotation(req, body, text) {
  if (!geoEnabled(process.env, settings.geoRouting)) return null;
  try {
    const found = annotate({ dir: geoDataDir(), ip: chooseClientIp(body?.clientIp, clientIp(req)), text });
    if (found) console.log(`geo route ${found.route}`);
    return found;
  } catch (err) {
    if (!geoWarned) {
      geoWarned = true;
      console.error(`geo datasets unavailable: ${err.message}`);
    }
    return null;
  }
}
const guesses = new GuessGuard();
// Conjure Search: answers from the live web with citations (Yandex Search API, in Russia).
const search = new SearchService();
const predictions = new PredictionService({
  dir: path.join(DATA, "predictions"),
  research: search.configured ? (question, o) => search.brief(question, o) : undefined,
  delayMs: MOCK_DELAY,
  onFinish: (rec) => access.logUsage({
    kind: "prediction", id: rec.id, product: rec.product, user: rec.user, status: rec.status, ms: rec.ms, calls: rec.sim?.calls ?? 0, mode: rec.mode,
    ...(rec.geo ? { geo: rec.geo } : {}),
  }),
});
await predictions.load();
// Plans come from the Cumulus billing hub (CONJURE_BILLING_URL can point at a mirror). No Stripe keys here.
const plans = new PlanLookup({ hub: process.env.CONJURE_BILLING_URL });
// Builds running at once across every account (each build is a model conversation plus checks).
const MAX_JOBS = Math.max(1, Number(process.env.CONJURE_MAX_JOBS) || 4);
const LOCAL = { kind: "staff", id: "local", name: "Local", role: "admin" };

// Every account builds in its own folder: OUT/<space>/<deliverable>. Deliverables from before
// accounts existed (directly in OUT) belong to the owner, so they move into the owner's space once.
{
  const ownerSpace = path.join(OUT, access.spaceFor(access.enabled ? access.owner() : LOCAL));
  let legacy = [];
  try {
    legacy = (await fs.readdir(OUT, { withFileTypes: true })).filter((d) => d.isDirectory() && !/^k_[0-9a-f]{24}$/.test(d.name));
  } catch {}
  for (const d of legacy) {
    try {
      await fs.access(path.join(OUT, d.name, "conjure.json"));
      await fs.mkdir(ownerSpace, { recursive: true });
      await fs.rename(path.join(OUT, d.name), path.join(ownerSpace, d.name));
    } catch {}
  }
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".md": "text/plain; charset=utf-8", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };
const STATIC = new Set(["/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/account-bar.js",
  // Analytics: the vendored SDK and the file that starts it.
  "/amplitude.vendor.js", "/amplitude-boot.js",
  // Interface language (@infinitum/i18n): runtime and build-time catalogs, public, no model calls.
  "/i18n/i18n.js", "/i18n/i18n.css", "/i18n/start.js", "/i18n/catalogs.js"]);

/** Runs in progress: id -> { id, space, by, controller, label, dir, startedAt }. Each belongs to one account. */
const jobs = new Map();
let jobSeq = 0;
/** Set once the server has been asked to stop; no new runs after that. */
let stopping = false;
const RESTARTING = "the server is restarting; try again in a minute";
const jobsOf = (space) => [...jobs.values()].filter((j) => j.space === space);
const jobView = (j, all = false) => ({ id: j.id, label: j.label, startedAt: j.startedAt, ...(all ? { by: j.by } : {}) });
const SPACE_RE = /^k_[0-9a-f]{24}$/;

function confined(root, rel) {
  const target = path.resolve(root, rel);
  const r = path.relative(root, target);
  return r && r !== ".." && !r.startsWith(".." + path.sep) && !path.isAbsolute(r) ? target : null;
}

async function serveFile(res, file) {
  try {
    const data = await fs.readFile(file);
    res.writeHead(200, { "content-type": TYPES[path.extname(file).toLowerCase()] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404).end("not found");
  }
}

/** The request body as a JSON object. Throws SyntaxError for anything else, so callers answer 400. */
async function readJson(req, limit = 16 * 1024) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new SyntaxError("body too large");
    chunks.push(chunk);
  }
  // Decoded in one piece: a character split across two chunks would otherwise be garbled.
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new SyntaxError("body must be a JSON object");
  return body;
}

/** The request's URL, or null when the request line can't be parsed ("//", "http://["). */
function requestUrl(req) {
  try {
    return new URL(req.url, "http://localhost");
  } catch {
    return null;
  }
}

/** A request handler that can't take the process down: an error answers 500 instead. */
const guarded = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (err) {
    console.error(err);
    if (res.headersSent) return res.destroy();
    res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "unexpected error" }));
  }
};

// --- Access control (only when CONJURE_ACCESS_TOKEN is set; otherwise local and open) ---
const COOKIE = "conjure_session";
// Who signed in (name and @cumuluscloud.app address from Cumulus ID), signed with the session
// secret, for the Cumulus://ID account bar (GET /api/me). The session cookie alone decides access.
const WHO_COOKIE = "conjure_who";
const whoCookie = (profile) => {
  const who = {};
  for (const k of ["name", "username", "email"]) if (typeof profile?.[k] === "string" && profile[k]) who[k] = profile[k].slice(0, 200);
  const body = Buffer.from(JSON.stringify(who)).toString("base64url");
  return `${body}.${crypto.createHmac("sha256", access.secret).update(`who|${body}`).digest("base64url")}`;
};
const readWho = (value) => {
  const [body, mac] = String(value || "").split(".");
  if (!body || !mac) return null;
  const want = crypto.createHmac("sha256", access.secret).update(`who|${body}`).digest("base64url");
  if (mac.length !== want.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(want))) return null;
  try { return JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return null; }
};
// The person's Cumulus ID access token, sealed (see AccessStore.sealToken), for plan lookups.
const TOKEN_COOKIE = "conjure_cid";
const isAdmin = (who) => who.kind === "staff" && who.role === "admin";

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) {
      try {
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
      } catch {}
    }
  }
  return out;
}

/** A user or the owner (session cookie or owner token), a product (product key), or null. */
function principal(req) {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "")?.[1]?.trim();
  if (bearer) return access.staffByToken(bearer) || access.productByKey(bearer);
  if (!access.enabled) return LOCAL;
  return access.bySession(cookies(req)[COOKIE]);
}

// With no access token anyone who reaches the server is the local admin, so on a loopback
// address it answers only to names that are this computer's own (or declared by the operator).
const LOOPBACK_ONLY = /^(127\.|::1$|localhost$)/i.test(HOST);
const nameOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};
const DECLARED_HOSTS = [PUBLIC_URL && nameOf(PUBLIC_URL), ...(process.env.CONJURE_FRONT_HOSTS || "").split(",").map((h) => nameOf(`http://${h.trim()}`))].filter(Boolean);

/**
 * Rejects cross-site writes: browsers send Origin on POST, and it must match this host, or the
 * listed front hostname the request came through (another site can't add X-Forwarded-Host).
 */
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients (curl, the CLI) send none
  try {
    const { host } = new URL(origin);
    return host === req.headers.host || host === publicHost(req);
  } catch {
    return false;
  }
}

const LOGIN_PAGE = (error) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Conjure · Sign in</title>
<meta name="theme-color" content="#ffffff"><link rel="icon" type="image/png" href="/icon-192.png">
<style>:root{--paper:#fff;--ink:#111820;--muted:#52606b;--line:#d6dce1;--accent:#52606b;color-scheme:light}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;background:var(--paper);color:var(--ink);font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55}
main{flex:1;display:flex;align-items:center;padding:48px clamp(16px,4vw,48px)}
form{width:min(520px,100%);display:grid;gap:18px}
h1{font-weight:400;margin:0;font-size:clamp(56px,9vw,112px);line-height:.98;letter-spacing:-.065em}
sup.tm{font-size:.38em;vertical-align:super;line-height:0;margin-left:.08em;letter-spacing:0;font-weight:400}
p{margin:0;color:var(--muted)}.err{color:var(--ink);font-weight:700}
label{font-size:13px;color:var(--muted)}
input{width:100%;padding:16px;border:1px solid var(--ink);border-radius:0;background:var(--paper);color:var(--ink);font:inherit;font-size:18px}
input:focus{outline:none;border-color:var(--accent)}
button{justify-self:start;padding:17px 22px;border:1px solid var(--ink);border-radius:0;background:var(--ink);color:#fff;font:inherit;cursor:pointer;transition:background .2s,border-color .2s}
button:hover{background:var(--accent);border-color:var(--accent)}
button.link{padding:0;border:0;background:none;color:var(--ink);text-decoration:underline;text-underline-offset:3px}
button.link:hover{background:none;color:var(--accent)}
input:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:5px}
footer{padding:22px clamp(16px,4vw,48px);border-top:1px solid var(--line);font-size:13px;color:var(--muted)}
footer .tm{font-size:.65em}</style></head><body>
<main><form method="get" action="/auth/cid/start"><h1>Conjure<sup class="tm">™</sup></h1>
<p>Sign in with your Cumulus ID to build. New here? Create one in the same step; it's free.</p>
${error ? `<p class="err" role="alert">${error}</p>` : ""}
<button autofocus>Sign in with Cumulus ID</button>
<p>No Cumulus ID yet? <button class="link" name="create" value="1">Create a Cumulus ID</button></p></form></main>
<footer>Conjure<sup class="tm">™</sup> · Infinitum Corporation</footer></body></html>`;

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const isSecure = (req) => (PUBLIC_URL ? PUBLIC_URL.startsWith("https://") : req.headers["x-forwarded-proto"] === "https");
// Other hostnames that forward to this server (Conjure Russia's global hostname, a Cloudflare Worker).
// A request that arrived through one of them is sent back to it after sign-in, so the sign-in cookie
// it set is there to read. Only listed names count: X-Forwarded-Host is otherwise ignored.
const FRONT_HOSTS = new Set((process.env.CONJURE_FRONT_HOSTS || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean));
export const publicHost = (req) => {
  const fwd = String(req.headers["x-forwarded-host"] || "").trim().toLowerCase();
  return fwd && FRONT_HOSTS.has(fwd) ? fwd : req.headers.host;
};
const redirectUri = (req) =>
  publicHost(req) !== req.headers.host
    ? `https://${publicHost(req)}/auth/cid/callback`
    : `${PUBLIC_URL || `${isSecure(req) ? "https" : "http"}://${req.headers.host}`}/auth/cid/callback`;
const loginPage = (res, status, error) => res.writeHead(status, { "content-type": "text/html; charset=utf-8" }).end(LOGIN_PAGE(error ? esc(error) : ""));

/** GET /login, /auth/cid/start and /auth/cid/callback: sign in with Cumulus ID. */
async function handleLogin(req, res, url) {
  const secure = isSecure(req);
  if (url.pathname === "/login") return req.method === "GET" ? loginPage(res, 200, "") : res.writeHead(405, { allow: "GET" }).end();
  if (req.method !== "GET") return res.writeHead(405, { allow: "GET" }).end();
  if (url.pathname === "/auth/cid/start") {
    const create = url.searchParams.get("create") === "1" || url.searchParams.get("prompt") === "create";
    const go = startSignIn({ ...CID, redirectUri: redirectUri(req), secret: access.secret, create, secure });
    return res.writeHead(302, { location: go.location, "set-cookie": go.cookie }).end();
  }
  let who, token, profile;
  try {
    const signedIn = await finishSignIn({ ...CID, redirectUri: redirectUri(req), secret: access.secret, query: url.searchParams, cookies: cookies(req) });
    profile = signedIn.profile;
    // Any Cumulus ID may sign in: CID_OWNERS as the owner, everyone else with their own account.
    who = await access.signInByCid(signedIn.profile, CID.owners);
    if (!who) {
      res.setHeader("set-cookie", clearPending(secure));
      return loginPage(res, 403, "This Cumulus ID can't use Conjure. Contact info@infinitumcorporation.ai.");
    }
    token = signedIn.token ? { value: signedIn.token, maxAge: Math.min(signedIn.expiresIn ?? 2592000, 2592000) } : null;
  } catch (e) {
    res.setHeader("set-cookie", clearPending(secure));
    return loginPage(res, 401, e.message);
  }
  const s = secure ? "; Secure" : "";
  // Lax, not Strict: the browser arrives here from the Cumulus ID redirect.
  res.writeHead(303, {
    location: "/",
    "set-cookie": [
      `${COOKIE}=${access.sessionFor(who)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${s}`,
      `${WHO_COOKIE}=${whoCookie(profile)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000${s}`,
      token
        ? `${TOKEN_COOKIE}=${access.sealToken(who, token.value, token.maxAge)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${token.maxAge}${s}`
        : `${TOKEN_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${s}`,
      clearPending(secure),
    ],
  });
  plans.forget(who.id);
  res.end();
}

function logout(req, res) {
  const secure = isSecure(req) ? "; Secure" : "";
  res.writeHead(303, {
    location: "/login",
    "set-cookie": [
      `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`,
      `${TOKEN_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`,
      `${WHO_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`,
    ],
  }).end();
}

const json = (res, status, data) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(data));

/** The folder that holds one account's builds. */
const spaceDir = (space) => path.join(OUT, space);

/** Builds in the given spaces (one account's, or every account's for an admin), newest first. */
async function history(spaces, { tagged = false } = {}) {
  const out = [];
  for (const space of spaces) {
    let dirs = [];
    try {
      dirs = await fs.readdir(spaceDir(space), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      try {
        const m = JSON.parse(await fs.readFile(path.join(spaceDir(space), d.name, "conjure.json"), "utf8"));
        const last = m.history?.at(-1);
        out.push({
          dir: d.name, ...(tagged ? { space } : {}), name: m.plan?.name, intent: m.intent, ok: m.verification?.ok, files: m.files,
          createdAt: m.createdAt, updatedAt: last?.at ?? m.createdAt, provider: m.provider, costUsd: m.costUsd,
          changes: (m.history ?? []).map((h) => h.change),
        });
      } catch {}
    }
  }
  return out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function friendly(err) {
  if (err instanceof ConjureCancelled) return null;
  if (err instanceof Anthropic.AuthenticationError) return "Authentication failed - check ANTHROPIC_API_KEY in .env, or use offline mode.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the API - try again shortly.";
  if (err instanceof Anthropic.APIError) return `API error ${err.status}: ${err.message}`;
  if (err instanceof ConjureError || err instanceof ModelServerError) return err.message;
  console.error(err);
  return "unexpected error";
}

/** The plan that applies to a principal: staff by role, users from the Cumulus billing hub. */
async function planOf(req, who) {
  if (who.kind !== "user") return { plan: plans.table.staff, status: "ok" };
  return plans.planFor(who.id, access.openToken(who, cookies(req)[TOKEN_COOKIE]));
}

/** Streams a run's events as server-sent events. Each run belongs to the account that started it. */
async function runJob(req, res, who, job, label, geo, dir) {
  // Live only: no model, no run (never a demo build).
  if (!liveModelConfigured() && !mockMode()) return res.writeHead(503).end("no live model is configured on this server");
  const space = access.spaceFor(who);
  const { plan } = await planOf(req, who);
  // The account may have been blocked while the request body or the plan was on its way.
  if (access.isBlocked(who)) return res.writeHead(403).end("this account can't use Conjure");
  if (jobsOf(space).length >= plan.concurrent) {
    return res.writeHead(409).end(plan.concurrent === 1 ? "a run is already in progress" : `your ${plan.name} plan runs ${plan.concurrent} builds at once; one has to finish first`);
  }
  // Runs still in progress count too, or concurrent runs would all pass on the last build left.
  if (access.buildsThisMonth(who) + jobsOf(space).length >= plan.builds) {
    return res.writeHead(402).end(`You've used all ${plan.builds} builds in the ${plan.name} plan this month. Upgrade under Plan for more.`);
  }
  // Two runs editing one build would overwrite each other's files and history.
  if (dir && jobsOf(space).some((j) => j.dir === dir)) return res.writeHead(409).end("this build is already being changed; wait for that run to finish");
  if (stopping) return res.writeHead(503, { "retry-after": "30" }).end(RESTARTING);
  if (jobs.size >= MAX_JOBS) return res.writeHead(503, { "retry-after": "30" }).end("Conjure is busy right now; try again in a minute");
  const controller = new AbortController();
  const id = `run_${(++jobSeq).toString(36)}_${Date.now().toString(36)}`;
  jobs.set(id, { id, space, by: who.name, controller, label, dir, startedAt: new Date().toISOString() });
  let finished = false;
  // A dropped connection (phone screen locked, tab closed) does not cancel the run by default:
  // the result lands in history, and Stop / POST /api/cancel still cancels it.
  res.on("close", () => {
    if (!finished && ABORT_ON_DISCONNECT) controller.abort();
  });

  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (e) => !res.writableEnded && res.write(`data: ${JSON.stringify(e)}\n\n`);
  // A model can think for minutes without sending anything; proxies close a silent stream.
  const ping = setInterval(() => !res.writableEnded && res.write(": ping\n\n"), 15000);

  const onEvent = (e) => {
    if (e.type === "error") return; // reported below with a friendly message
    if (e.type === "done") {
      access.countBuild(who);
      ingestOntology([space]);
      send({ type: "done", manifest: e.manifest, refinement: e.refinement, dir: path.basename(e.workspace) });
    }
    else if (e.workspace) send({ ...e, workspace: path.basename(e.workspace) });
    else send(e);
  };
  try {
    // Inside the try: if this throws, the job slot must still be freed.
    const provider = makeProvider({ delayMs: MOCK_DELAY });
    send({ type: "start", id, provider: provider.name, model: provider.model });
    if (geo) send({ type: "geo", country: geo.country, categories: geo.categories, route: geo.route });
    await job(provider, controller.signal, onEvent);
  } catch (err) {
    const message = stopping && err instanceof ConjureCancelled ? RESTARTING : friendly(err);
    if (message) send({ type: "error", message });
  } finally {
    finished = true;
    clearInterval(ping);
    jobs.delete(id);
    res.end();
  }
}

/* ---------------- /v1: the @conjure prediction API for products ---------------- */

const DAY = 864e5;
const recentFor = (product, ms = DAY) => predictions.list({ product }).filter((r) => Date.now() - Date.parse(r.createdAt) < ms);

/** Streams a prediction's updates (server-sent events) until it finishes. */
function streamPrediction(req, res, rec, full) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (v) => !res.writableEnded && res.write(`data: ${JSON.stringify(v)}\n\n`);
  const done = (s) => s === "done" || s === "failed" || s === "cancelled";
  send(publicView(rec, { full }));
  if (done(rec.status)) return res.end();
  const onUpdate = () => {
    send(publicView(rec, { full }));
    if (done(rec.status)) finish();
  };
  const ping = setInterval(() => !res.writableEnded && res.write(": ping\n\n"), 15000);
  const finish = () => {
    clearInterval(ping);
    predictions.off(`update:${rec.id}`, onUpdate);
    res.end();
  };
  predictions.on(`update:${rec.id}`, onUpdate);
  req.on("close", finish);
}

// Searches and interviews per product per day (UTC), kept in memory: a restart resets the count.
const SEARCH_DAILY_LIMIT = Math.max(1, Number(process.env.CONJURE_SEARCH_DAILY_LIMIT) || 1000);
const dailyCounts = new Map();
function countToday(kind, product) {
  const day = new Date().toISOString().slice(0, 10);
  for (const k of dailyCounts.keys()) if (!k.startsWith(day)) dailyCounts.delete(k);
  const key = `${day}:${kind}:${product}`;
  const n = (dailyCounts.get(key) ?? 0) + 1;
  dailyCounts.set(key, n);
  return n;
}

/** POST /v1/search {query, fresh?}: a cited answer from the web. Streams progress with ?stream=1 or Accept: text/event-stream. */
async function handleSearch(req, res, url, who, product) {
  let body;
  try {
    body = await readJson(req, 16 * 1024);
  } catch {
    return json(res, 400, { error: "invalid JSON" });
  }
  const query = typeof body?.query === "string" ? body.query.trim() : "";
  if (query.length < 3 || query.length > 1000) return json(res, 400, { error: "query must be 3 to 1000 characters" });
  if (!search.configured) return json(res, 503, { error: "Web search isn't switched on for this server." });
  if (who.kind === "product" && countToday("search", product) > SEARCH_DAILY_LIMIT) return json(res, 429, { error: `daily limit of ${SEARCH_DAILY_LIMIT} searches reached for ${product}` });
  if (who.kind === "product") access.touchProduct(who.record);
  const started = Date.now();
  const user = typeof body.user === "string" ? body.user.slice(0, 120) : undefined;
  const log = (status) => access.logUsage({ kind: "search", product, user, status, ms: Date.now() - started });
  const controller = new AbortController();
  const fresh = Boolean(body.fresh);
  const streaming = url.searchParams.get("stream") === "1" || /text\/event-stream/.test(req.headers.accept || "");
  if (!streaming) {
    res.on("close", () => !res.writableEnded && controller.abort());
    try {
      const r = await search.ask(query, { signal: controller.signal, fresh });
      log("done");
      return json(res, 200, r);
    } catch (err) {
      log("failed");
      // Only "wait" and "unavailable" are passed on. A model server's 401 or 404 is this server's
      // fault, and would read to the product as a refused key or a missing resource.
      return json(res, err.status === 429 || err.status === 503 ? err.status : 502, { error: err.message });
    }
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (v) => !res.writableEnded && res.write(`data: ${JSON.stringify(v)}\n\n`);
  const ping = setInterval(() => !res.writableEnded && res.write(": ping\n\n"), 15000);
  res.on("close", () => controller.abort());
  try {
    await search.ask(query, { onEvent: send, signal: controller.signal, fresh });
    log("done");
  } catch (err) {
    log("failed");
    send({ type: "error", message: controller.signal.aborted ? "cancelled" : err.message });
  } finally {
    clearInterval(ping);
    send({ type: "end" });
    res.end();
  }
}

async function handleV1(req, res, url, who) {
  // Staff calling /v1 directly (from the dashboard console or curl) act as the "dashboard" product.
  const product = who.kind === "product" ? who.slug : "dashboard";
  const own = (rec) => rec && (who.kind === "staff" || rec.product === product);
  const m = /^\/v1\/predictions(?:\/([\w-]+))?(?:\/(events|interview|cancel))?$/.exec(url.pathname);

  if (req.method === "GET" && url.pathname === "/v1/health") {
    // Live on open-weight models (CONJURE_LLM_URL) as well as on Claude, the same test as the dashboard's.
    const live = liveModelConfigured() && !mockMode();
    return json(res, 200, { ok: true, product, live, search: search.configured, ...predictions.stats() });
  }
  if (req.method === "POST" && url.pathname === "/v1/search") return handleSearch(req, res, url, who, product);
  if (!m) return json(res, 404, { error: "not found" });
  const [, id, action] = m;

  if (!id && req.method === "GET") return json(res, 200, predictions.list({ product: who.kind === "product" ? product : undefined }).slice(0, 100).map((r) => publicView(r)));
  if (!id && req.method === "POST") {
    let body;
    try {
      // Room for 30,000 characters of context in any language: a character can be six bytes as JSON.
      body = await readJson(req, 256 * 1024);
    } catch {
      return json(res, 400, { error: "invalid JSON" });
    }
    if (who.kind === "product" && recentFor(product).length >= (who.dailyLimit ?? 500)) {
      return json(res, 429, { error: `daily limit of ${who.dailyLimit} forecasts reached for ${product}` });
    }
    try {
      // Live only: a caller can't ask for a demo forecast.
      const rec = await predictions.create({ ...body, product, user: body.user, mock: false, geo: geoAnnotation(req, body, `${body.question || ""}
${body.context || ""}`) });
      if (who.kind === "product") access.touchProduct(who.record);
      return json(res, 202, publicView(rec));
    } catch (err) {
      if (err instanceof PredictError) return json(res, 400, { error: err.message });
      throw err;
    }
  }

  const rec = predictions.get(id);
  if (!own(rec)) return json(res, 404, { error: "no such prediction" });
  if (req.method === "GET" && !action) return json(res, 200, publicView(rec, { full: url.searchParams.get("full") === "1" }));
  if (req.method === "GET" && action === "events") return streamPrediction(req, res, rec, url.searchParams.get("full") === "1");
  if (req.method === "POST" && action === "cancel") return json(res, 200, { cancelled: predictions.cancel(rec) });
  if (req.method === "POST" && action === "interview") {
    try {
      const body = await readJson(req);
      // Each answer is a model call, so a product gets as many a day as it gets forecasts.
      if (who.kind === "product" && countToday("interview", product) > (who.dailyLimit ?? 500)) {
        return json(res, 429, { error: `daily limit of ${who.dailyLimit} interview questions reached for ${product}` });
      }
      return json(res, 200, { answer: await predictions.ask(rec, body.agentId, body.question) });
    } catch (err) {
      if (err instanceof PredictError) return json(res, 400, { error: err.message });
      if (err instanceof SyntaxError) return json(res, 400, { error: "invalid JSON" });
      // The interview is one model call; when it fails the caller can simply ask again.
      console.error(`interview ${rec.id}: ${err.message}`);
      return json(res, 502, { error: "the model could not answer; try again shortly" });
    }
  }
  return json(res, 405, { error: "method not allowed" });
}

/* ---------------- /api/admin: the staff dashboard ---------------- */

function summarize(list) {
  const finished = list.filter((r) => r.status === "done" || r.status === "failed");
  const ok = finished.filter((r) => r.status === "done").length;
  return {
    total: list.length, done: ok, failed: finished.length - ok,
    successRate: finished.length ? Math.round((ok / finished.length) * 100) / 100 : null,
    avgMs: finished.length ? Math.round(finished.reduce((s, r) => s + (r.ms || 0), 0) / finished.length) : null,
    calls: list.reduce((s, r) => s + (r.sim?.calls || 0), 0),
  };
}

async function handleAdmin(req, res, url, who) {
  const admin = who.role === "admin";
  const write = req.method === "POST";
  if (write && !admin) return json(res, 403, { error: "admins only" });
  let body = {};
  if (write) {
    try {
      body = await readJson(req);
    } catch {
      return json(res, 400, { error: "invalid JSON" });
    }
  }
  const p = url.pathname;
  try {
    if (req.method === "GET" && p === "/api/admin/overview") {
      const all = predictions.list();
      const last24 = all.filter((r) => Date.now() - Date.parse(r.createdAt) < DAY);
      const products = access.listProducts().map((k) => ({ ...k, day: summarize(recentFor(k.slug)), week: summarize(recentFor(k.slug, 7 * DAY)) }));
      return json(res, 200, {
        me: { name: who.name, role: who.role },
        live: liveModelConfigured() && !mockMode(),
        // What forecasts run on; with no live model, the one they would use once a key is added.
        model: liveModelConfigured() && !mockMode()
          ? modelSetup().model
          : process.env.CONJURE_PREDICT_MODEL || process.env.CONJURE_MODEL || "claude-opus-5-5",
        allowance: await modelUsage(),
        queue: predictions.stats(), builderBusy: jobs.size > 0, builds: [...jobs.values()].map((j) => jobView(j, true)),
        accounts: admin ? access.listUsers().length : undefined,
        day: summarize(last24), week: summarize(all.filter((r) => Date.now() - Date.parse(r.createdAt) < 7 * DAY)),
        products, known: KNOWN_PRODUCTS, search: search.configured,
        recent: all.slice(0, 50).map((r) => publicView(r)),
      });
    }
    if (req.method === "GET" && p.startsWith("/api/admin/predictions/")) {
      const rec = predictions.get(p.split("/").pop());
      return rec ? json(res, 200, publicView(rec, { full: true })) : json(res, 404, { error: "no such prediction" });
    }
    if (write && p === "/api/admin/products") return json(res, 201, await access.addProduct(body, who));
    if (req.method === "GET" && p === "/api/admin/users") {
      return admin ? json(res, 200, access.listUsers()) : json(res, 403, { error: "admins only" });
    }
    const um = /^\/api\/admin\/users\/([\w-]+)\/(revoke|restore)$/.exec(p);
    if (write && um) {
      const blocked = um[2] === "revoke";
      if (!(await access.setUserBlocked(um[1], blocked, who))) return json(res, 404, { error: "no such account" });
      // A blocked account's runs stop now, not when they would have finished.
      if (blocked) for (const j of jobsOf(access.spaceFor({ id: um[1] }))) j.controller.abort();
      return json(res, 200, { id: um[1], blocked });
    }
    let mm = /^\/api\/admin\/products\/([\w-]+)\/(rotate|revoke)$/.exec(p);
    if (write && mm) {
      if (mm[2] === "rotate") return json(res, 201, await access.rotateProduct(mm[1], who));
      return json(res, 200, { revoked: await access.revokeProduct(mm[1], who) });
    }
  } catch (err) {
    return json(res, 400, { error: err.message });
  }
  return json(res, 404, { error: "not found" });
}

const server = http.createServer(guarded(async (req, res) => {
  const url = requestUrl(req);
  if (!url) return res.writeHead(400).end("bad request");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("referrer-policy", "same-origin");
  res.setHeader("content-security-policy", "frame-ancestors 'none'");
  if (url.pathname.startsWith("/api/")) res.setHeader("cache-control", "no-store");

  if (req.method === "GET" && url.pathname === "/healthz") return json(res, 200, { ok: true });
  if (req.method === "GET" && STATIC.has(url.pathname)) {
    return serveFile(res, path.join(PUBLIC, url.pathname.slice(1)));
  }
  if (ACCESS_TOKEN && (url.pathname === "/login" || url.pathname === "/auth/cid/start" || url.pathname === "/auth/cid/callback")) {
    return handleLogin(req, res, url);
  }
  // Wrong tokens, product keys or session cookies count against the sender's address;
  // too many and it's refused for a while, so credentials can't be guessed.
  const ip = clientIp(req);
  const presented = /^Bearer\s+\S/i.test(req.headers.authorization || "") || Boolean(cookies(req)[COOKIE]);
  const wait = presented ? guesses.retryAfter(ip) : 0;
  if (wait) return res.writeHead(429, { "content-type": "application/json", "retry-after": String(wait) }).end(JSON.stringify({ error: "too many wrong credentials; try again later" }));
  const who = principal(req);
  if (presented && access.enabled) who ? guesses.succeed(ip) : guesses.fail(ip);
  // An expired session cookie is dropped, or the browser keeps sending it and each request counts
  // as another wrong guess until the person who only needs to sign in again is locked out.
  if (!who && !req.headers.authorization && cookies(req)[COOKIE]) {
    res.setHeader("set-cookie", `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${isSecure(req) ? "; Secure" : ""}`);
  }
  const isApi = url.pathname.startsWith("/api/") || url.pathname.startsWith("/v1/");
  if (!who) {
    if (req.method === "GET" && !isApi) return res.writeHead(303, { location: "/login" }).end();
    return json(res, 401, { error: "sign in required" });
  }
  if (who === LOCAL && LOOPBACK_ONLY && !isLocalName(req.headers.host, DECLARED_HOSTS)) {
    return res.writeHead(403).end("open Conjure at http://localhost, or set CONJURE_PUBLIC_URL to the address you use");
  }
  if (req.method === "POST") {
    if (!sameOrigin(req)) return res.writeHead(403).end("cross-site request refused");
    if (url.pathname !== "/api/cancel" && url.pathname !== "/logout" && !/^application\/json\b/i.test(req.headers["content-type"] || "")) {
      return res.writeHead(415).end("content-type must be application/json");
    }
  }
  // Product keys reach only the /v1 API. Users build in the studio; the dashboard, the admin API and
  // the /v1 prediction API are for staff and products.
  if (who.kind === "product" && !url.pathname.startsWith("/v1/")) return json(res, 403, { error: "product keys can only call /v1" });
  if (who.kind === "user" && (url.pathname.startsWith("/v1/") || url.pathname.startsWith("/api/admin/") || url.pathname === "/dashboard")) {
    return json(res, 403, { error: "staff only" });
  }
  if (url.pathname.startsWith("/v1/")) return handleV1(req, res, url, who);
  // The Cumulus://ID account bar signs out by navigating here (GET); only same-origin navigations
  // count, so another site cannot sign people out.
  if (url.pathname === "/logout" && (req.method === "POST" || (req.method === "GET" && req.headers["sec-fetch-site"] === "same-origin"))) {
    return logout(req, res);
  }
  // Who is signed in, for the account bar (window.CumulusBar.setProfile).
  if (req.method === "GET" && url.pathname === "/api/me") {
    const p = readWho(cookies(req)[WHO_COOKIE]) || {};
    return json(res, 200, { name: p.name || who.name, username: p.username || "", email: p.email || "", role: who.role, local: who.id === "local" });
  }
  if (url.pathname.startsWith("/api/admin/")) return handleAdmin(req, res, url, who);
  if (url.pathname === "/api/ontology" || url.pathname.startsWith("/api/ontology/")) {
    if (!ontology) return json(res, 503, { error: "the ontology is unavailable on this server", code: "unavailable" });
    return handleOntology(req, res, url, { service: ontology, principal: ontologyPrincipal(who, { blocked: access.isBlocked(who) }) });
  }

  if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/dashboard")) {
    return serveFile(res, path.join(PUBLIC, who.kind === "user" ? "index.html" : "dashboard.html"));
  }
  if (req.method === "GET" && (url.pathname === "/studio" || url.pathname === "/index.html")) {
    return serveFile(res, path.join(PUBLIC, "index.html"));
  }
  // Geo routing is a server-wide setting: staff only.
  if (url.pathname === "/api/settings" && who.kind !== "staff") return json(res, 403, { error: "staff only" });
  if (req.method === "GET" && url.pathname === "/api/settings") return json(res, 200, settings.view());
  if (req.method === "POST" && url.pathname === "/api/settings") {
    let payload;
    try {
      payload = await readJson(req);
    } catch {
      return json(res, 400, { error: "invalid JSON" });
    }
    if (!payload || typeof payload.geoRouting !== "boolean") return json(res, 400, { error: "geoRouting must be true or false" });
    await settings.setGeoRouting(payload.geoRouting);
    return json(res, 200, settings.view());
  }
  const space = access.spaceFor(who);
  // Admins may name another account's space (from ?all=1 history) to download its builds.
  const spaceParam = url.searchParams.get("space");
  const readSpace = spaceParam && isAdmin(who) && SPACE_RE.test(spaceParam) ? spaceParam : space;
  if (req.method === "GET" && url.pathname === "/api/status") {
    if (url.searchParams.get("plan") === "refresh") plans.forget(who.id);
    const mine = jobsOf(space);
    const { plan, status } = await planOf(req, who);
    const back = `${PUBLIC_URL || `https://${publicHost(req)}`}/studio`;
    return json(res, 200, {
      live: liveModelConfigured() && !mockMode(), model: liveModelConfigured() && !mockMode() ? makeProvider().model : null,
      busy: mine.length > 0, previewOrigin: PREVIEW_ORIGIN, previewBase: `${PREVIEW_ORIGIN}/${space}`,
      job: mine[0] ? jobView(mine[0]) : null, jobs: mine.map((j) => jobView(j)),
      ...(isAdmin(who) && url.searchParams.get("all") === "1" ? { allJobs: [...jobs.values()].map((j) => jobView(j, true)) } : {}),
      me: { name: who.name, kind: who.kind, role: who.role },
      plan: {
        id: plan.id, name: plan.name, builds: Number.isFinite(plan.builds) ? plan.builds : null, used: access.buildsThisMonth(who),
        concurrent: plan.concurrent, status,
        ...(who.kind === "user" ? { links: plans.links(back) } : {}),
      },
    });
  }
  if (req.method === "GET" && url.pathname === "/api/history") {
    if (isAdmin(who) && url.searchParams.get("all") === "1") {
      const spaces = (await fs.readdir(OUT, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory() && SPACE_RE.test(d.name)).map((d) => d.name);
      return json(res, 200, await history(spaces, { tagged: true }));
    }
    return json(res, 200, await history([space]));
  }
  if (req.method === "GET" && url.pathname === "/api/download") {
    const name = url.searchParams.get("dir") ?? "";
    const dir = name && !/[\\/]/.test(name) ? confined(spaceDir(readSpace), name) : null;
    if (!dir) return res.writeHead(400).end("dir must name a deliverable folder");
    try {
      await fs.access(path.join(dir, "conjure.json"));
    } catch {
      return res.writeHead(404).end("not a deliverable");
    }
    const z = await zipDeliverable(dir);
    res.writeHead(200, {
      "content-type": "application/zip",
      "content-length": z.buffer.length,
      "content-disposition": `attachment; filename="${z.name.replace(/[^\w.-]/g, "_")}"`,
    });
    return res.end(z.buffer);
  }
  if (req.method === "POST" && url.pathname === "/api/cancel") {
    // ?id=<run id> stops one run; without it, every run of this account. Admins may stop any run.
    const id = url.searchParams.get("id");
    if (id) {
      const j = jobs.get(id);
      if (!j || (j.space !== space && !isAdmin(who))) return json(res, 404, { error: "no such run" });
      j.controller.abort();
      return json(res, 200, { cancelled: true });
    }
    const mine = jobsOf(space);
    for (const j of mine) j.controller.abort();
    return json(res, 200, { cancelled: mine.length > 0 });
  }
  if (req.method === "POST" && (url.pathname === "/api/conjure" || url.pathname === "/api/refine")) {
    let payload;
    try {
      // Room for a 4,000-character intent or change in any language: a character can be six bytes as JSON.
      payload = await readJson(req, 64 * 1024);
    } catch {
      return res.writeHead(400).end("invalid JSON");
    }
    if (url.pathname === "/api/conjure") {
      if (typeof payload.intent !== "string" || !payload.intent.trim() || payload.intent.length > 4000) {
        return res.writeHead(400).end("intent must be a non-empty string under 4000 chars");
      }
      await fs.mkdir(spaceDir(space), { recursive: true });
      return runJob(req, res, who, (provider, signal, onEvent) =>
        conjure({ intent: payload.intent, provider, outDir: spaceDir(space), signal, onEvent }), payload.intent.slice(0, 120), geoAnnotation(req, payload, payload.intent));
    }
    // Refinements only ever touch the caller's own builds.
    const dir = typeof payload.dir === "string" && !payload.dir.includes("/") && !payload.dir.includes("\\") ? confined(spaceDir(space), payload.dir) : null;
    if (!dir) return res.writeHead(400).end("dir must name a deliverable folder");
    try {
      await fs.access(path.join(dir, "conjure.json"));
    } catch {
      return res.writeHead(404).end("no such build");
    }
    if (typeof payload.change !== "string" || !payload.change.trim() || payload.change.length > 4000) {
      return res.writeHead(400).end("change must be a non-empty string under 4000 chars");
    }
    return runJob(req, res, who, (provider, signal, onEvent) =>
      refine({ dir, change: payload.change, provider, signal, onEvent }), `refine ${payload.dir}: ${payload.change.slice(0, 100)}`, geoAnnotation(req, payload, payload.change), dir);
  }
  res.writeHead(404).end("not found");
}));

const preview = http.createServer(guarded(async (req, res) => {
  if (req.method !== "GET") return res.writeHead(405).end();
  const url = requestUrl(req);
  if (!url) return res.writeHead(400).end("bad request");
  let rel;
  try {
    rel = decodeURIComponent(url.pathname.slice(1));
  } catch {
    return res.writeHead(400).end("bad path");
  }
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
  const file = confined(OUT, rel);
  if (!file) return res.writeHead(400).end("bad path");
  // Paths are /<space>/<deliverable>/<file>. Run records stay private: only the deliverable's own files are served.
  // Checked on the resolved path, so "//", "./" or an encoded "../" can't dress up a private file's name.
  const parts = path.relative(OUT, file).split(path.sep);
  if (parts.length < 3 || !SPACE_RE.test(parts[0]) || access.isBlockedSpace(parts[0])) return res.writeHead(404).end("not found");
  // Case-insensitive disks (and Windows' trailing dots, spaces and ":streams") open the same file under other names.
  const name = parts.at(-1).split(":")[0].replace(/[. ]+$/, "").toLowerCase();
  if (name === "transcript.jsonl" || (parts.length === 3 && (name === "conjure.json" || isTempOf(name, "conjure.json")))) return res.writeHead(404).end("not found");
  return serveFile(res, file);
}));

// A restart or deploy stops runs the way the Stop button does, so a refine that was half way
// through puts the build's files back before the process goes.
const SHUTDOWN_MS = 8000;
async function shutdown() {
  if (stopping) return process.exit(1); // asked twice: stop now
  stopping = true;
  for (const j of jobs.values()) j.controller.abort();
  const until = Date.now() + SHUTDOWN_MS;
  while (jobs.size && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

server.listen(PORT, HOST, () => {
  const mode = mockMode() ? "test mode: scripted mock" : liveModelConfigured() ? `live: ${makeProvider().model}` : "NO LIVE MODEL: builds and forecasts are refused";
  console.log(`✦ Conjure UI on http://${HOST === "127.0.0.1" ? "localhost" : HOST}:${PORT}  (${mode}${ACCESS_TOKEN ? ", sign-in required" : ""})`);
});
preview.listen(PREVIEW_PORT, HOST, () => console.log(`  previews on ${PREVIEW_ORIGIN}`));
