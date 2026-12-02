// Fetches public web pages for Conjure Search and turns them into readable text.
//
// The server is a cloud VM: its metadata service (169.254.169.254) hands out cloud credentials and
// Conjure itself listens on localhost. So a page is only fetched from a public address. The address is
// checked when the socket connects (the DNS answer actually used, so a rebinding DNS server can't swap
// it), and again on every redirect. Pages are capped in size and time, and only HTML or text is read.
import http from "node:http";
import https from "node:https";
import dns from "node:dns";
import net from "node:net";
import zlib from "node:zlib";

const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 4;
const UA = "ConjureBot/1.0 (+https://conjure.infinitumcorporation.ai; Infinitum Corporation research)";

/** True for addresses that must never be fetched: private, loopback, link-local, metadata, multicast, reserved. */
export function blockedAddress(ip) {
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      (a === 169 && b === 254) || // link-local, cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || // 192.0.0.0/24, 192.0.2.0/24 (RFC 5737)
      (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113); // documentation (RFC 5737)
  }
  if (net.isIPv6(ip)) {
    // The WHATWG URL parser rewrites an embedded IPv4 as hex (::ffff:127.0.0.1 becomes ::ffff:7f00:1), so
    // compare the canonical form, not the spelling the caller passed in.
    const v = canonicalIPv6(ip);
    if (!v) return true;
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(v);
    if (mapped) {
      const n = parseInt(mapped[1], 16) * 65536 + parseInt(mapped[2], 16);
      return blockedAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
    }
    // 6to4 (2002::/16) carries an IPv4 address in its second and third groups; judge that address too.
    const groups = ipv6Groups(v);
    if (groups && groups[0] === 0x2002) {
      const n = groups[1] * 65536 + groups[2];
      return blockedAddress([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join("."));
    }
    // Only 2000::/3 is globally routed unicast. Allow that and refuse everything else, so unique-local (fc00::/7),
    // link-local, deprecated site-local (fec0::/10), multicast, "::" / "::1", and the NAT64 and ::/96 forms are all
    // refused without a list to keep up to date.
    return !/^[23]/.test(v);
  }
  return true;
}

/** The compressed lowercase form of an IPv6 address (as the URL parser writes it), or null if it won't parse. */
function canonicalIPv6(ip) {
  try {
    return new URL(`http://[${ip}]/`).hostname.slice(1, -1).toLowerCase();
  } catch {
    return null;
  }
}

/** The eight 16-bit groups of a canonical (compressed) IPv6 address, or null if it doesn't parse. */
function ipv6Groups(v) {
  const halves = v.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 1) return null;
  const fill = new Array(halves.length === 2 ? missing : 0).fill("0");
  const all = [...head, ...fill, ...tail];
  if (all.length !== 8 || !all.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  return all.map((g) => parseInt(g, 16));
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

function getOnce(u, signal) {
  return new Promise((resolve, reject) => {
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(u, {
      method: "GET",
      lookup: guardedLookup,
      signal,
      headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,text/plain;q=0.8", "accept-encoding": "gzip, deflate, br", "accept-language": "ru,en;q=0.8" },
    }, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        return resolve({ redirect: new URL(res.headers.location, u).toString() });
      }
      const type = String(res.headers["content-type"] || "");
      if (status >= 400) {
        res.resume();
        return reject(new Error(`HTTP ${status}`));
      }
      if (type && !/text\/html|application\/xhtml|text\/plain/i.test(type)) {
        res.resume();
        return reject(new Error(`not a web page (${type.split(";")[0]})`));
      }
      const enc = String(res.headers["content-encoding"] || "").toLowerCase();
      const stream = enc === "gzip" ? res.pipe(zlib.createGunzip()) : enc === "deflate" ? res.pipe(zlib.createInflate()) : enc === "br" ? res.pipe(zlib.createBrotliDecompress()) : res;
      const chunks = [];
      let size = 0;
      stream.on("data", (c) => {
        size += c.length;
        if (size > MAX_BYTES) {
          req.destroy();
          resolve({ body: Buffer.concat(chunks).toString("utf8"), type, truncated: true });
        } else chunks.push(c);
      });
      stream.on("end", () => resolve({ body: Buffer.concat(chunks).toString("utf8"), type }));
      stream.on("error", reject);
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
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/**
 * Every block from an opening tag of one of `names` to its closing tag, in document order, not nested: the first
 * closing tag ends the block. An opening tag with no closing tag is not a block. The next closing tag for each name
 * is remembered, so the scan stays linear even on a page full of unclosed tags (a regex per tag would be quadratic).
 */
function findBlocks(html, names) {
  const openRe = new RegExp(`<(${names})\\b`, "gi");
  const closes = new Map();
  const blocks = [];
  let m;
  while ((m = openRe.exec(html))) {
    const name = m[1].toLowerCase();
    let c = closes.get(name);
    if (!c) closes.set(name, (c = { re: new RegExp(`</${name}>`, "gi"), at: undefined }));
    // A cached close at or after this opening tag is still the first one; a null means there is none after it.
    if (c.at === undefined || (c.at && c.at.index < m.index)) {
      c.re.lastIndex = m.index;
      const f = c.re.exec(html);
      c.at = f ? { index: f.index, end: f.index + f[0].length } : null;
    }
    if (!c.at) continue;
    const gt = html.indexOf(">", m.index);
    const innerStart = gt >= 0 && gt < c.at.index ? gt + 1 : m.index + m[0].length;
    blocks.push({ start: m.index, innerStart, innerEnd: c.at.index, end: c.at.end });
    openRe.lastIndex = c.at.end;
  }
  return blocks;
}

/** Removes every block of the given tag names (script, nav, ...), leaving a space where each was. */
function stripBlocks(html, names) {
  let out = "";
  let last = 0;
  for (const b of findBlocks(html, names)) {
    out += html.slice(last, b.start) + " ";
    last = b.end;
  }
  return out + html.slice(last);
}

/** Removes HTML comments. A comment that is never closed is left as it is, along with everything after it. */
function stripComments(html) {
  let out = "";
  let at = 0;
  for (;;) {
    const s = html.indexOf("<!--", at);
    const e = s < 0 ? -1 : html.indexOf("-->", s + 4);
    if (e < 0) break;
    out += html.slice(at, s) + " ";
    at = e + 3;
  }
  return out + html.slice(at);
}

/** Readable text from HTML: the main article when there is one, without scripts, menus or footers. */
export function extractText(html) {
  const titleBlock = findBlocks(html, "title")[0];
  const title = decodeEntities((titleBlock ? html.slice(titleBlock.innerStart, titleBlock.innerEnd) : "").replace(/\s+/g, " ").trim());
  let body = stripBlocks(stripComments(html), "script|style|noscript|template|svg|iframe|form|button|select");
  body = stripBlocks(body, "nav|header|footer|aside");
  const mainBlock = findBlocks(body, "article|main")[0];
  if (mainBlock) {
    const main = body.slice(mainBlock.innerStart, mainBlock.innerEnd);
    if (main.replace(/<[^<>]+>/g, "").trim().length > 400) body = main;
  }
  const text = decodeEntities(
    body
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/blockquote)\b[^<>]*>/gi, "\n")
      .replace(/<li\b[^<>]*>/gi, "\n• ")
      .replace(/<[^<>]+>/g, " "),
  )
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text };
}
