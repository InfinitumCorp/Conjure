// Fetches public web pages for Conjure Search and turns them into readable text.
//
// The server is a cloud VM: its metadata service (169.254.169.254) hands out cloud credentials and
// Conjure itself listens on localhost. So a page is only fetched from a public address. The address is
// checked when the socket connects (the DNS answer actually used, so a rebinding DNS server can't swap
// it), and again on every redirect. Pages are capped in size and time, and only HTML or text is read.
// Pages are always fetched directly: an environment proxy would resolve the name itself, unchecked.
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import zlib from "node:zlib";

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 4;
const UA = "ConjureBot/1.0 (+https://conjure.infinitumcorporation.ai; Infinitum Corporation research)";
// Not the global agents: with NODE_USE_ENV_PROXY those send requests through HTTP(S)_PROXY.
const AGENTS = { "http:": new http.Agent(), "https:": new https.Agent() };

function ipv6Groups(ip) {
  let s = String(ip).toLowerCase().replace(/%.*$/, "");
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const p = dotted[1].split(".").map(Number);
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    s = s.slice(0, -dotted[1].length) + `${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const parts = s.split("::");
  if (parts.length > 2) return null;
  const head = parts[0] ? parts[0].split(":") : [];
  const tail = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (parts.length === 1 ? head.length !== 8 : missing < 1) return null;
  const raw = [...head, ...(parts.length === 2 ? Array(missing).fill("0") : []), ...tail];
  if (raw.length !== 8 || raw.some((h) => !/^[0-9a-f]{1,4}$/.test(h))) return null;
  return raw.map((h) => parseInt(h, 16));
}
const embeddedV4 = (g, i) => `${g[i] >> 8}.${g[i] & 255}.${g[i + 1] >> 8}.${g[i + 1] & 255}`;

/** True for addresses that must never be fetched: private, loopback, link-local, metadata, multicast, reserved. */
export function blockedAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      (a === 169 && b === 254) || // link-local, cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  if (net.isIPv6(ip)) {
    const g = ipv6Groups(ip);
    if (!g) return true;
    const zeros = (n) => g.slice(0, n).every((x) => x === 0);
    if (zeros(5) && g[5] === 0xffff) return blockedAddress(embeddedV4(g, 6));
    if (zeros(6)) return true;
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return blockedAddress(embeddedV4(g, 6));
    if (g[0] === 0x64 && g[1] === 0xff9b) return true;
    if (g[0] === 0x2002) return blockedAddress(embeddedV4(g, 1));
    if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true;
    if ((g[0] & 0xfe00) === 0xfc00) return true;
    if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0) return true;
    if ((g[0] & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

/** A DNS lookup that refuses blocked addresses; used by the socket itself. */
function guardedLookup(hostname, options, cb) {
  dns.lookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err);
    const ok = addrs.filter((a) => !blockedAddress(a.address));
    if (!ok.length) return cb(Object.assign(new Error(`${hostname} is not a public address`), { code: "EBLOCKED" }));
    if (options?.all) return cb(null, ok);
    cb(null, ok[0].address, ok[0].family);
  });
}

/** Accepts only http(s) URLs on the standard ports, with no credentials and no bare IPs that are blocked. */
export function allowedUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password) return null;
  if (u.port && u.port !== "80" && u.port !== "443") return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host) && blockedAddress(host)) return null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || host.endsWith(".local")) return null;
  u.hash = "";
  return u;
}

/**
 * A page's bytes as text, in the encoding it declares. Many Russian sites still send
 * windows-1251 or KOI8-R, which read as UTF-8 would reach the model as noise.
 * A byte order mark wins, then the Content-Type header, then the page's own <meta>.
 */
export function decodeBody(bytes, type = "") {
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? "utf-8" : null;
  const header = /;\s*charset\s*=\s*"?([\w.:-]+)/i.exec(type)?.[1];
  // The declaration has to be near the top, in ASCII, so the bytes can be searched as Latin-1.
  const meta = /<meta\b[^<>]{0,200}?\bcharset\s*=\s*["']?\s*([\w.:-]+)/i.exec(bytes.subarray(0, 4096).toString("latin1"))?.[1];
  for (const label of [bom, header, /^utf-16/i.test(meta ?? "") ? "utf-8" : meta]) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch { /* a charset nobody knows: try the next declaration */ }
  }
  return new TextDecoder().decode(bytes);
}

/** One request, no redirects. Callers check the URL with allowedUrl first (exported for tests). */
export function getOnce(u, signal) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(u, {
      method: "GET",
      agent: AGENTS[u.protocol],
      lookup: guardedLookup,
      signal,
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,text/plain;q=0.8", "accept-encoding": "gzip, deflate, br", "accept-language": "ru,en;q=0.8" },
    }, (res) => {
      const status = res.statusCode ?? 0;
      // A reply we won't read is hung up on: draining it would download any size until the timeout.
      const refuse = (why) => {
        reject(new Error(why));
        req.destroy();
      };
      if (status >= 300 && status < 400 && res.headers.location) {
        // Thrown here, a bad Location header would be uncaught and take the server down.
        try {
          resolve({ redirect: new URL(res.headers.location, u).toString() });
        } catch {
          return refuse("bad redirect");
        }
        return req.destroy();
      }
      const type = String(res.headers["content-type"] || "");
      if (status >= 400) return refuse(`HTTP ${status}`);
      if (type && !/text\/html|application\/xhtml|text\/plain/i.test(type)) return refuse(`not a web page (${type.split(";")[0]})`);
      const enc = String(res.headers["content-encoding"] || "").toLowerCase();
      const stream = enc === "gzip" ? res.pipe(zlib.createGunzip()) : enc === "deflate" ? res.pipe(zlib.createInflate()) : enc === "br" ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks = [];
      let size = 0;
      const body = () => decodeBody(Buffer.concat(chunks), type);
      stream.on("data", (c) => {
        size += c.length;
        if (size > MAX_BYTES) {
          stream.destroy();
          req.destroy();
          resolve({ body: body(), type, truncated: true });
        } else chunks.push(c);
      });
      stream.on("end", () => resolve({ body: body(), type }));
      stream.on("error", (err) => {
        reject(err);
        req.destroy();
      });
      // pipe() doesn't pass a dropped connection on to the decompressor.
      if (stream !== res) res.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

/**
 * Fetches one public page. Resolves to { url, title, text } or rejects with a short reason.
 * @param {string} raw
 * @param {{ signal?: AbortSignal, get?: typeof getOnce }} [o] get: tests swap the network call
 */
export async function fetchPage(raw, { signal, get = getOnce } = {}) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let url = raw;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = allowedUrl(url);
    if (!u) throw new Error("not a public web address");
    const r = await get(u, sig);
    if (r.redirect) {
      url = r.redirect;
      continue;
    }
    const page = /html/i.test(r.type) || /<html|<body|<p[\s>]/i.test(r.body.slice(0, 2000)) ? extractText(r.body) : { title: "", text: r.body };
    return { url: u.toString(), ...page };
  }
  throw new Error("too many redirects");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", laquo: "«", raquo: "»", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    const name = e.toLowerCase();
    return Object.hasOwn(ENTITIES, name) ? ENTITIES[name] : m;
  });
}

// The helpers below make one pass each. The obvious regexes (<!--[\s\S]*?-->, <script[\s\S]*?</script>,
// <[^>]+>) rescan the rest of the page from every unclosed "<", so a hostile 2 MB page could
// keep the server busy for many minutes.

/** Replaces each <!-- comment --> with a space. An unclosed one is left as it is. */
function stripComments(html) {
  let out = "";
  let from = 0;
  for (;;) {
    const open = html.indexOf("<!--", from);
    const close = open < 0 ? -1 : html.indexOf("-->", open + 4);
    if (close < 0) return out + html.slice(from);
    out += html.slice(from, open) + " ";
    from = close + 3;
  }
}

/** Applies tag regexes only up to the last ">": past it nothing can match, but each "<" would be tried. */
function withinTags(html, apply) {
  const end = html.lastIndexOf(">") + 1;
  return apply(html.slice(0, end)) + html.slice(end);
}

/**
 * Each <tag…</tag> block for the given tags, in order, without overlaps. With `wholeTag`, the
 * opening tag must end in ">" before the closer, and `inner` is what lies between them.
 */
function* blocks(html, tags, { wholeTag = false } = {}) {
  const open = new RegExp(`<(${tags})\\b`, "gi");
  const unclosed = new Set(); // no closer further on means none for any later opener either
  let m;
  while ((m = open.exec(html))) {
    const tag = m[1].toLowerCase();
    if (unclosed.has(tag)) continue;
    const gt = wholeTag ? html.indexOf(">", open.lastIndex) : -1;
    const close = new RegExp(`</${tag}>`, "gi");
    close.lastIndex = wholeTag ? gt + 1 : open.lastIndex;
    const c = wholeTag && gt < 0 ? null : close.exec(html);
    if (!c) {
      unclosed.add(tag);
      continue;
    }
    yield { start: m.index, end: close.lastIndex, inner: wholeTag ? html.slice(gt + 1, c.index) : "" };
    open.lastIndex = close.lastIndex;
  }
}

function stripBlocks(html, tags) {
  let out = "";
  let from = 0;
  for (const b of blocks(html, tags)) {
    out += html.slice(from, b.start) + " ";
    from = b.end;
  }
  return out + html.slice(from);
}

const firstBlock = (html, tags) => blocks(html, tags, { wholeTag: true }).next().value?.inner;

/** Readable text from HTML: the main article when there is one, without scripts, menus or footers. */
export function extractText(html) {
  const title = decodeEntities((firstBlock(html, "title") ?? "").replace(/\s+/g, " ").trim());
  let body = stripBlocks(stripBlocks(stripComments(html), "script|style|noscript|template|svg|iframe|form|button|select"), "nav|header|footer|aside");
  const main = firstBlock(body, "article|main");
  if (main && withinTags(main, (h) => h.replace(/<[^>]+>/g, "")).trim().length > 400) body = main;
  const text = decodeEntities(
    withinTags(body, (h) =>
      h
        .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/blockquote)\b[^>]*>/gi, "\n")
        .replace(/<li\b[^>]*>/gi, "\n• ")
        .replace(/<[^>]+>/g, " "),
    ),
  )
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}
