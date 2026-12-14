// Verifier: deterministic checks run against the conjured workspace.
// Failures are fed back to the model so it can repair its own output.
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";

function nodeCheck(file, root) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--check", file], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" } });
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => {
      // Keep only the useful part: "file:line", the source excerpt and the error line,
      // with workspace-relative paths and no ANSI colour codes or internal stack frames.
      const detail = stderr
        .replace(/\x1b\[[0-9;]*m/g, "")
        .split(/\r?\n/)
        .filter((l) => !/^\s+at /.test(l) && l.trim() !== "")
        .map((l) => l.split(root + path.sep).join("").split(root).join(""))
        .slice(0, 4)
        .join("\n");
      resolve({ ok: code === 0, detail });
    });
  });
}

/** True when the code compiles as a classic browser script. Compiled only, never run. */
function isClassicScript(code) {
  try {
    new vm.Script(code);
    return true;
  } catch {
    return false;
  }
}

/**
 * Syntax-checks JavaScript as the given kinds, passing if it is valid as any of them: "script"
 * (classic browser script), "cjs" (Node CommonJS) or "mjs" (ES module). Each check runs on a copy
 * whose extension fixes how Node reads it: for a plain .js file Node goes by the nearest
 * package.json, which may be Conjure's own, so the same file passed in one folder and failed in
 * another. A failure reports what the last kind tried said, under the file's own name.
 */
async function checkScript(workspace, name, code, kinds) {
  if (kinds.includes("script") && isClassicScript(code)) return { ok: true, detail: "" };
  const dir = path.join(workspace.root, ".conjure-check");
  await fs.mkdir(dir, { recursive: true });
  let result;
  for (const ext of kinds.filter((k) => k !== "script")) {
    // Written directly: these are our temp files, not the deliverable's, so its file limit doesn't apply.
    const tmp = path.join(dir, `check.${ext}`);
    await fs.writeFile(tmp, code);
    result = await nodeCheck(tmp, workspace.root);
    if (result.ok) return { ok: true, detail: "" };
    result.detail = result.detail.split(path.join(".conjure-check", `check.${ext}`)).join(name);
  }
  return result;
}

// Every pattern below runs on model-written files of up to 512 KB, on the server's only event
// loop. A regex that rescans the rest of the file from each unclosed "<", "/*" or blank line
// takes minutes on such a file and stalls every request, so these scan each part once.

/** A top-level import or export statement, so errors are reported as the module's. */
const MODULE_SYNTAX = /^[^\S\n\r\u2028\u2029]*(?:import\s*[\w{*"']|export\s)/m;

/** A <title> with some text in it. */
function hasTitle(src) {
  const opener = /<title(?=[\s>])/gi;
  while (opener.exec(src)) {
    const gt = src.indexOf(">", opener.lastIndex);
    if (gt < 0) break;
    const lt = src.indexOf("<", gt + 1);
    if (lt > gt + 1 && /^<\/title>/i.test(src.slice(lt, lt + 8))) return true;
    opener.lastIndex = gt; // another opener before this ">" would end at the same place
  }
  return false;
}

function hasViewportMeta(src) {
  // Split at ">": the pattern /<meta[^>]+viewport/ can't reach past one.
  return src.split(">").some((p) => {
    const meta = p.search(/<meta/i);
    return meta >= 0 && /viewport/i.test(p.slice(meta + "<meta".length + 1));
  });
}

function checkHtml(src) {
  const problems = [];
  if (!/<html[\s>]/i.test(src)) problems.push("missing <html> element");
  if (!/<\/html>\s*$/i.test(src.trim())) problems.push("document does not end with </html>");
  if (!hasTitle(src)) problems.push("missing or empty <title>");
  if (!hasViewportMeta(src)) problems.push("missing viewport meta tag");
  // Counted in the markup: "<script>" inside a script string or a comment opens nothing.
  const markup = markupOnly(src);
  const opens = (markup.match(/<script\b/gi) || []).length;
  const closes = (markup.match(/<\/script\s*>/gi) || []).length;
  if (opens !== closes) problems.push(`unbalanced <script> tags (${opens} open, ${closes} close)`);
  return problems;
}

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|$)/i; // http:, data:, mailto:, //cdn, #anchor, empty

/**
 * The HTML comments and <script> elements of a page, in order and without overlaps. A comment has
 * only `start` and `end`; a script also has its opening tag, attributes and code. Unclosed ones are
 * left out.
 */
function* commentsAndScripts(src) {
  const opener = /<!--|<script\b/gi;
  // Once one kind has no closer, no later opener of that kind has one either.
  let comments = true;
  let scripts = true;
  let m;
  while ((m = opener.exec(src))) {
    const start = m.index;
    if (m[0] === "<!--") {
      if (!comments) continue;
      const close = src.indexOf("-->", start + 4);
      if (close < 0) {
        comments = false;
        continue;
      }
      opener.lastIndex = close + 3;
      yield { start, end: close + 3 };
    } else {
      if (!scripts) continue;
      const gt = src.indexOf(">", opener.lastIndex);
      const closer = /<\/script\s*>/gi;
      closer.lastIndex = gt + 1;
      const c = gt < 0 ? null : closer.exec(src);
      if (!c) {
        scripts = false;
        continue;
      }
      const script = { start, end: closer.lastIndex, open: src.slice(start, gt + 1), attrs: src.slice(opener.lastIndex, gt), code: src.slice(gt + 1, c.index) };
      opener.lastIndex = closer.lastIndex;
      yield script;
    }
  }
}

/**
 * The page's markup: HTML comments removed and script bodies emptied. Links written inside a
 * script string ('<a href="' + url + '">') or commented out aren't references to files.
 */
function markupOnly(src) {
  let out = "";
  let from = 0;
  for (const b of commentsAndScripts(src)) {
    out += src.slice(from, b.start) + (b.open ? `${b.open}</script>` : "");
    from = b.end;
  }
  return out + src.slice(from);
}

/** Local references in an HTML file: src/href attributes. */
function htmlRefs(html) {
  const src = markupOnly(html);
  const refs = [];
  const tag = /<(?:script|link|img|a|source|iframe|audio|video|track|embed|use|image)\b/gi;
  const attr = /\s(?:src|href|xlink:href)\s*=\s*(["'])(.*?)\1/gi;
  let next = null; // the first attribute at or after the last place searched from
  let gt = 0; // the first ">" at or after it, or -1 when there are no more
  let m;
  while ((m = tag.exec(src))) {
    if (!next || next.index < tag.lastIndex) {
      attr.lastIndex = tag.lastIndex;
      next = attr.exec(src);
      if (!next) break;
    }
    if (gt >= 0 && gt < tag.lastIndex) gt = src.indexOf(">", tag.lastIndex);
    if (gt >= 0 && next.index > gt) {
      tag.lastIndex = gt; // no reference in this tag, nor for another opener inside it
      continue;
    }
    refs.push(next[2]);
    tag.lastIndex = next.index + next[0].length;
  }
  return refs;
}

/** Relative module imports in a JS file. */
function jsRefs(src) {
  const refs = [];
  const re = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])(\.{1,2}\/[^"']+)\1/g;
  let m;
  while ((m = re.exec(src))) refs.push(m[2]);
  return refs;
}

/** Local url(...) references in CSS. */
function cssRefs(src) {
  const refs = [];
  // An unquoted value stops at the next "url(", and can't begin with the space before it.
  const re = /url\(\s*(?!\s)(?:(["'])((?:(?!url\()[^"')])+)\1\s*|((?:(?!url\()[^"')])+))\)/gi;
  let m;
  while ((m = re.exec(src))) refs.push((m[2] ?? m[3]).trim());
  return refs;
}

/** Returns the refs that point to local files that don't exist. */
function missingRefs(fromFile, refs, files) {
  const missing = [];
  const baseDir = path.posix.dirname(fromFile);
  for (const raw of refs) {
    const ref = raw.trim();
    if (EXTERNAL.test(ref) || ref.includes("${") || ref.includes("{{")) continue;
    let clean = ref.split(/[?#]/)[0];
    try {
      clean = decodeURI(clean);
    } catch {}
    if (!clean) continue;
    const target = path.posix.normalize(clean.startsWith("/") ? clean.slice(1) : path.posix.join(baseDir, clean));
    if (target === ".." || target.startsWith("../")) {
      missing.push(`${ref} (outside the deliverable)`);
      continue;
    }
    const isDir = target.endsWith("/") || target === ".";
    const candidates = isDir ? [path.posix.join(target, "index.html")] : [target];
    if (!candidates.some((c) => files.includes(c))) missing.push(ref);
  }
  return [...new Set(missing)];
}

/**
 * CSS with comments and strings blanked in one pass, in the order they appear: comments don't nest,
 * and a "/*" inside a string doesn't start one.
 */
function stripCss(src) {
  const opener = /\/\*|["']/g;
  const body = { '"': /[^"\\\n]*(?:\\[\s\S][^"\\\n]*)*/y, "'": /[^'\\\n]*(?:\\[\s\S][^'\\\n]*)*/y };
  // How far a string with no closing quote ran: a quote inside that stretch can't close either.
  const unclosed = { '"': 0, "'": 0 };
  let comments = true;
  let out = "";
  let from = 0;
  let m;
  while ((m = opener.exec(src))) {
    let end;
    if (m[0] === "/*") {
      if (!comments) continue;
      const close = src.indexOf("*/", m.index + 2);
      if (close < 0) {
        comments = false;
        continue;
      }
      end = close + 2;
    } else {
      const quote = m[0];
      if (m.index < unclosed[quote]) continue;
      const re = body[quote];
      re.lastIndex = m.index + 1;
      re.exec(src);
      if (src[re.lastIndex] !== quote) {
        unclosed[quote] = re.lastIndex;
        continue;
      }
      end = re.lastIndex + 1;
    }
    out += src.slice(from, m.index) + " ";
    from = opener.lastIndex = end;
  }
  return out + src.slice(from);
}

function checkCss(src) {
  const problems = [];
  const stripped = stripCss(src);
  if (stripped.includes("/*")) problems.push("unterminated /* comment");
  let depth = 0;
  for (const ch of stripped) {
    if (ch === "{") depth++;
    else if (ch === "}" && --depth < 0) break;
  }
  if (depth !== 0) problems.push(depth > 0 ? `${depth} unclosed {` : "unexpected }");
  return problems;
}

function extractInlineScripts(src) {
  const scripts = [];
  // Comments are matched too, so a commented-out script is skipped.
  for (const { attrs, code } of commentsAndScripts(src)) {
    if (attrs === undefined) continue;
    if (/(?:^|\s)src\s*=/i.test(attrs)) continue;
    // The type attribute may be quoted or not; data blocks (importmap, JSON, templates) aren't JavaScript.
    const type = /(?:^|\s)type\s*=\s*["']?\s*([^"'\s>]*)/i.exec(attrs)?.[1].toLowerCase() ?? "";
    if (type && type !== "module" && !/^(text|application)\/javascript/.test(type)) continue;
    scripts.push({ module: type === "module", code });
  }
  return scripts;
}

/**
 * Run all checks. Returns { ok, results: [{file, check, ok, detail}] }.
 * `expected` is the list of files the plan promised.
 */
export async function verifyWorkspace(workspace, expected = []) {
  const files = await workspace.list();
  const results = [];

  for (const f of expected) {
    if (!files.includes(f)) results.push({ file: f, check: "exists", ok: false, detail: "planned file was not written" });
  }
  if (files.length === 0) results.push({ file: "*", check: "exists", ok: false, detail: "no files were written" });

  for (const f of files) {
    const ext = path.extname(f).toLowerCase();
    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
      const code = await workspace.read(f);
      // A .js file may be a browser script, a Node script or a module; .cjs and .mjs say which.
      const kinds = ext === ".js" ? ["script", ...(MODULE_SYNTAX.test(code) ? ["cjs", "mjs"] : ["mjs", "cjs"])] : [ext.slice(1)];
      const r = await checkScript(workspace, f, code, kinds);
      results.push({ file: f, check: "js-syntax", ...r });
      const missing = missingRefs(f, jsRefs(code), files);
      if (missing.length) results.push({ file: f, check: "imports", ok: false, detail: `imports missing files: ${missing.join(", ")}` });
    } else if (ext === ".css") {
      const src = await workspace.read(f);
      const problems = checkCss(src);
      results.push({ file: f, check: "css", ok: problems.length === 0, detail: problems.join("; ") });
      const missing = missingRefs(f, cssRefs(src), files);
      if (missing.length) results.push({ file: f, check: "links", ok: false, detail: `url() points to missing files: ${missing.join(", ")}` });
    } else if (ext === ".json") {
      let parsed;
      try {
        parsed = JSON.parse(await workspace.read(f));
        results.push({ file: f, check: "json", ok: true, detail: "" });
      } catch (e) {
        results.push({ file: f, check: "json", ok: false, detail: e.message });
      }
      if (parsed && path.posix.basename(f) === "package.json") {
        // Entry points named in package.json must exist.
        const entries = [];
        if (typeof parsed.main === "string") entries.push(parsed.main);
        if (typeof parsed.bin === "string") entries.push(parsed.bin);
        else if (parsed.bin && typeof parsed.bin === "object") entries.push(...Object.values(parsed.bin).filter((v) => typeof v === "string"));
        const missing = missingRefs(f, entries.map((e) => (e.startsWith(".") ? e : `./${e}`)), files);
        results.push({ file: f, check: "entry", ok: missing.length === 0, detail: missing.length ? `main/bin point to missing files: ${missing.join(", ")}` : "" });
      }
    } else if (ext === ".html" || ext === ".htm") {
      const src = await workspace.read(f);
      const problems = checkHtml(src);
      results.push({ file: f, check: "html", ok: problems.length === 0, detail: problems.join("; ") });
      const missing = missingRefs(f, htmlRefs(src), files);
      results.push({ file: f, check: "links", ok: missing.length === 0, detail: missing.length ? `points to missing files: ${missing.join(", ")}` : "" });
      const scripts = extractInlineScripts(src);
      for (let i = 0; i < scripts.length; i++) {
        const name = `${f}#script${i + 1}`;
        const r = await checkScript(workspace, name, scripts[i].code, scripts[i].module ? ["mjs"] : ["script", "cjs"]);
        results.push({ file: name, check: "js-syntax", ...r });
      }
    }
  }

  // Clean up temp check files.
  await fs.rm(path.join(workspace.root, ".conjure-check"), { recursive: true, force: true });

  return { ok: results.every((r) => r.ok), results };
}

export function formatFailures(report) {
  return report.results
    .filter((r) => !r.ok)
    .map((r) => `- ${r.file} [${r.check}]: ${r.detail || "failed"}`)
    .join("\n");
}
