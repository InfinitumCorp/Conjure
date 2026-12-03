// Reads a JSON request body. The raw bytes are joined first and decoded once: decoding each chunk
// on its own turns a multi-byte UTF-8 character (Cyrillic, Hindi, emoji) split across two chunks
// into replacement characters. The limit counts bytes, so it is the size the client actually sent.
/** Thrown when a body is over its byte limit. Routes answer it with 413, not 400, so a client can tell the two apart. */
export class BodyTooLarge extends Error {
  constructor() {
    super("body too large");
    this.name = "BodyTooLarge";
    this.status = 413;
  }
}

export async function readJson(req, limit = 16 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    size += buf.length;
    if (size > limit) throw new BodyTooLarge();
    chunks.push(buf);
  }
  const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  // Every route reads fields off the body (`body.user`, `payload.intent`). A bare `null` made those
  // reads throw inside an async request handler, which was never caught. Refuse it here, as the
  // routes already refuse bad JSON (their catch blocks answer 400).
  if (value === null) throw new SyntaxError("request body must be a JSON object");
  return value;
}
