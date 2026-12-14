// Guessing lockout: an address that sends too many wrong tokens, keys or session
// cookies is refused for a while, so staff tokens and product keys can't be
// brute-forced through the API.
import net from "node:net";

/** The client's address. Behind the local proxy (Caddy on AWS, nginx in Russia), both of which
 * overwrite X-Forwarded-For with the real client, the last entry is the client; otherwise the
 * socket's own address. A client can't spoof this: a forged header from outside is replaced. */
export function clientIp(req) {
  const socket = req.socket?.remoteAddress || "";
  const local = socket === "127.0.0.1" || socket === "::1" || socket === "::ffff:127.0.0.1";
  if (local) {
    const fwd = String(req.headers?.["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (fwd.length) return fwd[fwd.length - 1];
  }
  return socket || "unknown";
}

/** What wrong guesses are counted against. One IPv6 subscriber holds a whole /64 and can use a new
 * address for every request, so IPv6 counts by /64. IPv4, also when written as IPv6, counts by address. */
export function guessKey(ip) {
  const bare = String(ip).split("%")[0];
  if (!net.isIPv6(bare)) return ip;
  // The URL parser writes every spelling one way: lower-case hex groups, one "::" at most.
  const [head, tail] = new URL(`http://[${bare}]`).hostname.slice(1, -1).split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  if (groups.slice(0, 5).every((g) => g === "0") && groups[5] === "ffff") {
    return groups.slice(6).flatMap((g) => [parseInt(g, 16) >> 8, parseInt(g, 16) & 255]).join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

export class GuessGuard {
  /** @param {{maxFailures?: number, windowMs?: number, lockMs?: number, maxEntries?: number, now?: () => number}} [o] */
  constructor({ maxFailures = 10, windowMs = 15 * 60_000, lockMs = 15 * 60_000, maxEntries = 10_000, now = Date.now } = {}) {
    Object.assign(this, { maxFailures, windowMs, lockMs, maxEntries, now });
    /** @type {Map<string, {count: number, first: number, until: number, forgiven?: boolean}>} */
    this.entries = new Map();
  }

  /** Seconds until this address may try again, or 0 when it isn't locked out. */
  retryAfter(ip) {
    const e = this.entries.get(guessKey(ip));
    if (!e || e.until <= this.now()) return 0;
    return Math.ceil((e.until - this.now()) / 1000);
  }

  /** Record one wrong credential; returns true when this failure locks the address out. */
  fail(ip) {
    const t = this.now();
    const key = guessKey(ip);
    let e = this.entries.get(key);
    if (!e || t - e.first > this.windowMs) e = { count: 0, first: t, until: 0 };
    e.count++;
    if (e.count >= this.maxFailures) e.until = t + this.lockMs;
    this.entries.delete(key); // re-insert so the Map stays ordered oldest first
    this.entries.set(key, e);
    if (this.entries.size > this.maxEntries) this.prune();
    return e.until > t;
  }

  /** A right credential forgives earlier mistakes, once per window: forgiving every time would let
   * anyone with a valid account alternate it with wrong guesses and never be locked out. */
  succeed(ip) {
    const t = this.now();
    const e = this.entries.get(guessKey(ip));
    if (!e || e.until > t || (e.forgiven && t - e.first <= this.windowMs)) return;
    Object.assign(e, { count: 0, first: t, until: 0, forgiven: true });
  }

  /** Drop expired entries, then the oldest ones, so memory stays bounded under a flood. */
  prune() {
    const t = this.now();
    for (const [ip, e] of this.entries) if (e.until <= t && t - e.first > this.windowMs) this.entries.delete(ip);
    for (const ip of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) break;
      this.entries.delete(ip);
    }
  }
}

/**
 * Whether a Host header can't have been pointed at this computer by someone else's DNS: an IP
 * address, localhost, or a name the operator declared. A server with no sign-in checks this,
 * because a web page whose domain resolves to 127.0.0.1 ("DNS rebinding") is same-origin with it.
 */
export function isLocalName(host, declared = []) {
  if (!host) return true; // browsers always send one
  let name;
  try {
    name = new URL(`http://${host}`).hostname.replace(/\.$/, "");
  } catch {
    return false;
  }
  if (net.isIP(name.replace(/^\[|\]$/g, ""))) return true;
  return name === "localhost" || name.endsWith(".localhost") || declared.includes(name);
}
