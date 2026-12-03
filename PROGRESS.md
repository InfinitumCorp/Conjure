# Conjure build progress

Branch: `feat/conjure-build-2026-12-03`. Milestones and their status live in `MILESTONES.md`; this file logs what each overnight build round finished.

## Status at start of round 1 (2026-12-03)

- `npm test`: 151 passing, 0 failing.
- Open milestone items that need live services, so they were not attempted offline: M5 live baseline on the Russia models and the live re-run of the markdown case; M6 one-click deploy of a deliverable (needs the Vercel connector); M7 items (live eval, custom domain, backups, release-signed APK).
- Only remaining `TODO` comments are in `android/src/.../AdsConfig.java` and `AmplitudeConfig.java`, and they are build-tool notes, not unfinished code.

## Done

- **Client SDK typings sync** (`client/conjure.d.mts`, `test/client-types.test.js`)
  - `infinitumGeoEnabled` was exported at runtime but not declared in the typings. Now declared.
  - `clientIp` was accepted by `handleMention`, `start` and `predict` at runtime but missing from the types. Now typed on `PredictOptions` and `handleMention`.
  - New test fails if any runtime export is undeclared, if a client method is missing from `ConjureClient`, or if `clientIp` loses its type.
  - Tests: 154 passing (3 new).
- **Offline eval harness guarded by a test** (`test/eval-harness.test.js`)
  - `npm run eval -- --mock` run on 2026-12-03: 5/5 passed, 0 repairs (mock provider, no cost). Output went to a temp dir, not the repo.
  - The new test runs the mock eval into a temp directory and fails if any intent in `eval/intents.json` stops passing, if the report or `eval-results.json` is missing or malformed, or if a mock run reports a cost.
  - Tests: 155 passing (1 new).

## Round 2 (2026-12-03)

- **README accuracy** (`README.md`)
  - The test count said "44 tests"; `npm test` now runs 155, so the line says 155.
  - The CLI flags line now lists `--geo` and `--no-geo`, which `src/cli.js` already accepts and the `--help` text already documents.
  - No code changed. Tests: 155 passing, 0 failing (run before and after the edit).
- Offline sweep: no TODO or FIXME in `src/`, `client/`, `public/` or `eval/`. The only TODOs are the two build-tool notes in `android/`. No other offline milestone item is open.

## Round 3 (2026-12-03)

- **Tests for model-server resilience and secret redaction** (`test/resilience.test.js`, no source change)
  - `src/resilience.js` had no direct tests, although it guards what leaves for open-weight servers (credential redaction) and controls retries, failover and circuit breaking.
  - 11 new tests cover: Retry-After parsing (seconds and HTTP dates), backoff with jitter and the cap, the circuit breaker's closed/open/half-open cycle, redaction of each credential kind and its non-mutating message variant, failover to the next server, returning the last error response, no retry on 400, Retry-After honoured before a retry, and the cooling-down error.
  - Tests: 166 passing, 0 failing (was 155).

## Round 4 (2026-12-03)

- **Direct tests for Cumulus ID sign-in** (`test/cid.test.js`, no source change)
  - `src/cid.js` decides who gets in, but was only exercised through HTTP in the server tests.
  - 14 new tests cover: `cidConfig` env parsing and defaults; the PKCE S256 authorize URL and that the challenge matches the sealed verifier; the pending cookie's flags and TTL; the `next` open-redirect guard (absolute, protocol-relative, backslash); tampered, re-signed and expired pending cookies being refused; state mismatch and missing code (no issuer call); issuer cancel; the token request body; issuer refusal and unreachable issuer messages; oversized token and non-positive `expires_in` being dropped; and owner matching (cid, username, handle, email; empty list means nobody).
  - Tests: 180 passing, 0 failing (was 166).

## Round 5 (2026-12-03)

- **Direct tests for token accounting and cost estimates** (`test/pricing.test.js`, no source change)
  - `src/pricing.js` sets the cost shown for every run, but only one assertion covered it.
  - 7 new tests cover: the zeroed usage shape; `addUsage` summing and skipping missing, null or non-numeric fields, and returning the same total object; cache writes at 1.25x the input rate and cache reads at the read rate; zero usage costing zero and output priced separately from input; unknown models (including open-weight names) returning `null` rather than a guess; and rounding to four decimal places.
  - No prices or code changed. The rates are first-party list prices as written in the file; they were not re-checked against current pricing.
  - Tests: 187 passing, 0 failing (was 180).

## Round 6 (2026-12-03)

- **Direct tests for model selection from the environment** (`test/config.test.js`, no source change)
  - `src/config.js` decides whether a run is live or scripted and which provider it gets. Only `intEnv` and `openWeightsConfigured` were covered directly.
  - 8 new tests cover: `hasCredentials` for an API key, auth token or profile; `liveModelConfigured` (mock is not live; credentials, the gateway or a forced provider are); `makeProvider` throwing `NoLiveModelError` when nothing is configured; the mock only when asked for; Claude defaults (model, fallbacks, 3 retries, SDK timeout) and overrides from env; bad `CONJURE_MAX_RETRIES` and `CONJURE_TIMEOUT_MS` raising errors rather than defaulting; the gateway-only open-weights path; and `CONJURE_PROVIDER=open-weights` overriding credentials.
  - Tests: 195 passing, 0 failing (was 187).

## Round 7 (2026-12-03)

- **Direct tests for the zip writer** (`test/zip.test.js`, no source change)
  - `src/zip.js` builds every deliverable download, but only one end-to-end test in `conjure.test.js` checked it.
  - 6 new tests cover: a round trip of several entries (central directory walk, local header agreement, inflate and CRC check per entry); deflate chosen for repetitive text and store for a one-byte file; backslash paths written with forward slashes; non-ASCII names with the UTF-8 flag; the DOS timestamp packing at 2-second resolution; and an empty archive being just the end record.
  - Tests: 201 passing, 0 failing (was 195).

## Round 8 (2026-12-03)

- **Direct tests for the sandboxed workspace** (`test/workspace.test.js`, no source change)
  - `src/workspace.js` confines every model-supplied path and bounds what a run writes, but only one assertion in `conjure.test.js` touched it.
  - 10 new tests cover: `init` creating the root; nested relative paths staying inside; refusal of empty, non-string, rooted, drive-letter, `..` (both separators) and root-only paths; a UTF-8 write/read round trip with backslash normalisation; refusal of non-string contents without writing anything; the 512 KiB per-file limit at the exact boundary (counted in UTF-8 bytes); the 60-file limit for new files while overwrites still succeed; sorted recursive `list` and a missing root listing as empty; and `WorkspaceError` being an `Error` subclass.
  - Tests: 211 passing, 0 failing (was 201).

## Round 9 (2026-12-03)

- **Direct tests for the deliverable verifier** (`test/verify.test.js`), plus one bug fix in `src/verify.js`
  - `src/verify.js` gates every deliverable and feeds its failure text back to the model, but only a few cases were covered through `conjure.test.js`.
  - 13 new tests cover: an empty workspace; a clean deliverable passing with no scratch files left behind; each HTML failure message; unbalanced script tags; query and hash stripping, percent-decoded names, `{{`/`${` placeholders, `mailto:` and `data:` refs; refs climbing out of the deliverable; directory refs needing `index.html`; inline scripts (`application/json` skipped, module scripts checked as `.mjs`, broken classic scripts caught); CSS braces inside strings and comments; invalid JSON; `package.json` bin maps naming only the missing target; and `formatFailures`.
  - **Bug fixed:** a ref such as `<img src="..hidden.png">` (a file whose name starts with two dots) was reported as "outside the deliverable" because the check was a bare `startsWith("..")`. It now matches only `..` itself or `../` prefixes. Real escapes (`../secret.png`) are still refused.
  - Tests: 224 passing, 0 failing (was 211).

## Round 10 (2026-12-03)

- **Direct tests for the access store and plan table** (`test/access.test.js`, no source change)
  - `src/access.js` decides who may use the server and holds product keys, but accounts.test.js only reached it through HTTP.
  - 30 new tests cover: `safeEqual`; owner token on and off, and `signInByCid` for a listed owner versus anyone else; one account per cid, display-name fallbacks, no account without a cid, revoked accounts refused, and `listUsers` never exposing the cid; signed sessions (round trip, tampered, malformed and expired cookies, another owner token, revoked accounts); the sealed Cumulus ID token (bound to its account, expiry, flipped or truncated bytes, another owner token); per-account space folders; monthly build counts persisting and resetting in a new month; product keys (stored only as a hash, prefix checks, slug rules, one active key per slug, daily-limit clamping, rotation, revocation, reissue after revoke); and `planTable` concurrency clamping and fallbacks.
  - No bugs found; no source changed.
  - Tests: 254 passing, 0 failing (was 224).

## Round 11 (2026-12-03)

- **Direct tests for the staff preferences store** (`test/settings.test.js`, no source change)
  - `src/settings.js` holds the geo-routing switch. Only the geo tests touched it, through the server.
  - 11 new tests cover: `conjureDataDir` honouring `CONJURE_DATA` (resolved to an absolute path) and its default; defaults on a fresh store; a missing file loading as defaults without writing anything; a damaged file loading as defaults; only a literal `true` turning routing on at load and at `setGeoRouting` (strings, numbers, null and missing values stay off); a saved value read back by a new store; `save` writing only the known keys, creating the directory and leaving no `.tmp` file; the file being mode 0600 on POSIX; and `view()` returning a fresh object.
  - No bugs found; no source changed.
  - Tests: 265 passing, 0 failing (was 254).

## Round 12 (2026-12-03)

- **Direct tests for the prediction feed view and model choice** (`test/predict-view.test.js`, no source change)
  - `publicView` in `src/predict/service.js` decides what products and the dashboard see, but was only reached through HTTP.
  - 10 new tests cover: the summary view hiding personas, entities, feed and summary; the report's internal `steps` stripped while the rest is kept; `full` exposing personas and entities but never persona memory, and trimming the feed to the last 60 entries; `full` on a record with no simulation; geo included only when stored; the sim's round and agent counts winning over the record's fallbacks; `modelSetup` refusing with no model configured; open-weights URL taking precedence over the Anthropic key; the predict model override, then `CONJURE_MODEL`, then the default; and the mock only when asked for.
  - No bugs found; no source changed.
  - Tests: 275 passing, 0 failing (was 265).

## Round 13 (2026-12-03)

- **Direct tests for the CLI's argument handling, help, list and zip** (`test/cli.test.js`, no source change)
  - `src/cli.js` had no direct tests beyond the `--geo`/`--no-geo` flag. The script is run as a child process with a temp `CONJURE_DATA`, so no model is called.
  - 8 new tests cover: no arguments and a short `refine` or `zip` printing the usage with exit 1; `--help` exiting 0; `zip` refusing a folder without `conjure.json`; `zip --out` writing a valid zip under the folder name and reporting the file count; `list` saying so for an empty output folder; and `list` ordering deliverables newest first, with ✓/✗ marks, provider, cost, intent, and skipping folders without `conjure.json`.
  - No bugs found; no source changed.
  - Tests: 283 passing, 0 failing (was 275).

## Round 14 (2026-12-03)

- **Direct tests for the billing-hub plan lookup** (`test/plans.test.js`, no source change)
  - `src/plans.js` decides which plan unlocks paid features and how long a answer is cached. `accounts.test.js` covered only the happy path, the offline fallback and the no-token case.
  - 14 new tests cover: the default hub and trailing-slash trimming; the bearer token and JSON accept header; a fresh answer served from cache inside the TTL; `forget()` forcing a new ask; a 401 downgrading to Free with `signin`; a 5xx keeping the last paid plan as `unavailable`; a 5xx with no earlier answer falling back to Free and remembered for a minute; a network error never thrown; a non-JSON 200 treated as no paid products; the subscribe and manage links with an encoded return URL; the best paid plan winning, with past-due and bundled counting; `planTable` clamping and bad values; and the shared plan constants not being mutated.
  - No bugs found; no source changed.
  - Tests: 297 passing, 0 failing (was 283).

## Round 15 (2026-12-03)

- **Direct tests for the offline prediction mock** (`test/predict-mock.test.js`, no source change)
  - `src/predict/mock.js` stands in for Claude in prediction runs, but only the mode switch was tested directly, so nothing checked the shapes the pipeline relies on.
  - 8 new tests cover: the background brief as prose quoting the question; the world map's unique entity ids and relations that name real entities; the persona count, continuous numbering from "Already created", stance, influence and entity id ranges; determinism; the simulation round giving one action per `AGENT` id with known action kinds, targets only among real posts, and no like or reply when there are no posts; the fallback answers; and the report fetch returning a complete report with `end_turn`.
  - No bugs found; no source changed.
  - Tests: 305 passing, 0 failing (was 297).

## Round 16 (2026-12-03)

- **Direct tests for the search service wiring** (`test/search-service.test.js`, no source change)
  - `src/search/index.js` decides which engine answers (Yandex first, VEIL as fallback), the on/off switch, and the answer cache, but was only exercised through `search.test.js`'s happy paths.
  - 7 new tests cover: Yandex answering without touching VEIL; an aborted Yandex call not falling back to VEIL; VEIL alone; the `CONJURE_SEARCH=off` switch winning over any configured engine and the VM-auth folder rule; a fresh question cached apart from the normal one; the brief carrying the sources; and the cache holding 200 answers and dropping the oldest first.
  - No bugs found; no source changed.
  - Tests: 312 passing, 0 failing (was 305).

## Round 17 (2026-12-03)

- **Tests for the interface translations** (`test/i18n.test.js`, no source change)
  - `public/i18n/` had no tests. The catalogs are generated and committed, and the vendored runtime decides language, direction, placeholders and fallback on both pages.
  - 11 new tests cover: the English catalog matching `locales/en.json`; every catalog being a language in `LOCALES`; the language menu only offering languages that have a catalog; every catalog string non-empty for every English key; `{n}` placeholders matching the English string in each translation; `baseLanguage`, `directionOf` (ar/fa right to left), `format`; `detectLocale` precedence (stored choice, then `?lang=`, then browser languages, then English); and `createI18n` translating, falling back to English and matching placeholder strings in the current language.
  - **Finding (not a code bug):** only `en` is in `public/i18n/catalogs.js`. The other eight languages in `LOCALES` have no generated catalog yet, so the live language menu offers English only. Generating them needs the build-time translate step (`infinitum-nexus` packages/i18n, with its API access), which cannot run offline here. Not attempted.
  - Tests: 323 passing, 0 failing (was 312).

## Round 18 (2026-12-03)

- **Direct tests for the @conjure client SDK** (`test/client-sdk.test.js`, no source change)
  - `client/conjure.mjs` ships to products, but only type checks and incidental predict/geo tests reached it. Runtime behaviour was untested.
  - 37 new tests, all against a fake fetch (no network), cover: `parseConjureMention` (emails and longer handles not matched, question vs. context placement, bare mention, 500-character cap); `formatForecast` for failed, running and finished runs; `infinitumGeoEnabled` values; `ConjureApiError` fields; `createConjure` guards, trailing-slash trimming, the bearer header, path encoding, error messages (JSON, empty and non-JSON bodies); `wait` reporting each status/round once and the 504 deadline; `handleMention` with no mention, a bare mention and `wait: false`; `createConjureRoutes` (401, 503, 415, 400, 32000-character limit, `mention: false`, signed ticket followed by its owner only, a tampered signature, source and context handling, 404s, 502 and 429 passthrough); and the Node adapters `toWebRequest` (headers, 64 KiB limit, GET without body) and `sendWebResponse`.
  - No bugs found in the SDK; no source changed.
  - Tests: 360 passing, 0 failing (was 323).

## Round 19 (2026-12-03)

- **Direct tests for the geo address and host helpers** (`test/geo-ip.test.js`, no source change)
  - `src/geo.js` turns client addresses and prose into the lookup keys for the policy annotation. The geo tests reached these helpers only through `annotate` and the server.
  - 13 new tests cover: `ipv4ToInt` bounds and malformed quads; `parseIpv6` compressed, full and embedded-IPv4 forms, zone identifiers, and refusal of a second `::`, wrong group counts and bad hex; `normalizeIp` for bare and bracketed literals, IPv4-mapped IPv6, host:port, empty, oversized and non-string input; `chooseClientIp` preferring a valid explicit address, then the socket, then null; and `domainsIn` lower-casing, deduplicating, stripping the trailing dot, ignoring non-strings and stopping at 32 hosts.
  - No bugs found; no source changed. Note: `ipv4ToInt` accepts leading zeros (`01.2.3.4` is read as `1.2.3.4`); the tests do not pin that either way.
  - Tests: 373 passing, 0 failing (was 360).

## Round 20 (2026-12-03)

- **IPv4 leading zeros refused** (`src/geo.js` `ipv4ToInt`, tests in `test/geo-ip.test.js`)
  - Round 19 noted that `01.2.3.4` was read as `1.2.3.4`. Some resolvers (inet_aton) read a leading zero as octal, so the same string could mean a different address to different components. Octets are now strict: `0` or 1–3 digits with no leading zero. The client-IP geo lookup refuses such input and falls back to the socket address, as it already does for other malformed input.
  - Tests cover `ipv4ToInt`, `normalizeIp` (bare and IPv4-mapped forms) and the existing valid forms.
  - Tests: 374 passing, 0 failing (was 373; 1 new test).

## Round 21 (2026-12-03)

- **Security fix: the page crawler let IPv4-mapped IPv6 addresses through** (`src/search/crawl.js`, tests in `test/search.test.js`)
  - Conjure Search fetches pages from the server, and the guard is meant to refuse loopback, link-local and metadata addresses. The WHATWG URL parser rewrites `[::ffff:127.0.0.1]` as `[::ffff:7f00:1]`, and `blockedAddress` only matched the dotted form. So `http://[::ffff:127.0.0.1]/` and `http://[::ffff:169.254.169.254]/` were accepted by `allowedUrl` and the socket would connect to them. Confirmed with a direct call before the fix (both reported as allowed).
  - `blockedAddress` now compares the canonical IPv6 form (via the URL parser), judges the hex-mapped form by the IPv4 address it carries, and blocks every `::`-prefixed address (unspecified, loopback, IPv4-compatible `::/96`). Public mapped addresses such as `::ffff:8.8.8.8` are still allowed.
  - The new test covers both spellings, the `::ffff:0:0` and `::` forms, and `allowedUrl` refusing the bracketed literals.
  - Tests: 375 passing, 0 failing (was 374; 1 new test).

## Round 22 (2026-12-03)

- **Security fix: the page crawler let 6to4 addresses through** (`src/search/crawl.js`, tests in `test/search.test.js`)
  - 6to4 addresses (`2002::/16`) carry an IPv4 address in their second and third groups. `blockedAddress` did not look at them, so `http://[2002:7f00:1::]/` (embeds 127.0.0.1) was accepted by `allowedUrl`, and the socket guard did not refuse it either.
  - `blockedAddress` now expands the canonical IPv6 form (new `ipv6Groups` helper) and judges a 2002:: address by the IPv4 address it embeds, the same way the mapped `::ffff:` forms already are. Public embedded addresses (for example `2002:5db8:d822::1`, which is 93.184.216.34) are still allowed.
  - Tests cover blocked embeddings (loopback, metadata, 10/8, the `2002:7f00::1` spelling that expands to 127.0.0.0) and public ones.
  - Tests: 375 passing, 0 failing (unchanged count: the assertions were added to the existing crawler-safety test).

## Round 23 (2026-12-03)

- **Security fix: the page text extractor could be stalled by a crafted page** (`src/search/crawl.js` `extractText`, tests in `test/search.test.js`)
  - Conjure Search fetches pages the search returns and reads them with `extractText`, which used regexes such as `<(nav|…)\b[\s\S]*?</\1>` and `<br\b[^>]*>` that scan to the end of the page for every unclosed tag. Measured before the fix: 20k `<br` with no `>` took 5.5 s, 20k `<title` unclosed took 11 s, and 20k `<` with no `>` took 0.9 s. These grow quadratically with page size, and a page is capped at 2 MB, so a hostile page could tie up the server for a long time.
  - The block removal is now a single pass (`findBlocks`, `stripBlocks`, `stripComments`) that remembers the next closing tag per name, and the tag patterns no longer run past a `<`. A tag with no closing tag is left as text, as the regex did.
  - Output is unchanged for normal pages: a diff against the old extractor on seven sample pages (scripts, nav, articles, comments, lists, entities, unclosed `<p>`, nested nav) gave identical titles and text. After the fix the same hostile inputs take 1–8 ms.
  - Tests: 377 passing, 0 failing (was 375). Two new tests: a page of unclosed tags is read within 3 s with its text kept, and an unclosed nav or comment keeps the text after it while a closed comment is removed.
- Not in this repo, so not checked: the brief's Amplitude and CSP requirements. There is no Amplitude code in `src/`, `client/`, `public/` or `android/`, and the only CSP header is `frame-ancestors 'none'` in `src/server.js`. Nothing was added.

## Round 24 (2026-12-03)

- **Security hardening: the page crawler's IPv6 check was a prefix list** (`src/search/crawl.js` `blockedAddress`, tests in `test/search.test.js`)
  - The IPv6 rule refused a fixed list of prefixes, so deprecated site-local `fec0::/10` was let through (it starts with `fec`, which the `fe8`/`fe9`/`fea`/`feb` list missed). IPv4 documentation ranges `198.51.100.0/24` and `203.0.113.0/24` were also accepted.
  - IPv6 is now an allowlist: only `2000::/3` (the globally routed unicast space) is fetched. Mapped and 6to4 forms are still judged by the IPv4 address they carry before that check. IPv4 now also refuses RFC 5737 documentation ranges.
  - Public addresses are unchanged (`8.8.8.8`, `2a02:6b8::2:242`, `2a00:1450:4001::200e`, and `::ffff:8.8.8.8`). The socket guard uses the same function, so it gets the same rule.
  - Tests: 377 passing, 0 failing (count unchanged: assertions were added to the existing crawler-safety test).

## Round 25 (2026-12-03)

- **Crawler: public IPv4 in 192.0.0.0/16 was refused** (`src/search/crawl.js` `blockedAddress`, tests in `test/search.test.js`)
  - The rule for the IETF/TEST-NET ranges was `192.0.x.x`, which blocked the whole /16. That range includes public hosting (for example 192.0.64.0/18), so pages on those addresses could not be fetched.
  - It now blocks only 192.0.0.0/24 and 192.0.2.0/24 (RFC 5737 TEST-NET-1). The rest of the /16 is allowed. The socket guard shares this function, so it gets the same rule.
  - New assertions: 192.0.0.8 and 192.0.2.1 blocked; 192.0.1.1, 192.0.43.10 and 192.0.66.5 allowed.
  - Tests: 377 passing, 0 failing (count unchanged: assertions were added to the existing crawler-safety test).
- Offline sweep again: no open offline milestone item. The remaining open items in M5, M6 and M7 need live services, credentials, or AWS changes, as in earlier rounds.

## Round 26 (2026-12-03)

- **README test count corrected** (`README.md`, no code change)
  - The "Run it" block still said `npm test` runs 155 tests (round 2's figure). It now says 377, the count `npm test` reports on this branch. This is the only stale count in the repo outside `PROGRESS.md`; the other `155` matches in `deploy/aws/deploy.mjs` are byte offsets in a tar header, not test counts.
  - Offline milestone sweep: the open M5, M6 and M7 items still need live services, so none was attempted.
  - Tests: 377 passing, 0 failing (unchanged).

## Round 27 (2026-12-03)

- **Offline sweep for the next item; nothing new was open, so no code changed**
  - Re-read `MILESTONES.md`. Every open item is blocked on something outside this clone: M5 live Russia baseline and markdown re-run (live model), M6 one-click deploy of a deliverable (Vercel connector), M7 live eval, custom domain, backups and alarms (AWS stack change), release-signed APK (signing key).
  - Searched `src/` and `public/` for stub or placeholder wording. Only the generator note in `src/engine.js` (which tells the model not to leave placeholders) and HTML input placeholders matched. No unfinished code.
  - The one open i18n gap (eight languages in `LOCALES` with no generated catalog) is not fixable here. `public/i18n/catalogs.js` says it is generated by `scripts/translate.ts` in `@infinitum/i18n`, which lives in the infinitum-nexus repo. The brief says not to touch other repos, and the step needs translation API access.
  - Checked the search modules for direct coverage: `research.js` (`terms`, `passages`, `rank`, `research`, `asBrief`) and `veil.js` (`veilUrl`, `veilSearch`) are all exercised in `test/search.test.js` and `test/search-service.test.js`. Adding more tests there would repeat existing coverage.
  - Brief items not present in this repo, so not checked: Amplitude setup and the CSP `connect-src` hosts. There is no Amplitude code in `src/`, `client/`, `public/` or `android/`.
  - Tests: 377 passing, 0 failing (unchanged, run before this entry).

## Round 28 (2026-12-03)

- **Fix: a `<tool_call>` block with a bare `\u` was silently dropped** (`src/providers.js` `lenientJson`, test in `test/open-weights.test.js`)
  - This is the same path as the M5 markdown case. The lenient JSON repair only doubled backslashes that did not start a valid escape, and it treated every `\u` as valid. A `\u` without four hex digits (a Windows path such as `C:\users\...`, or a regex `\user`) made the whole call fail to parse, so the call was not run and the model's write was lost without an error.
  - Confirmed before the fix: `textToolCalls` on a `write_file` block containing `C:\users\docs` returned no calls.
  - The lookahead now treats `\u` as an escape only when four hex digits follow. Valid escapes such as `\u00e9` still decode.
  - New test covers a bare `\u` in a path and in contents, and a real `\u00e9` escape. Paths that contain a valid escape letter (for example `\notes`, read as a newline) are still ambiguous and are not changed.
  - Tests: 378 passing, 0 failing (was 377).
- Offline sweep: the open M5, M6 and M7 items still need live services, so none was attempted.

## Round 29 (2026-12-03)

- **Deliverable folder names kept non-Latin letters** (`src/engine.js` `slugify`, test in `test/conjure.test.js`)
  - `slugify` kept only `a-z0-9`, so a plan named in Russian (`Таймер Помодоро`) became an empty name and the folder fell back to `conjured-<time>`. Every Russian-language run was named the same way. Hindi and other scripts with combining marks would also have split words.
  - Letters, digits and combining marks in any script are now kept (`\p{L}\p{M}\p{N}`). Every other character still becomes a dash, so path separators and punctuation never reach the folder name. The 48-character cut now counts code points, so an emoji is never split, and a trailing dash left by the cut is removed.
  - The zip download header already sanitises the name to `[^\w.-]`, so the non-ASCII name cannot reach it. The zip's internal entry names already use the UTF-8 flag.
  - New assertions cover Cyrillic, Devanagari, path-like symbols, the 48-character cut and an all-emoji name falling back to `conjured`.
  - Tests: 378 passing, 0 failing (unchanged count: assertions were added to the existing `slugify` test).
- Offline sweep: spot-checked the exported helpers in `src/` against `test/` (for example `parsePlan`, `GeoDB`, `EndpointPool`, `withThinking`, `formatFailures`); each is referenced by at least one test. The open M5, M6 and M7 items still need live services, so none was attempted.

## Round 31 (2026-12-03)

- **Fix: a `<tool_call>` block with unescaped double quotes inside a string was silently dropped** (`src/providers.js` `lenientJson`, test in `test/open-weights.test.js`)
  - The model often writes HTML into `contents` without escaping the attributes (`"<a href="about.html">"`). That is invalid JSON, so `lenientJson` returned `null` and the whole write was lost, the same way the bare `\u` case was lost in round 28.
  - `lenientJson` now has a last-resort repair: a quote inside a string closes it only when the next non-space character can follow a value (`,` `:` `}` `]` or end of input); any other quote is escaped. It runs only after the strict parse and the existing backslash repair have failed, so calls that already parsed are unchanged.
  - Known limit: a quote followed by `,` or `:` inside the content is still read as a closing quote, and the call stays unparsed (as before).
  - Tests: 379 passing, 0 failing (was 378; 1 new test).
- Offline milestone sweep: the open M5, M6 and M7 items still need live services, so none was attempted. The eight untranslated locales stay open: `public/i18n/catalogs.js` is generated and says not to edit it by hand.

## Round 32 (2026-12-03)

- **Fix: a `<tool_call>` write lost when an unescaped quote before `,` or `:` closed the string early** (`src/providers.js` `lenientJson`, `closeAwareRepair`, `scanInnerQuotes`; tests in `test/open-weights.test.js`)
  - This was the known limit from round 31. `"contents": "localStorage.setItem("todos", x)"` read the quote before `,` as the end of the string, so the call was dropped. JS code written with double quotes hits this often.
  - The earlier repairs are unchanged and still run first. Only when they all fail, `closeAwareRepair` re-scans the text and, each time the parser fails, escapes the closing quote nearest the failure. A quote followed by `,` or `:` is preferred as that culprit, because it is the usual false close. Each retry forces one more quote, so it always ends.
  - Confirmed before the fix: `textToolCalls` on a `setItem("todos", …)` write returned no calls. After it, that case and `f("a", "b")` (with a bare `\users` path in the same call) both run with contents intact.
  - Known limit: when the wrong quote is picked, the parse can still succeed with garbled content rather than fail. The verifier downstream catches broken HTML and JS, but it is not a full parser.
  - Tests: 381 passing, 0 failing (was 379; 2 new tests: the comma/colon cases, and an unrecoverable call still being dropped).

## Round 33 (2026-12-03)

- **Guard tests for the Amplitude privacy settings** (`test/amplitude-config.test.js`, no source change)
  - Correction to rounds 23, 27 and 28: Amplitude is in the repo. The web page loads `public/amplitude.vendor.js` and `public/amplitude-boot.js` from `public/index.html` and `public/dashboard.html`, and the Android app starts it in `android/src/com/conjure/app/ConjureApp.java`. Those earlier notes were wrong to say there was no Amplitude code.
  - The web init object (`Hv` in the vendored bundle) turns on only `pageViews` and `sessions` autocapture, sends no IP (`trackingOptions:{ipAddress:!1}`), has remote config and diagnostics off, and uses the US zone. The Android app autocaptures sessions, app lifecycles and screen views, which is the set `android/src/.../AmplitudeConfig.java` documents for it; it also disables IP, city, DMA, lat/lng and advertising IDs, remote config and diagnostics.
  - 7 new tests read those shipped sources and fail if tracking widens (an extra autocapture option, an IP or remote-config setting turned on, session replay, or a non-US zone).
  - Not changed: the CSP. The only response CSP is `frame-ancestors 'none'` (`src/server.js`), with no `connect-src`, so there is nothing to add the two Amplitude hosts to. Adding a full CSP would risk breaking the inline scripts on these pages, so it was not attempted.
  - Tests: 388 passing, 0 failing (was 381; the count includes this round's 7 new tests).
- Offline sweep: no open offline milestone item. M5, M6 and M7 still need live services, credentials or AWS changes.

## Round 34 (2026-12-03): store launch, account deletion (server and web page)

Source: `STORE-LAUNCH-RULES.md` section 2 (Apple 5.1.1(v), Google Play account-deletion policy). The brief asks for one store item per round; this is the first one that applies to this repo. The earlier offline milestone sweep did not list it because it sits outside `MILESTONES.md`.

- **Server: `POST /api/account/delete`** (`src/server.js`, `AccessStore.deleteUser` in `src/access.js`)
  - Only a user account may call it. Owners and product keys get 403.
  - It needs `{"confirm":"DELETE"}` as a JSON body, the same CSRF and content-type checks as every other POST. Anything else gets 400.
  - It is refused with 409 while one of the account's builds is running, so the build is not deleted under a live run.
  - On success it removes the account's build folder, its record (name and Cumulus ID link), its monthly build count and its plan cache entry. It clears the session, token and who cookies. A deleted account's session is refused because `bySession` requires a listed account.
  - Decision: signing in again with the same Cumulus ID creates a new, empty account. Deleting does not block re-registration. The account id is a keyed hash of the cid, so the old id is never reused for anything but the same person.
- **Public deletion page: `GET /account/delete`** (`public/account-delete.html`, served before the sign-in gate)
  - Explains what is deleted and what is not (the Cumulus ID itself stays with Cumulus). It has a button that calls the endpoint, and a support address that is already in the code (`info@infinitumcorporation.ai`).
- **Tests** (`test/accounts.test.js`, new describe "deleting an account", 8 tests): the store removes only user accounts and their sessions stop working, and the Cumulus ID is not left on disk; the page is public; a missing confirmation or wrong content type is refused; the owner cannot delete through this call; a running build blocks deletion; deletion removes the build, the sign-in and the cookies; other accounts are untouched; signing in again gives an empty account.
  - Tests: 396 passing, 0 failing (was 388).

**Still open for this item (not done this round):**
- The in-app **Delete account** control under Settings, then Account. The web app has no account or settings screen to put it in, and the brief says not to change the existing UI layout, so it needs a decision on where it goes. The endpoint it would call is in place.
- Play data-safety doc (`docs/play-data-safety.md`): it has to match what the code collects, so it should be written after the consent decision in section 5 of the store rules.
- Cumulus ID `provider=google|apple` hint and the direct Google and Apple buttons: those are in infinitum-nexus, outside this repo.
- **Store consent gate (section 5, for William's decision):** this repo has no HRVST collection code; `hrvst` appears only as a product slug in `src/access.js` (`KNOWN_PRODUCTS`) and its keys call the `/v1` API. Nothing here needs an HRVST consent gate. What does need a store disclosure: Amplitude page views and sessions (web and Android), and the Cumulus ID account. AdMob/UMP and ATT apply only if `android/src/com/conjure/app/AdsConfig.java` serves ads with a real unit ID; check that before the review. Nothing was changed for this.

## Round 35 (2026-12-03): store launch, Play data-safety doc

Source: `STORE-LAUNCH-RULES.md` section 3 ("keep a `docs/play-data-safety.md` that matches the code exactly"). This was the next store item that needs no decision, because it only records what the code does today.

- **`docs/play-data-safety.md`** (new): the Play Console data-safety answers, built from the Android sources (`MainActivity.java`, `ConjureApp.java`, `AdsConfig.java`, `AndroidManifest.xml`) and the server (`src/access.js`, `src/cid.js`, `src/search/index.js`, the deletion route in `src/server.js`).
  - Covers: the two permissions; targetSdk 35; the Amplitude analytics set (sessions, app lifecycles, screen views; the rest off); the account data stored server side (name, which may be the email address; the Cumulus ID reference; build count and plan); user content sent to the model and search providers; ads off; deletion (the web page and the endpoint, and what they do not delete).
- **`test/play-data-safety.test.js`** (new, 10 tests): fails if the doc's permission list stops matching the manifest, if a location, contacts, camera, microphone, storage or ad-ID permission appears, if targetSdk drops below 35, if the Amplitude autocapture set changes, if `setUserId` is added, if `ADS_ENABLED` becomes true without updating the doc, or if the deletion route or the search gating the doc describes changes.
- **No source or UI change.** The deletion page does not mention analytics; the doc says so and lists the copy change as an open item rather than editing user-facing text.
- **Found while writing the doc (not fixed, both need a decision):**
  - `android/AndroidManifest.xml` sets `usesCleartextTraffic="true"` and `config.xml` points at `http://localhost:4317/`. A release build must use an https host and drop cleartext.
  - The Android app has no in-app Delete account control. The web page is the only deletion route for now.
- Tests: 406 passing, 0 failing (was 396; 10 new).

**Still open (unchanged):** the in-app Delete account control; the store consent gate for section 5 (William's decision); the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo); the Amplitude SDK identifier check before submission (see the doc's open items).

## Round 36 (2026-12-03): store launch, sign-in screen names Google and Apple

Source: `STORE-LAUNCH-RULES.md` section 1. This is the sign-in item that needs no decision and no new credential. The direct Google and Apple buttons stay out until the Cumulus ID `provider` hint exists (outside this repo).

- **Issuer provider check** (`src/cid.js` `socialProviders`, `parseProviders`, `SOCIAL_PROVIDERS`)
  - Asks `<issuer>/api/auth/providers` (3 s timeout) and keeps only `google` and `apple`. Any refusal, timeout or unrecognised answer gives `[]`, so nothing is named that the issuer did not list.
  - Cached for 10 minutes; a failed check is retried after 1 minute.
  - **Assumption to confirm against the live issuer:** the rules do not give the response shape. The parser accepts a list of ids, a list of objects with `provider`/`id`/`name`, or an id-keyed map. If the live answer uses another shape it gives `[]` and the line stays hidden (fail-safe, not wrong).
- **Sign-in screen** (`src/server.js` `LOGIN_PAGE`, `/login`): when the issuer offers a provider, one line reads "Use your Cumulus ID, Google account." (or "Google or Apple account."). The existing buttons and layout are unchanged; the line is added only when the list is non-empty. The error pages do not make the extra request.
- **Tests:** `test/cid.test.js` (parsing shapes, cache window, failure and retry), `test/server.test.js` (the fake issuer offers Google only, so the page names Google and not Apple).
- Tests: 408 passing, 0 failing (was 406).

**Still open for the sign-in item:** the Cumulus ID `provider=google|apple` hint and the direct buttons (infinitum-nexus `packages/cid`); Apple is off on the live issuer until its credentials exist; redeploying the ID server needs William's OK.

## Round 37 (2026-12-03): store launch, privacy policy page

Source: `STORE-LAUNCH-RULES.md` section 3 ("every app links its privacy policy ... on its store listing"). Nothing in the repo provided a policy URL, so this round adds one. It needs no credential and no decision, but the text is a draft for Infinitum to review.

- **`public/privacy.html`** (new): the Conjure privacy policy, written to match `docs/play-data-safety.md` and the code. It covers the Cumulus ID account data, the prompts and built files, the Amplitude analytics set (web sessions and page views; Android sessions, app lifecycle and screen views), the model and search providers, what is not done (no sale, no ads, no user ID sent), deletion, and the contact address already in the code. It is marked "Draft for Infinitum Corporation review" on the page.
- **`GET /privacy`** (`src/server.js`): served next to `/account/delete`, before the sign-in gate, so store reviewers can open it signed out.
- **Link** from the footer of the deletion page (`public/account-delete.html`). No app screen or layout changed.
- **Tests:** `test/privacy-policy.test.js` (11 tests). They fail if the route is removed, if the policy stops linking the deletion page, if it claims a user ID is sent (the web and Android code do not set one), if the analytics set it describes differs from the code, if ads or sale claims drift from `AdsConfig.java`, or if the provider names drift from `src/config.js` and `src/search/index.js`.
- Tests: 419 passing, 0 failing (was 408; 11 new).

**Still open for this item:**
- **Privacy policy in the Android app**: the rules want it in Settings or About. The Android app has no settings or about screen, and the brief says not to change the layout, so it is not added. The store listing can link `https://<product host>/privacy` once the release host exists.
- **Retention**: the policy does not state retention periods, because none are set in the code. William needs to decide them before the policy is published.
- **Deletion page wording** (data-safety open item 5) still does not mention that Amplitude events already sent are not deleted. The policy says it, so the two pages now differ until the deletion page copy is updated.
- The in-app Delete account control, the release server host, and the store consent gate (section 5) are unchanged from round 35.

## Round 38 (2026-12-03): store launch, deletion page names Amplitude

Source: open item 5 in `docs/play-data-safety.md` and the round 37 note. The deletion page did not say that Amplitude events already sent are kept, while the privacy policy did, so the two pages differed.

- **`public/account-delete.html`**: one sentence added to the opening paragraph. It says analytics events already sent to Amplitude are held by Amplitude under its own settings and are not deleted by this step. Wording only; the layout, buttons and branding are unchanged.
- **`docs/play-data-safety.md`**: open item 5 marked done; the deletion section no longer lists it as open.
- **Test** (`test/privacy-policy.test.js`): the deletion page must name Amplitude and "not deleted by this step", and the policy must keep its matching sentence, so the two pages cannot drift apart again.
- Tests: 420 passing, 0 failing (was 419; 1 new).

**Still open:** the in-app Delete account control (needs a placement decision that does not change the layout); the Android privacy link in Settings or About; retention periods (William's decision); the release host and cleartext traffic; the store consent gate (section 5); the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo).

## Round 39 (2026-12-03): store launch, in-app Delete account link (web)

Source: `STORE-LAUNCH-RULES.md` section 2 (Apple 5.1.1(v): deletion that can be started inside the app). The earlier open item was the in-app control; this round adds the web app's entry point, and nothing else.

- **`public/index.html`, `public/dashboard.html`**: a "Delete account" link to `/account/delete`, next to the existing Sign out control. It is hidden until the page knows a signed-in user, and stays hidden in local mode (the same rule the Sign out form uses). No existing element, style or layout was changed; the link uses the page's default link style.
- **Why a link and not a button:** the link opens the public deletion page, which already has the confirm step and calls `POST /api/account/delete`. One deletion path keeps the server rules (403 for owners, 409 while a build runs) in one place.
- **Not done:** the Android app has no account screen, so the Android side still has no in-app Delete account control. The web app is a WebView there, so the link above appears only if the signed-in page is shown in it. Whether that satisfies Apple 5.1.1(v) for the iOS build is a call for William. Placement under "Settings, then Account" would still need a decision because the app has no such screen.
- **Test** (`test/delete-account-link.test.js`, new, 3 tests): both pages carry the link hidden by default; each page hides it in local mode; the deletion route is still served without sign-in.
- Tests: 423 passing, 0 failing (was 420; 3 new).

**Still open:** the Android in-app Delete account control and its placement; the Android privacy link in Settings or About; retention periods (William's decision); the release host and cleartext traffic; the store consent gate (section 5); the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo).

## Round 40 (2026-12-03): store launch, privacy policy link on the Conjure page

Source: `STORE-LAUNCH-RULES.md` section 3 ("every app links its privacy policy inside the app (Settings or About)"). The Conjure page has no Settings or About screen, so its footer is the in-app place, as the deletion page's footer already is.

- **`public/index.html`**: the footer now reads "Conjure™ · Infinitum Corporation · Privacy policy", linking `/privacy`. It is visible signed out as well, so a reviewer can reach it before signing in. The footer's existing text and button and the layout are unchanged.
- **Test** (`test/privacy-link.test.js`, new, 2 tests): the footer carries the link and it is not hidden; the server serves `/privacy` before sign-in.
- **Not done:** the staff dashboard has no privacy link (it is staff-only). The Android app's Settings or About screen still does not exist, so the Android privacy link is still open.
- Tests: 425 passing, 0 failing (was 423; 2 new).

**Still open:** the Android privacy link in Settings or About; retention periods (William's decision); the release host and cleartext traffic; the store consent gate (section 5); the in-app Delete account control on Android; the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo).

## Round 41 (2026-12-03): store launch, Android backup limited to non-secret data

Source: `STORE-LAUNCH-RULES.md` section 4 ("Back up only non-secret data"). The manifest set no backup attribute, so Android's default backed up the app's data, including the WebView cookie store that holds the sign-in session and sealed Cumulus ID token.

- **`android/AndroidManifest.xml`**: `android:allowBackup="false"` on `<application>`. No backup of any kind is taken, so no secret can be copied into a backup. Nothing else in the manifest changed.
- **`docs/play-data-safety.md`**: one sentence in the account data section saying the app does not back up its data, so the session cookies stay out of Android backups and device transfers.
- **Test** (`test/play-data-safety.test.js`, 1 new): fails if `allowBackup` is removed or set to `true` in the manifest, or if the doc stops describing it.
- Tests: 426 passing, 0 failing (was 425; 1 new).

**Noticed, not changed:**
- `AndroidManifest.xml` has a live-looking AdMob application ID (`ca-app-pub-7308175971826620~…`). Ads are off (`ADS_ENABLED = false`). Before ads are switched on, check that this is the owner's production ID and that the store rules' test-ID rule (section 3) is met for any build that serves ads.
- Cleartext traffic (`usesCleartextTraffic="true"`) and the `http://localhost` release server are still open, as in round 35. They need the release host decision.

**Still open:** the Android in-app Delete account control and its placement; the Android privacy link in Settings or About; retention periods (William's decision); the release host and cleartext traffic; the store consent gate (section 5); the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo).

## Round 42 (2026-12-03): store launch, the documented network permission was not used by the app

Source: `STORE-LAUNCH-RULES.md` section 4 ("Declare only the permissions actually used"), checked against `docs/play-data-safety.md`, which must match the code exactly.

- **Finding:** the doc said `ACCESS_NETWORK_STATE` is for "detecting that the network is down". No app code reads network state (no `ConnectivityManager`, `NetworkInfo` or `NetworkCapabilities` anywhere in `android/`). The offline page is shown from the WebView's `onReceivedError`.
- **Changed** (`docs/play-data-safety.md`): the permission line now says it is declared but not read by app code, and that removing it is open.
- **Not changed:** the manifest. The Android build here is a Gradle-less script (`android/build.sh`) that does not merge dependency manifests, but the Amplitude SDK may check connectivity and need this permission. That cannot be verified offline, so removal is left as a decision for William or a build with the SDK in hand.
- **Test** (`test/play-data-safety.test.js`, 1 new): fails if network-state APIs appear in the Android sources, if `MainActivity` stops using `onReceivedError`, or if the doc's reason drifts back to network detection.
- Tests: 427 passing, 0 failing (was 426; 1 new).

**Still open:**
- **Android App Bundle:** `STORE-LAUNCH-RULES.md` section 4 asks for `bundleRelease` (AAB). `android/build.sh` builds an APK with aapt2, javac, d8 and apksigner, and there is no Gradle project. Producing an AAB needs the Android SDK and bundletool on the build machine, and neither can be verified here. Not attempted.
- **Ad unit IDs:** `android/src/com/conjure/app/AdsConfig.java` keeps the production `RELEASE_BANNER` and the production `APP_ID` in `AndroidManifest.xml`. Ads are off, so nothing is served, but section 3 says to keep Google test IDs until production IDs are supplied. Confirm with William that the production IDs are the ones he supplied before `ADS_ENABLED` is switched on.
- `ACCESS_NETWORK_STATE` removal: see above.
- The rest is unchanged from round 35 to round 41: the in-app Delete account control on Android and its placement; the Android privacy link in Settings or About; retention periods (William's decision); the release host and cleartext traffic (`usesCleartextTraffic="true"`); the store consent gate (section 5); the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo).

## Round 43 (2026-12-03): sweep for the next store item, nothing new to build

- **No code changed.** Re-read `MILESTONES.md`, `STORE-LAUNCH-RULES.md` and this log, then checked each store item that is still open against what can be done in this repo without a decision or outside access:
  - **Android in-app Delete account, Android privacy link in Settings or About:** the Android app has no settings or about screen. Adding one changes the layout, which the brief forbids. The web pages already carry both links, and the WebView shows them when the signed-in page is open.
  - **Retention periods:** the policy must not state them until William decides. The code sets none.
  - **Release host and cleartext traffic** (`usesCleartextTraffic="true"`, `http://localhost:4317/`): the release host is a decision. The repo has no approved https host to put in its place.
  - **Store consent gate (section 5, HRVST):** William's decision. Nothing was removed or weakened.
  - **Ad unit IDs:** `AdsConfig.java` and `AndroidManifest.xml` keep the production IDs. The rules say to keep test IDs until production IDs are supplied. Ads are off, so nothing is served; the change would replace IDs the owner put in the repo, so it is left for William to confirm.
  - **Android App Bundle (`bundleRelease`):** needs the Android SDK and bundletool on the build machine. Not verifiable here.
  - **iOS items** (`PrivacyInfo.xcprivacy`, purpose strings, ATT, `ITSAppUsesNonExemptEncryption`): there is no iOS or macOS project in this repo (`ios`, `*.xcodeproj` and `Info.plist` globs return nothing), so they belong to the app that will be generated from Conjure's store rules, outside this clone.
  - **Cumulus ID `provider` hint and direct Google and Apple buttons:** in infinitum-nexus, outside this repo.
- The brief's Amplitude and CSP requirements were checked in round 33; no CSP `connect-src` is set, and adding a full CSP is still not done (see round 33).
- Tests: 427 passing, 0 failing (run before this entry; unchanged).

**Still open (unchanged from round 42):** the Android in-app Delete account control and its placement; the Android privacy link in Settings or About; retention periods; the release host and cleartext traffic; the store consent gate (section 5); the ad unit ID confirmation; `ACCESS_NETWORK_STATE` removal; the Android App Bundle; the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo).

## Round 44 (2026-12-03): README test count was stale

- **README** (`README.md`): the "Run it" block said `npm test` runs 377 tests. Round 26 set it to 377, and rounds 34 to 43 added 50 more. `npm test` now reports 427, so the line says 427. No code changed.
- Checked the store items again against this log and `STORE-LAUNCH-RULES.md`. Nothing new can be built without a decision or outside access: the Android Delete account control and Android privacy link (both need a Settings or About screen, which the brief rules out), retention periods, the release host and cleartext traffic, the HRVST consent gate, the ad unit IDs, `ACCESS_NETWORK_STATE`, the Android App Bundle, and the Cumulus ID `provider` hint (infinitum-nexus, outside this repo).
- Tests: 427 passing, 0 failing (run before and after the edit).

## Round 45 (2026-12-03): brief CSP, report-only on the HTML pages

Source: `BRIEF-conjure-12h.md`: "CSP may only add https://api2.amplitude.com and https://api.amplitude.com to connect-src". Rounds 23, 27, 28 and 33 left it undone because an enforcing CSP would break the pages' inline scripts and styles.

- **`src/server.js`**: `serveFile` adds `Content-Security-Policy-Report-Only` to every HTML response (`/`, `/studio`, `/dashboard`, `/privacy`, `/account/delete`). The policy is `HTML_CSP_REPORT_ONLY`. Its `connect-src` is `'self'` plus exactly the two Amplitude hosts. `script-src` and `style-src` keep `'unsafe-inline'` because the pages use inline blocks and style attributes.
- **Not enforced.** The header is report-only, so no page is blocked and the UI is unchanged. The existing enforcing header is still only `frame-ancestors 'none'`.
- **Test** (`test/server.test.js`, 1 new): `/privacy` has the report-only header with that exact `connect-src`, and the enforcing header is still only `frame-ancestors 'none'`.
- Tests: 428 passing, 0 failing (was 427; 1 new). README test count updated to 428.

**Noticed, not changed:**
- `public/index.html` and `public/dashboard.html` load `https://id.cumuluscloud.app/id/bar.js`. The brief allows no other connect-src host. If `bar.js` makes its own API calls to `id.cumuluscloud.app`, those will show as violations when the report-only policy is watched. Do not add that host to `connect-src` without William's OK; check it in a browser first.
- Enforcing the policy needs a decision: moving the inline scripts and styles out of the pages (a layout-neutral change) or keeping `'unsafe-inline'`. Enforcement is not done in this round.

**Still open (unchanged from round 44):** the Android in-app Delete account control and its placement; the Android privacy link in Settings or About; retention periods; the release host and cleartext traffic; the store consent gate (section 5); the ad unit ID confirmation; `ACCESS_NETWORK_STATE` removal; the Android App Bundle; the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo).

## Round 46 (2026-12-03): sweep for the next store item, nothing new to build

- **No new code.** The round 45 changes were still uncommitted in the working tree (`src/server.js`, `test/server.test.js`, `README.md`, `PROGRESS.md`). They were re-run and pass (`npm test`: 428 passing, 0 failing), so they are committed as round 45's work.
- Checked the open store items against the code again:
  - **Sign-in screen naming Google and Apple** (`STORE-LAUNCH-RULES.md` section 1): already built. `LOGIN_PAGE` in `src/server.js` names only the providers the issuer returns from `/api/auth/providers` (`socialProviders` and `parseProviders` in `src/cid.js`). Covered by `test/cid.test.js` and `test/server.test.js`.
  - **Amplitude scope:** only page views and sessions on the web, and the Android set documented in `AmplitudeConfig.java`. Covered by `test/amplitude-config.test.js` and `test/play-data-safety.test.js`.
  - **Deletion link, privacy links, `/privacy` before sign-in:** done in rounds 35 to 40 and tested.
  - **TODO and FIXME sweep:** none in `src/`, `client/`, `public/` or `eval/`. The two `android/` build-tool notes are unchanged.
- **Still open, all needing a decision or outside access:** the Android in-app Delete account control and its placement; the Android privacy link in Settings or About; retention periods; the release host and cleartext traffic; the store consent gate (section 5); the ad unit ID confirmation; `ACCESS_NETWORK_STATE` removal; the Android App Bundle; the Cumulus ID `provider` hint and direct Google and Apple buttons (infinitum-nexus, outside this repo); and the `id.cumuluscloud.app/id/bar.js` connect-src question from round 45, which needs a browser check and William's OK.
- Tests: 428 passing, 0 failing (run before this entry).

## Round 47 (2026-12-03): sweep for the next item, one open check could not run

- **No code changed.** Baseline before any edit: `npm test` 428 passing, 0 failing, on a clean tree.
- **Checked the one open item that might be settled offline: whether `ACCESS_NETWORK_STATE` is needed.** `scripts/fetch-deps.sh` pins the Amplitude Android SDK (`analytics-android` 1.37.1). Its manifest decides whether the permission is required. The archive is not in `android/.deps/`, and downloading it was refused in this session (it needs approval). So the question is still open. To settle it, run `android/scripts/fetch-deps.sh` on a machine with network access, then read `AndroidManifest.xml` inside `analytics-android-1.37.1.aar` for `ACCESS_NETWORK_STATE`. If the SDK declares it, keep the permission and say so in the data-safety doc; if not, removal can be considered.
- **Checked `id.cumuluscloud.app/id/bar.js` (round 45):** the file is remote and is not in this repo, so its outbound calls cannot be checked offline. `public/account-bar.js` is the local script and only calls `/api/me`, so it does not add a connect-src host.
- Other open items are unchanged from round 46 and still need a decision or outside access.
- Tests: 428 passing, 0 failing (before and after this entry).

## Round 48 (2026-12-03): sweep for the next item, nothing new to build

- **No code changed.** Baseline on a clean tree: `npm test` 428 passing, 0 failing.
- Re-read the brief, `MILESTONES.md`, `STORE-LAUNCH-RULES.md` and this log. Checked the one code path added recently, account deletion (`POST /api/account/delete` in `src/server.js`, `AccessStore.deleteUser` in `src/access.js`): it removes the user record, the monthly build count (`data.builds[id]`), the build folder and the cookies, and leaves owners and product keys alone. The build-count key is the same account id used by `usageRow`, so nothing is orphaned. No defect found.
- Every open item is still blocked on a decision or outside access, as in rounds 43 to 47: the Android in-app Delete account control and Settings/About privacy link (no Settings or About screen, and the brief forbids a layout change); retention periods; the release host and `usesCleartextTraffic` (the WebView loads `http://localhost:4317/`, so removing cleartext before a release host exists would break the app); the HRVST consent gate; the ad unit IDs; `ACCESS_NETWORK_STATE` (needs the Amplitude AAR, which needs network access); the Android App Bundle; the Cumulus ID `provider` hint (infinitum-nexus); the eight untranslated locales (generated by a script outside this repo); and the live M5 and M7 items.
- Tests: 428 passing, 0 failing (unchanged).

## Round 49 (2026-12-03): security fix, preview server could serve a run record through an encoded slash

- **Bug fixed** (`src/server.js`, preview server): the run-record block (`conjure.json`, `transcript.jsonl`) judged the raw URL path. `%2F` is one URL segment, so `/<space>/<deliverable>/x%2F..%2Fconjure.json` passed the depth check, resolved inside the output folder to the deliverable's `conjure.json`, and was served. The check now uses the resolved path relative to the output folder.
- **Test** (`test/server.test.js`, in "a build runs, its files preview, and run records stay private"): two new assertions for the encoded `conjure.json` and `transcript.jsonl` forms. The `conjure.json` one failed before the fix (200) and passes after.
- Tests: 428 passing, 0 failing (count unchanged: assertions were added to the existing test).
- Earlier sweeps (rounds 43 to 48) found no open item that could be built offline; this round is a code defect found by reading the preview route, not a milestone item.

## Round 50 (2026-12-03): hardening, the download and refine path check used the two-dot prefix test

- **Fix** (`src/server.js` `confined`, test in `test/accounts.test.js`): the helper that keeps `/api/download` and the refine route inside a space refused any name starting with `..`, so a name such as `..notes` was judged an escape. It now refuses only `..` itself or a `../` prefix, the same rule round 9 applied to the verifier. Slugified deliverable names never start with a dot, so no real build was affected; this removes a false refusal and makes the rule match the verifier's.
- **Test:** `..notes` for the owner returns 404 "not a deliverable" (it was 400 before the fix, which the assertion pins); `..` still returns 400.
- **Not observed failing before the fix:** the new assertion was written against the expected behaviour and not run on the old code.
- Tests: 428 passing, 0 failing (count unchanged: assertions were added to the existing account test).
- Sweep: the other path checks in `src/server.js` (static files served from a fixed set, the preview route from round 49, the run-record block) were read and are not affected.

## Round 51 (2026-12-03): client SDK, tests for the methods the mention path does not reach

Source: the brief's "add or extend tests for what you change" and the open sweep in rounds 43 to 48, which found no store item buildable offline. Reading `client/conjure.mjs` against the `/v1` routes in `src/server.js` showed every SDK method matches its route (method, path, body), but `list`, `interview`, `cancel`, `predict`, the abort path of `wait`, and `handleMention` with `wait: true` had no test.

- **No code changed.** The SDK and the server already agree; this round only pins that contract.
- **Tests** (`test/client-sdk.test.js`, new `describe` block, 6 new): `list` GETs `/v1/predictions`; `interview` POSTs `{agentId, question}` to the encoded interview route and returns the answer; `cancel` POSTs `{}` to the cancel route; `predict` starts, polls, and returns the finished prediction; aborting during `wait` rejects with the abort reason and makes no further poll; `handleMention` with `wait` on returns the finished forecast as reply text.
- **README** (`README.md`): the test count line now says 434.
- **Noticed, not changed:** `client/conjure.mjs` `sleep()` only rejects on an abort that happens during the sleep. A signal aborted before the call is still caught, because the first `fetch` with that signal rejects, so this is not a live bug.
- Tests: 434 passing, 0 failing (was 428; 6 new).

**Still open:** unchanged from round 48. Every item needs a decision from William or access outside this repo: the Android in-app Delete account control and Settings/About privacy link; retention periods; the release host and cleartext traffic; the HRVST consent gate; the ad unit IDs; `ACCESS_NETWORK_STATE`; the Android App Bundle; the Cumulus ID `provider` hint and direct Google and Apple buttons; the enforcing CSP; the `id.cumuluscloud.app/id/bar.js` connect-src check.

## Round 52 (2026-12-03): fix: request bodies split inside a multi-byte character were corrupted

- **Bug fixed** (`src/body.js` new, `src/server.js` imports it): `readJson` built the body with `body += chunk`, decoding each network chunk separately. A UTF-8 character split across two chunks (a Cyrillic letter, a Hindi mark, an emoji) became replacement characters, so the intent sent to the model could differ from what the user typed. Conjure's Russian-language builds and the Russia models make this a real path. Reproduced before the fix: the first letter of `Таймер Помодоро` came out as `��аймер`.
- **Fix:** the raw bytes are joined first and decoded once. The 16 KiB limit now counts bytes, not characters, so it is the size the client sent (a Cyrillic body is about twice its character count). The function moved unchanged in shape into its own module so it can be tested without starting the server; the callers are untouched.
- **Tests** (`test/body.test.js`, new, 7 tests): a split inside a two-byte letter; every possible split of a body containing 4-byte emoji; string chunks; the byte limit refusing a 6 KB Cyrillic body under a 4 KB limit; the limit holding across any chunking; invalid JSON and empty bodies still throwing, so routes still answer 400.
- Tests: 441 passing, 0 failing (was 434; 7 new). README test count updated to 441.
- **Not checked:** the change is in shared request parsing for every POST route, so the existing server and SDK tests were run; no live server was run. Behaviour changes only for bodies whose byte size is over the limit while their character count was under it. For the 16 KiB routes this matters only for an intent close to the 4000-character cap written in 4-byte characters (emoji): such a request now gets 400 "invalid JSON" on the routes that map a `readJson` error to that message. The prediction interview route rethrows any error that is not a `SyntaxError`, so there an oversized body fails as it already did before this round (not a 400). Russian and other 2–3 byte text up to the cap still fits. If that edge matters, raise the byte limit on `/api/conjure` and `/api/refine` in `src/server.js`; left as is, because the 16 KiB cap was already the intended ceiling.

## Round 53 (2026-12-03): an oversized body is 413, not "invalid JSON"

- **Fix** (`src/body.js`, `src/server.js`): round 52 noted that a body over its byte limit was answered as 400 "invalid JSON". `readJson` now throws `BodyTooLarge` (status 413). A `bodyError` helper answers it with 413 "request body too large" and any other failure with 400 "invalid JSON", as before. It is used by the search, predict-create, account-delete and settings routes. The predict interview route now answers an oversized body 413 instead of rethrowing it as a 500.
- **Not changed:** the route near `src/server.js` that answers `writeHead(400).end("invalid JSON")` keeps its plain-text reply, and the admin route (`readJson(req)` with the default limit) still answers 400 for an oversized body. Both are small follow-ups if the 413 should reach them too.
- **Tests:** `test/body.test.js` checks the error class and its status; `test/accounts.test.js` checks that an oversized account-delete body gets 413 and removes nothing.
- Tests: 441 passing, 0 failing (count unchanged: assertions were added to existing tests).

## Round 54 (2026-12-03): the last three JSON POST routes answer an oversized body 413

- **Follow-up from round 53** (`src/server.js`): three routes still treated an oversized body as a plain 400 "invalid JSON". The staff admin POST route now uses `bodyError`, so an oversized body gets 413 and bad JSON still gets the same 400. `/api/conjure` and `/api/refine` keep their plain-text 400 reply for bad JSON and answer 413 "request body too large" for an oversized body.
- **Test** (`test/accounts.test.js`, new test "every JSON POST route answers an oversized body 413, not 400"): `/api/conjure`, `/api/refine` and `/api/admin/overview` return 413 for a 20 KiB body; a small body with an empty intent still reaches validation and gets 400. No build starts and no record changes in the refused cases.
- **Not changed:** the admin route's other 400 paths and the interview route's existing handling (already 413 since round 53).
- Tests: 442 passing, 0 failing (was 441; 1 new). README test count updated to 442.

## Round 55 (2026-12-03): fix: a JSON `null` body crashed the request handler

- **Bug fixed** (`src/body.js` `readJson`, tests in `test/accounts.test.js` and `test/body.test.js`): a body of `null` parsed to `null`, and the routes then read fields off it (`body.user` in the forecast create route, `payload.intent` and `payload.dir` in `/api/conjure` and `/api/refine`, `body.agentId` in the interview route). That `TypeError` was thrown inside the async request handler, which has no catch, so the request never got an answer and the server process went down. Reproduced before the fix: `POST /api/conjure` with body `null` made every later request fail with ECONNREFUSED.
- **Fix:** `readJson` now throws a `SyntaxError` for a `null` body. Every caller already wraps `readJson` in a try/catch that answers 400, so each route now answers 400 "invalid JSON" and nothing is read off `null`. Arrays and other values are unchanged (they do not throw on a field read).
- **Tests:** a new account test posts `null` to `/api/conjure`, `/api/refine`, `/api/account/delete` and `/api/settings` (400 each) and then checks `/api/status`; `test/body.test.js` pins the `null` refusal and that `[]` and `0` still parse.
- Tests: 444 passing, 0 failing (was 442; 2 new). README test count updated to 444.
- **Not checked:** the other async handlers were not audited for field reads outside a `readJson` caller; no live server was run.

## Round 56 (2026-12-03): store launch section 0, Amazon Cognito removal checked and locked by a test

Source: the brief's "TOP PRIORITY" (remove Amazon Cognito sign-in) and `STORE-LAUNCH-RULES.md` section 0.

- **Audit:** searched every text file in the repo (except `node_modules`) for `cognito`, any case. Shipped code, settings, `.env.example`, `package.json` and its lock, the Android project, docs and deploy files contain no Cognito sign-in path, button, provider entry, `COGNITO_*` setting, Amplify or Cognito SDK dependency. The only mention is `test/cid.test.js`, where `parseProviders` is checked to drop a `cognito` entry. So the removal was already done in the committed code; this log had not recorded it.
- **Test** (`test/cognito-removed.test.js`, new, 2 tests): the first fails if `cognito` appears in any shipped file (`src`, `client`, `public`, `android`, `deploy`, `docs`, `scripts`, `eval`, and the top-level docs, env example and manifests; tests are not scanned). The second checks that `parseProviders` offers no Cognito entry in any shape. Both pass when run on their own.
- **Not run in full this round.** The working tree has uncommitted edits that were not made in this round: `src/guard.js` and `test/guard.test.js` drop `GuessGuard` and `clientIp` (the sign-in guessing lockout), and `src/server.js` is changed to wrap its handlers with `guardRequests` but still imports `GuessGuard` and `clientIp`. Result: `node -e "import('./src/server.js')"` fails with "does not provide an export named 'GuessGuard'", and `test/server.test.js` hangs until Node gives up, so `npm test` cannot finish on this tree. `test/guard.test.js` passes on its own (5 tests). Those edits were left as they are and are not in this commit. Whoever owns them needs to keep the lockout exports or update the `server.js` import before a full `npm test` can be trusted.
- **README test count not changed.** It still says 444 (round 55). The full count is unknown until the working tree imports again, so the new tests are not counted there yet.

## Round 57 (2026-12-03): the working tree does not start; the sign-in lockout is missing from it

- **No code changed.** The tree has uncommitted edits to `src/guard.js`, `src/server.js` and `test/guard.test.js` that were not made in this round. They are left as they are and are not in this commit.
- **Found:** `src/guard.js` in the working tree no longer exports `GuessGuard` or `clientIp`. It now exports only `guardRequests`, the crash wrapper for the request handlers. `src/server.js` in the same tree still imports `GuessGuard` and `clientIp` (line 27), creates `new GuessGuard()` (line 67) and calls `clientIp(req)` (line 615). Result: `node -e "import('./src/server.js')"` fails with "does not provide an export named 'GuessGuard'", and `npm test` stops at the server start in `test/server.test.js` and then hangs (about 200 s before the runner gives up).
- **Why it matters:** `GuessGuard` is the sign-in guessing lockout (committed in `bc7fa48`). It throttles wrong staff tokens, product keys and session cookies. The working-tree edit removes it from `guard.js` but leaves `server.js` using it. The `guardRequests` wrapper itself is sound and would fix the crash class that round 55 found. It is not committed.
- **Suggested repair, for whoever owns the edit:** keep `GuessGuard` and `clientIp` exported from `src/guard.js` next to `guardRequests` (an additive change, the committed code plus the wrapper), restore the lockout tests in `test/guard.test.js`, and run `npm test`. This is a decision for the owner, so it was not made here.
- **Not verified:** the committed tree was not re-run in isolation this round (a temporary export was refused in this session), so the test count below is the one from round 56, not a fresh run.
- Tests: not run to a pass or fail result. `npm test` on the working tree fails as described above.

## Round 58 (2026-12-03): fix: the working tree starts again; the sign-in lockout is back in `guard.js`

- **Repair of round 57's finding** (`src/guard.js`, `test/guard.test.js`). The uncommitted edit had removed `GuessGuard` and `clientIp` from `src/guard.js` while `src/server.js` still imported and used them, so the server failed to import and `npm test` hung. The edit was not reverted. Instead the committed lockout code (`clientIp`, `GuessGuard`, unchanged) sits above the `guardRequests` wrapper, which stays as it was in the working tree. The committed lockout tests are back in `test/guard.test.js` above the wrapper tests.
- **`src/server.js`** is unchanged from the working tree. Its uncommitted edit wraps the main and preview servers with `guardRequests`, and the server imports the lockout again from the restored module.
- **Result:** `npm test` runs to the end with no hang. 451 passing, 0 failing. `test/guard.test.js` has 10 tests (5 lockout, 5 wrapper).
- README test count updated to 451 (it said 444, which was stale).
- **Not done:** no new behaviour, and no test was added for the server wiring beyond the existing server tests, which cover the lockout through HTTP.

## Round 59 (2026-12-03): store launch audit; baseline green, no product change

- **Baseline:** `npm test` on the committed tree (branch `feat/conjure-build-2026-12-03`, clean before this round): 451 passing, 0 failing, no hang.
- **Store-rules audit (`STORE-LAUNCH-RULES.md`), checked against the code:**
  - Section 0 (Cognito): still no Cognito sign-in path; `test/cognito-removed.test.js` guards it.
  - Section 1 (sign-in): the `/login` page already names Google and Apple from `socialProviders()` (`src/cid.js`, which reads `GET <issuer>/api/auth/providers`), so nothing is hard-coded. The direct Google and Apple buttons still wait on the Cumulus ID `provider` hint (infinitum-nexus, outside this repo).
  - Section 2 (deletion): the in-app "Delete account" links (`public/index.html`, `public/dashboard.html`) and the web page `/account/delete` (`public/account-delete.html`, `POST /api/account/delete`) exist.
  - Section 3 (privacy): `docs/play-data-safety.md` exists and is tested. There is no iOS target in this repo, so no `PrivacyInfo.xcprivacy` applies here.
  - Section 4 (platform): `android/AndroidManifest.xml` has `targetSdkVersion="35"`. The Android build is `android/build.sh` (aapt2, javac, d8, apksigner), which writes an APK, not an App Bundle. The brief's "bundleRelease" step needs Gradle or bundletool, and neither is in this repo, so it stays open.
  - Section 5 (HRVST consent gate): still a William decision. No code changed.
- **Not done, and why:** the open items in the rounds above all need a decision from William or access outside this repo (listed in round 48 and round 58). This round found no unblocked item that could be built and tested offline in one small increment. Ads stay off (`AdsConfig.ADS_ENABLED = false`), so the UMP consent work is not needed yet.
- **Open for the next round:** the Android App Bundle (needs a build-tool decision); the test for the `guardRequests` wiring in `src/server.js` (round 58 noted it, and it needs a way to force a handler throw, such as a test-only route or a seam in `server.js`).

## Round 60 (2026-12-03): test for the crash guard wired into the real server

Source: round 59's open item (the `guardRequests` wiring in `src/server.js` had only unit tests on the wrapper).

- **No source change.** `src/server.js` already wraps both listeners (main on line 594, preview on line 787) with `guardRequests`; the wiring was correct, just untested end to end.
- **Test** (`test/guard-wiring.test.js`, new, 1 test): starts the real server as a child process (as `test/server.test.js` does) and sends the raw target `//[`. That makes `new URL(req.url, base)` throw inside the main handler. The test requires a 500 `{"error":"internal error"}` answer, a `request failed: GET //` log line, and then a normal `/healthz` 200 from the same process, which must not have exited. Without the guard, that rejection is unhandled and Node exits, so the test would fail.
- **Found while probing (not changed):** the request path is not the only input that reaches `new URL`; any future unguarded throw now costs one request, not the server.
- Tests: 452 passing, 0 failing (was 451; 1 new). README test count updated to 452.

**Still open:** unchanged from round 59. The Android App Bundle (needs a build-tool decision); the Android in-app Delete account control and Settings/About privacy link; retention periods; the release host and cleartext traffic; the HRVST consent gate; the ad unit IDs; `ACCESS_NETWORK_STATE`; the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo); the enforcing CSP and the `id.cumuluscloud.app/id/bar.js` connect-src check.

## Round 61 (2026-12-03): sweep for the next item; account deletion scope checked, no change

- **No code changed.** Baseline on the committed tree: `npm test` 452 passing, 0 failing.
- **Checked the account-deletion scope** (`POST /api/account/delete` in `src/server.js`, page `public/account-delete.html`). The page promises removal of the Conjure account record, the monthly build count and the builds. Prediction records (`src/predict/service.js`) were checked as a possible gap: they are created by products through `/v1/predictions` with a product-supplied `user` string, not by Conjure accounts, so the account delete correctly does not touch them. No mismatch found.
- **Android manifest checked against the store rules:** `targetSdkVersion="35"`, `allowBackup="false"`, and all five launcher density folders are present under `android/res/mipmap-*`. `ACCESS_NETWORK_STATE` stays open (see round 48), and the cleartext setting stays open until a release host exists.
- **Still open, unchanged from round 60:** the Android App Bundle (needs a build-tool decision); the Android in-app Delete account control and Settings/About privacy link; retention periods; the release host and cleartext traffic; the HRVST consent gate; the ad unit IDs; `ACCESS_NETWORK_STATE`; the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo); the enforcing CSP and the `id.cumuluscloud.app/id/bar.js` connect-src check.
- Tests: 452 passing, 0 failing (unchanged).

## Round 62 (2026-12-03): fix: a JSON null answer from Cumulus ID gave a TypeError, not the sign-in message

- **Bug fixed** (`src/cid.js` `finishSignIn`, assertions in `test/cid.test.js`): the token exchange read `res.json()` with a `.catch(() => ({}))`, but a body of `null` parses fine, so `out` was `null` and `out.profile` threw a TypeError. Reproduced before the fix: `fakeFetch(200, null)` rejected with "Cannot read properties of null (reading 'profile')". The sign-in page would show that raw message instead of "Cumulus ID did not accept that sign-in."
- **Fix:** `out` falls back to `{}` when the answer is `null`. Non-null answers are unchanged.
- **Tests:** the existing refusal test now also covers a `null` answer with a 200 and with a 400, both expecting the plain message.
- **Checked, not changed:** the Cognito top priority (`STORE-LAUNCH-RULES.md` section 0) is still in place: no Cognito sign-in path, button, setting or dependency in the repo; `test/cognito-removed.test.js` guards it. Other `res.json()` readers (`src/predict/openai.js`, `src/llm-auth.js`, `src/providers.js`) also read fields off an unchecked body, but each sits in a caller that turns the throw into a failed run or a fallback, so they were left alone.
- Tests: 452 passing, 0 failing (unchanged count; assertions added to an existing test).

## Round 63 (2026-12-03): fix: a JSON null answer from a model server gave a TypeError

- **Bug fixed** (`src/providers.js` `OpenWeightsProvider.turn`, `src/predict/openai.js` `openaiComplete` and `openaiAsAnthropicFetch`; tests in `test/open-weights.test.js` and `test/openai.test.js`): the three readers took `res.json()` and read `.choices` straight off it. A 200 answer whose body is `null` threw "Cannot read properties of null (reading 'choices')", which the run reported as a raw TypeError. Confirmed with the new tests before the fix. This is the same class as round 62 (Cumulus ID), in the model-server path.
- **Fix:** each reader now refuses a `null` or non-object body with "The model server answered with no completion." Non-null answers are unchanged. The same check was not needed in `openai.js` `modelUsage` (it already reads `u?.used` and returns null) or in `llm-auth.js` (it checks `body?.access_token`).
- **Not changed:** the non-object-but-truthy case (a bare number or string) still reads as an empty answer rather than an error; no real server does that, so it was left alone.
- Store-rules and milestone items are unchanged; they are still blocked on the decisions and outside access listed in rounds 43 to 48 and 58.
- Tests: 454 passing, 0 failing (was 452; 2 new). README test count updated to 454.

## Round 64 (2026-12-03): sweep for null JSON answers finished; no code changed, shell blocked

- **Audit:** every `res.json()` reader in `src/` was checked for a field read on a `null` body (the crash class of rounds 55, 62 and 63). `src/cid.js`, `src/predict/openai.js` (the two answer readers and `failure`), `src/providers.js` (answer and `openWeightsFailure`) and `src/plans.js` are covered by the round 62 and 63 fixes or by a `?? {}`/`?.` guard. `src/llm-auth.js` and `modelUsage` use `?.` on the body. A truthy non-object body reads as an empty answer and cannot throw. `src/predict/vendor/*.ts` are vendored copies and were not changed.
- **No code change.** The sweep found nothing new.
- **Not run this round:** the shell was refused for every command in this session (`requires approval`), so `npm test` could not be run and nothing was committed. The change to this file is not committed and the last tested state is round 63 (454 passing, from that round's entry).

## Round 65 (2026-12-03): sweep for null bodies in the client SDK and the body cap; no code changed

- **Shell check:** the shell was refused in round 64; it works again in this round. Baseline `npm test` on the tree at round 64: 454 passing, 0 failing, no hang.
- **Client SDK null answers:** `client/conjure.mjs` reads the body as text and parses it, so a `null` answer becomes `data = null`. The error path reads `data?.error`, so it cannot throw. The mention route reads `request.json().catch(() => null)` and then checks `!body`. Nothing to fix.
- **Body cap against the intent cap:** `/api/conjure` and `/api/refine` allow 16 KiB of body. The intent is checked at 4000 UTF-16 units, so the largest intent in bytes is 4000 units of 3-byte characters, about 12 KB, plus a small JSON envelope. A valid intent therefore cannot hit the 413 that round 52 worried about. The 4-byte emoji case is capped by the same length check at about 8 KB. No change.
- **Still open:** unchanged from round 61. The Android App Bundle (needs a build-tool decision); the Android in-app Delete account control and Settings/About privacy link; retention periods; the release host and cleartext traffic; the HRVST consent gate; the ad unit IDs; `ACCESS_NETWORK_STATE`; the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo); the enforcing CSP and the `id.cumuluscloud.app/id/bar.js` connect-src check.
- Tests: 454 passing, 0 failing (unchanged).

## Round 66 (2026-12-03): store launch section 0, Cognito guard widened to Amplify and Amazon sign-in

Source: the brief's "TOP PRIORITY" (remove Amazon Cognito sign-in) and `STORE-LAUNCH-RULES.md` section 0. Round 56 removed nothing new; it found the removal already in the committed code and locked it with a test.

- **Re-audit:** the repo has no Cognito sign-in path. Searched for `amplify`, `user pool`, `amazoncognito`, `cognito-idp`, `COGNITO_`, `aws-amplify`, `@aws-sdk/client-cognito`, and "sign in / continue / login with Amazon" outside `node_modules`. The only hits are in `PROGRESS.md` (the log itself) and in the two Cognito test files.
- **Gap found:** `test/cognito-removed.test.js` matched only the word "cognito". An Amplify auth integration (`aws-amplify`) or a "Continue with Amazon" button would have passed it.
- **Test change** (`test/cognito-removed.test.js`, no source change): the scan now also fails on `amplify` and on "sign in / log in / continue with Amazon", in any case. A new test checks the pattern refuses those strings and allows `Sign in with Cumulus ID`, `Continue with Google`, `Amplitude sessions` and `amazon.com/s3`. The last one keeps unrelated AWS use (S3, SES) allowed, as section 0 asks.
- **Not changed:** any shipped file. `package.json` and the lock file have no Amplify or Cognito dependency.
- **README** test count updated to 455.
- Tests: 455 passing, 0 failing (was 454; 1 new).

**Still open (unchanged from round 65):** the Android App Bundle (needs a build-tool decision); the Android in-app Delete account control and Settings/About privacy link; retention periods; the release host and cleartext traffic; the HRVST consent gate; the ad unit IDs; `ACCESS_NETWORK_STATE`; the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo); the enforcing CSP and the `id.cumuluscloud.app/id/bar.js` connect-src check.

## Round 67 (2026-12-03): test for the interview route's malformed bodies; no product change

- **Sweep:** every `readJson` caller in `src/server.js` was checked. Each maps a failed read to 413 for an oversized body and 400 for bad JSON (`bodyError`, or the explicit branches on `/api/conjure`, `/api/refine` and the interview route). The interview route rethrows only errors that are not a `PredictError` or `SyntaxError`, and `PredictError` is the same `ConjureError` class the prediction service throws, so an unfinished forecast or a bad agent gets 400. Nothing answered 500 on reading.
- **Test** (`test/predict.test.js`, 1 new): the interview route answers `null`, `5`, a string, `[]`, `{}` and a `null` agent id/question with 200 or 400, never 500, and no request reaches the crash guard. The route passed on the first run, so this pins behaviour rather than fixing a bug.
- **Not changed:** the Cognito check (`test/cognito-removed.test.js`) still passes; the open items are unchanged from round 65.
- Tests: 456 passing, 0 failing (was 455; 1 new). README test count updated to 456.

## Round 68 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the clean committed tree (`8896d63`): 456 passing, 0 failing.
- **Brief's top priority (Cognito) re-checked:** the repo still has no Cognito or Amazon sign-in path. `test/cognito-removed.test.js` covers it. The only `cognito` text left is a `parseProviders` test in `test/cid.test.js` that checks a `cognito` entry is dropped.
- **JSON reader sweep re-run** over every `res.json()` in `src/` (the crash class of rounds 55, 62 and 63): each either has a `null` guard (`.catch(() => null)`, `?? {}`, `?.`) or was fixed in rounds 62 and 63. `src/predict/vendor/*.ts` are vendored copies and are not changed here. No new defect.
- **Staff dashboard privacy:** no hard-coded admin address in `src/`. The staff owner comes from the owner list (`src/access.js`), not from the code.
- **Not changed, and why:** every item still open needs a decision from William or access outside this repo. That is the same list as round 67: the Android in-app Delete account control and Settings/About privacy link; retention periods; the release host and cleartext traffic; the HRVST consent gate; the ad unit IDs; `ACCESS_NETWORK_STATE`; the Android App Bundle; the Cumulus ID `provider` hint and direct Google and Apple buttons; the enforcing CSP and the `id.cumuluscloud.app/id/bar.js` connect-src check; the eight untranslated locales; and the live M5 and M7 items.
- Tests: 456 passing, 0 failing (unchanged).

## Round 69 (2026-12-03): test for the refine route's folder-name check

- **No product change.** Re-checked the refine route (`/api/refine` in `src/server.js`): `dir` must be a string with no `/` or `\`, and `confined()` refuses the space root (`""`, `.`), the parent (`..`) and any escape, so a refine can only name one deliverable folder in the caller's own space. Read as correct.
- **Test** (`test/accounts.test.js`, 1 new, "refine refuses a dir that is not one folder name in the caller's own space"): the owner's own space is refused with 400 for `""`, `.`, `..`, a `../<space>/<build>` escape, `<build>/..`, `a/b`, `a\b` and `x/../<build>`; `..notes` is still a name inside the space and gets 404 (no build). The route passed on the first run, so this pins behaviour rather than fixing a bug.
- Tests: 457 passing, 0 failing (was 456; 1 new). README test count updated to 457.

## Round 70 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`9691508`): 457 passing, 0 failing, no hang.
- **Brief's top priority (Cognito) re-checked:** still no Cognito, Amplify or Amazon sign-in path in shipped files. `test/cognito-removed.test.js` guards it. The only `cognito` text left is the `parseProviders` filter in `test/cid.test.js`, which checks the entry is dropped.
- **`ACCESS_NETWORK_STATE` checked again:** `android/AndroidManifest.xml` still declares it, and no app code reads network state. `docs/play-data-safety.md` says removal waits on confirming the Amplitude Android SDK does not check connectivity. The SDK is fetched at build time, so that cannot be checked offline. Not removed.
- **Not changed, and why:** every open item still needs a decision from William or access outside this repo. That is the same list as round 69: the Android in-app Delete account control and Settings/About privacy link (both need a new screen, and the brief rules out layout changes); retention periods; the release host and cleartext traffic; the HRVST consent gate; the ad unit IDs; `ACCESS_NETWORK_STATE`; the Android App Bundle; the Cumulus ID `provider` hint and direct Google and Apple buttons; the enforcing CSP and the `id.cumuluscloud.app/id/bar.js` connect-src check.
- Tests: 457 passing, 0 failing (unchanged).

## Next candidates

- Live items in M5 and M7 once credentials are configured by the owner. Do not invent keys.
- M5 markdown case: the live re-run is still needed; it cannot be checked offline.
- M7 backups and alarms: needs an AWS stack change and a live check, so it was not attempted unattended.

## Round 71 (2026-12-03): Android WebView keeps the Delete account route in the app; doc corrected

- **Finding:** the store rules ask for a Delete account path a user can reach in the app (section 2). `docs/play-data-safety.md` said the Android app had no in-app path at all. The app is a WebView around the web app, and the signed-in **Delete account** link (`public/index.html`, shown once the page knows a signed-in user) already leads to `/account/delete`. `MainActivity.java` `shouldOverrideUrlLoading` intercepts only `conjure://server`, so that link stays inside the WebView.
- **Test** (`test/delete-account-link.test.js`, 1 new): pins that `shouldOverrideUrlLoading` intercepts only `conjure://server` and does not open `/account`, `startActivity` or `ACTION_VIEW`. The test passed on the first run, so it pins existing behaviour.
- **Doc** (`docs/play-data-safety.md`): the in-app control and open-item 2 now say the WebView link is the current in-app route. A native Settings or Account control is still open.
- **Not changed, and why:** no native Android control. The brief forbids layout changes, and the app has no Settings or Account screen (`MainActivity` has no action bar or menu), so adding one is a design decision for William. The other open items are unchanged from round 70.
- Tests: 458 passing, 0 failing (was 457; 1 new). README test count updated to 458.

## Round 72 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the clean committed tree (`810ac62`): 458 passing, 0 failing, no hang.
- **Sweep:** searched `src/`, `client/`, `public/`, `android/` and `scripts/` for TODO, FIXME, stub and "not implemented". The only hits are the two Android TODOs (`AdsConfig.java`, `AmplitudeConfig.java`), which both need the Gradle build decision, and a template string in `src/engine.js` and a fixture in `src/providers.js`, which are not open work.
- **Amplitude and CSP re-checked:** `test/amplitude-config.test.js` already pins the web and Android Amplitude settings (page views and sessions only, no IP, remote config, diagnostics or replay, US zone). The HTML CSP stays report-only in `src/server.js` (`HTML_CSP_REPORT_ONLY`); enforcing it needs the inline-script decision, so it was not changed.
- **Not changed, and why:** the open items are the same as round 70 and still need a decision from William or access outside this repo. The eight untranslated locales are generated by `scripts/translate.ts` in `infinitum-nexus`, which needs translation API access and is outside this repo.
- Tests: 458 passing, 0 failing (unchanged).

## Round 73 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the clean committed tree (`14d0309`): 458 passing, 0 failing, no hang.
- **Store rules re-checked** (`STORE-LAUNCH-RULES.md`, against the code):
  - Section 0 (Cognito): no Cognito, Amplify or Amazon sign-in path in shipped files; `test/cognito-removed.test.js` guards it.
  - Section 1 (sign-in): `/login` names only the providers `GET <issuer>/api/auth/providers` returns (`socialProviders()` in `src/cid.js`), with the "Use your Cumulus ID, Google or Apple account" line. Nothing is hard-coded. The direct Google and Apple buttons still wait on the Cumulus ID `provider` hint (infinitum-nexus, outside this repo).
  - Section 2 (deletion): the signed-in Delete account link, `/account/delete` and `POST /api/account/delete` are in place and tested.
  - Section 3 (privacy): `/privacy` is served and linked from the footer (`test/privacy-policy.test.js`, `test/privacy-link.test.js`). `docs/play-data-safety.md` is tested.
  - Section 4 (platform): `targetSdkVersion` 35 and `allowBackup="false"` are set. `ACCESS_NETWORK_STATE` stays open until the Amplitude Android SDK is checked; the SDK is fetched at build time, so that cannot be done offline.
- **MILESTONES.md:** the remaining ⬜ and 🔨 items are the live M5 markdown re-run and the M7 items. Both need credentials or a live environment. The one-click Vercel deploy needs the Vercel connector authorized.
- **Not changed, and why:** no open item can be built and verified offline without a decision from William or outside access. These are: the Android App Bundle (needs a Gradle or bundletool decision); a native Android Delete account and Settings/About privacy control (needs a layout decision, which the brief rules out); retention periods; the release host and cleartext traffic; the HRVST consent gate; the ad unit IDs; `ACCESS_NETWORK_STATE`; the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo); the enforcing CSP and the `id.cumuluscloud.app/id/bar.js` connect-src check; and the eight untranslated locales (`scripts/translate.ts` in infinitum-nexus).
- Tests: 458 passing, 0 failing (unchanged).

## Round 74 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the clean tree (`3caac87`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Brief's top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path. `src/` has no `password` or PIN sign-in code; the only match is the URL credential check in `src/search/crawl.js`, which refuses URLs carrying a username or password.
- **Not changed, and why:** the open items are the same as round 73 and each needs a decision from William or access outside this repo (listed in round 73). This round did not re-read any route, so it adds no new finding.
- Tests: 458 passing, 0 failing (unchanged).

## Round 75 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`bdb6bd3`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Brief top priority (Cognito) and section 5 (HRVST):** re-read against `STORE-LAUNCH-RULES.md`. No Cognito sign-in path; the HRVST consent-gate note is already in this log (the "Store consent gate" notes) and `docs/play-data-safety.md`. Nothing new to record.
- **AdMob:** `android/src/com/conjure/app/AdsConfig.java` keeps `ADS_ENABLED = false`, so no ad loads. Wiring the SDK needs the Gradle decision (open item).
- **Not changed, and why:** the open items are the same as round 74 and each needs a decision from William or access outside this repo. No new finding this round.
- Tests: 458 passing, 0 failing (unchanged).

## Round 76 (2026-12-03): sweep for the next item; ACCESS_NETWORK_STATE check blocked; no code changed

- **Baseline:** `npm test` on the committed tree (`51e5a78`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Open Android permission (`ACCESS_NETWORK_STATE`, `android/AndroidManifest.xml`):** nothing in `android/src` calls `ConnectivityManager`, so the app's own code does not need it. Whether the Amplitude SDK needs it can only be settled by reading the pinned `analytics-android-1.37.1.aar` manifest. The AAR is not in `android/.deps` (not fetched), and a direct download of the pinned Maven artifact was refused in this session, so the check was not done. The permission stays until someone runs `bash android/scripts/fetch-deps.sh` (or fetches the AAR) and reads its manifest. Removing it first would risk breaking Amplitude's network checks.
- **Not changed, and why:** the open items are the same as round 75 and each needs a decision from William or access outside this repo. This round adds only the blocked-check note above.
- Tests: 458 passing, 0 failing (unchanged).

## Round 77 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`72be1cb`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Body-limit follow-up re-checked** (rounds 53 and 54): every `readJson` caller in `src/server.js` now maps an oversized body to 413 and bad JSON to 400, including the `/api/conjure` and `/api/refine` plain-text replies (line 759 to 760) and the interview route (line 526). The round 53 "admin route" note is closed by round 54. No defect found.
- **Not changed, and why:** the open items are the same as round 76. Each still needs a decision from William or access outside this repo (the Android App Bundle and `ACCESS_NETWORK_STATE`, which need the build tools or the pinned AAR; the native Android Delete account and Settings/About privacy control, which need a layout decision; retention periods; the release host and cleartext traffic; the HRVST consent gate; the ad unit IDs; the Cumulus ID `provider` hint; the enforcing CSP; and the eight untranslated locales). This round found no unblocked item that could be built and verified offline, so it adds only this log entry.
- Tests: 458 passing, 0 failing (unchanged).

## Round 78 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`9277501`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path in shipped files; `test/cognito-removed.test.js` guards it.
- **`ACCESS_NETWORK_STATE` (round 76):** still blocked. No Amplitude AAR exists locally: `android/` has no `analytics-android` file, and no Maven or Gradle cache was found to read it from. The check needs `bash android/scripts/fetch-deps.sh` on a machine with network access.
- **JSON body callers re-listed** (`src/server.js` `readJson` calls at lines 433, 495, 521, 553, 650, 687, 757): each already maps a bad or oversized body to 400 or 413 (rounds 53 to 55 and 77), so no new finding.
- **Not changed, and why:** the open items are the same as round 77. Each needs a decision from William or access outside this repo, so this round adds only this log entry.
- Tests: 458 passing, 0 failing (unchanged).

## Round 79 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`53724fb`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path. The wider check also found no Amazon sign-in wording in docs, README or UI text; the only "AWS" sign-in lines are the AWS CLI `aws login` hints in `deploy/aws/deploy.mjs` and `README.md`, which are deploy tooling, not app sign-in. `test/cognito-removed.test.js` guards the rest.
- **Not changed, and why:** the open items are the same as round 78. Each needs a decision from William or access outside this repo (listed in rounds 73 and 77). No item could be built and verified offline, so this round adds only this log entry.
- Tests: 458 passing, 0 failing (unchanged).

## Round 80 (2026-12-03): sweep against STORE-LAUNCH-RULES.md section 3; decision flagged, no code changed

- **Baseline:** `npm test` on the committed tree (`e54cfcc`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Finding (needs William's decision, not changed):** section 3 of `STORE-LAUNCH-RULES.md` says to keep Google TEST ad unit IDs until production IDs are supplied. `android/AndroidManifest.xml` (the AdMob application ID meta-data) and `android/src/com/conjure/app/AdsConfig.java` (`APP_ID`, `RELEASE_BANNER`) hold a real-looking publisher ID (`ca-app-pub-7308175971826620`). Only `TEST_BANNER` is a Google test unit. Ads are off (`ADS_ENABLED = false`), so nothing is served today. It is unclear whether these IDs were supplied as this app's production IDs or were copied in. The rules make AdMob IDs William's to supply, so the builder did not swap them for the test ID. Before ads are enabled, confirm the IDs and the test-ID rule for any build that serves ads.
- **Other section 3 and 4 items re-checked:** no iOS target in this repo, so the `PrivacyInfo.xcprivacy`, ATT and `NS...UsageDescription` items do not apply here. The Android App Bundle item is still blocked on the Gradle or bundletool decision. The UMP consent item applies only once ads are enabled.
- **Not changed, and why:** every other open item still needs a decision from William or access outside this repo (see round 73). No unblocked item could be built and verified offline, so this round adds only this log entry.
- Tests: 458 passing, 0 failing (unchanged).

## Round 81 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`0e33dce`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Unsafe-pattern sweep over `src/`:** searched for `Math.random(`, `eval(`, `new Function(`, `execSync(`, `shell: true` and `md5` hashing. No hits in shipped code. The one `crypto.randomUUID()` hit (`src/predict/vendor/llm.ts`, a proposal id) is a vendored copy and not a security token.
- **Not changed, and why:** the open items are the same as round 80. Each needs a decision from William or access outside this repo (listed in round 73). No unblocked item could be built and verified offline, so this round adds only this log entry.
- Tests: 458 passing, 0 failing (unchanged).

## Round 82 (2026-12-03): sweep of unguarded JSON.parse in src/; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`d6aa0cf`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Sweep:** every `JSON.parse(` in `src/` (21 sites) was checked for a parse or field read outside a try block. Each is inside a try/catch, or reads a file the code wrote itself and handles a failure there. Checked closely: `src/search/research.js` `parseQueries` (a `null` answer throws inside its try and falls back to the question), `src/predict/service.js` `load` (a bad or `null` record file is skipped), and `src/cli.js` `list` (a bad `conjure.json` is skipped). No new defect.
- **Not changed, and why:** the open items are the same as round 81 and each needs a decision from William or access outside this repo (listed in round 73). No unblocked item could be built and verified offline, so this round adds only this log entry.
- Tests: 458 passing, 0 failing (unchanged).

## Round 83 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`7c82bd8`, branch `feat/conjure-build-2026-12-03`): 458 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** already removed from the committed code. `test/cognito-removed.test.js` scans the shipped files for `cognito`, `amplify` and "sign in / continue with Amazon", and `test/cid.test.js` checks that a `cognito` provider is dropped. Nothing left to remove.
- **Not changed, and why:** every open item still needs a decision or access outside this repo: the in-app Delete account control and Settings/About placement (layout decision), retention periods (William), the release host and cleartext traffic, the store consent gate (section 5), the AdMob ID check, the Cumulus ID `provider` hint and direct buttons (infinitum-nexus), the `ACCESS_NETWORK_STATE` check (needs the pinned Amplitude AAR), and the eight untranslated locales (generated by `scripts/translate.ts` in another repo). No unblocked item could be built and verified offline, so this round adds only this log entry.
- Tests: 458 passing, 0 failing (unchanged).

## Round 84 (2026-12-03): guard test for the no-password, no-PIN sign-in rule

- **Gap found:** the brief's rule "no app-local passwords or PINs" was checked only for the sign-in page (`test/server.test.js`). No test covered the other shipped pages or the HTML templates in `src/`. The sweep found no password or PIN field today.
- **Added** `test/no-local-credentials.test.js` (3 tests, no source change). It scans every `.html` and `.js` under `public/` and `src/` for a password input (any quoting style), a field named or id'd `pin`, `passcode` or `password`, and "new password" wording. The second and third tests check that the patterns refuse the common markup and allow the Cumulus ID wording and the "does not store a password or PIN" sentence.
- The Android `usesCleartextTraffic` and `localhost:4317` items, the AdMob IDs and the other open items from round 83 are unchanged; each still needs William's decision or access outside this repo.
- Tests: 461 passing, 0 failing (was 458; 3 new).

## Round 85 (2026-12-03): secret-scan guard for the shipped tree

- **Why this item:** every store item still open needs a decision or outside access (rounds 73 to 84). The one launch-hygiene check that can run offline and is not yet guarded is whether a real credential has been committed. Rounds 81 and 82 swept code patterns, not secrets.
- **Sweep (one-off, before the test):** searched the working tree for Anthropic, AWS, Google, GitHub and Slack token shapes and for private-key blocks. Hits were only the redaction prefix `sk-ant-` in `src/resilience.js`, the AWS documentation example key `AKIAIOSFODNN7EXAMPLE` in `test/resilience.test.js` (a test fixture), and the prompt-only helper `set-key.ps1`. No real credential found.
- **Added** `test/no-committed-secrets.test.js` (2 tests, no source change). It scans the same shipped roots as `test/cognito-removed.test.js` and fails if a token with a body after its prefix appears (Anthropic `sk-ant-`, AWS `AKIA`/`ASIA`, a private-key block, Google `AIza`, GitHub `gh?_`, Slack `xox?-`). Prefixes alone pass, so the redaction code and the key prompt are allowed. Tests are not scanned.
- **README** test count updated to 463 (it said 458, which was stale after round 84).
- **Not changed:** every other open item is the same as round 84 and still needs William's decision or access outside this repo.
- Tests: 463 passing, 0 failing (was 461; 2 new).

## Round 86 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`c8589ab`, branch `feat/conjure-build-2026-12-03`): 463 passing, 0 failing.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path; `test/cognito-removed.test.js` guards it.
- **Brief CSP (round 45):** the report-only policy in `src/server.js` (`HTML_CSP_REPORT_ONLY`) has `connect-src` set to `'self'` plus the two Amplitude hosts only. No change needed.
- **Not changed, and why:** every open item still needs William's decision or access outside this repo (listed in round 83): the in-app Delete account control and Settings/About placement, retention periods, the release host and cleartext traffic, the store consent gate, the AdMob ID check, the Cumulus ID `provider` hint, the `ACCESS_NETWORK_STATE` check, and the eight untranslated locales. No unblocked item could be built and verified offline, so this round adds only this log entry.
- Tests: 463 passing, 0 failing (unchanged).

## Round 87 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the committed tree (`c8589ab`, branch `feat/conjure-build-2026-12-03`): 463 passing, 0 failing.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path; `test/cognito-removed.test.js` guards it.
- **Sign-in screen (STORE-LAUNCH-RULES section 1):** `src/server.js` still shows "Sign in with Cumulus ID" and "Create a Cumulus ID", and names Google or Apple only when the issuer lists them (round 36). Nothing to add.
- **Android packaging (section 4, App Bundle):** `android/build.sh` builds an APK without Gradle and signs it with the debug keystore. Switching to `bundleRelease` or a release signing key is the build-tool and signing decision already open (rounds 73 and 80), so it was not changed.
- **Not changed, and why:** every open item still needs William's decision or access outside this repo (listed in round 83). No unblocked item could be built and verified offline, so this round adds only this log entry.
- Tests: 463 passing, 0 failing (unchanged).

## Round 88 (2026-12-03): sweep of the account-deletion path; baseline green, no code changed

- **Baseline:** `npm test` on the branch: 463 passing, 0 failing.
- **Deletion path checked:** `POST /api/account/delete` (`src/server.js`) removes `spaceDir(access.spaceFor(who))`, with `fs.rm(..., { recursive: true, force: true })`. `spaceFor` (`src/access.js`) is an HMAC of the account id under the server secret, prefixed `k_` and 24 hex characters, so the path cannot contain separators or `..` and cannot leave the output folder. The folder is removed before the account record, so a failed removal leaves the account in place to retry. No defect found.
- **Not changed, and why:** the open items are the same as round 87 and still need William's decision or access outside this repo. The round 87 entry above was not yet committed at the start of this round, so it is committed with this one.
- Tests: 463 passing, 0 failing (unchanged).

## Round 89 (2026-12-03): consolidated list of open store decisions; baseline green, no code changed

- **Baseline:** `npm test` on the branch (`252adbf`): 463 passing, 0 failing.
- **Why a list:** rounds 73 to 88 repeat the same open items in several places. This round puts them in one place, with the file each one touches, so William can decide them in one pass before the 48-hour ship window. Each item was checked against the repo this round.

**Decisions only William can make (no builder action until answered):**

1. **Release server host and cleartext traffic.** `android/res/values/config.xml` still points at `http://localhost:4317/`, and `android/AndroidManifest.xml` has `usesCleartextTraffic="true"`. Needs an `https://` host, then the manifest change. Blocks `docs/play-data-safety.md` item 1 and the "encrypted in transit" answer.
2. **Store consent gate (STORE-LAUNCH-RULES section 5, HRVST).** No code change until decided. Notes are in rounds 34 and 73.
3. **AdMob IDs.** `android/src/com/conjure/app/AdsConfig.java` and `AndroidManifest.xml` hold a publisher ID that is not Google's test ID (round 80). Confirm the IDs before ads are enabled. Ads stay off (`ADS_ENABLED = false`).
4. **Retention periods** for the privacy policy (`public/privacy.html`). None are set in the code.
5. **In-app Delete account on Android, and the Settings/About privacy link.** The Android app has no settings or about screen. Adding one changes the layout, which the brief forbids without a decision. The web entry points are in place (round 39 and round 40).
6. **Android build tooling.** Switching `android/build.sh` to an App Bundle and a release signing key (rounds 73 and 80). Needs the build-tool and key decision.
7. **`ACCESS_NETWORK_STATE`.** Whether to remove it depends on the Amplitude AAR manifest, which is not present locally (round 78). Needs `bash android/scripts/fetch-deps.sh` on a machine with network access.

**Blocked outside this repo:**

8. **Cumulus ID `provider=google|apple` hint and the direct buttons** (infinitum-nexus `packages/cid`). Redeploying the ID server needs William's OK.
9. **Eight untranslated locales** (`public/i18n/catalogs.js` is generated by `scripts/translate.ts` in another repo).

**Checked and already done (no action):** the Cognito removal (section 0, guarded by `test/cognito-removed.test.js`); the sign-in screen naming Google and Apple from the issuer's list (round 36); the account deletion endpoint and page (round 34); the privacy policy and its links (rounds 37 and 40); the Amplitude privacy settings (round 33); the no-password and no-PIN rule (round 84); the committed-secret guard (round 85).

- No code changed this round. The next unblocked work starts after one of the decisions above is answered.
- Tests: 463 passing, 0 failing (unchanged).

## Round 90 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the branch: 463 passing, 0 failing, no hang.
- **Cognito (brief top priority):** re-checked. `grep -i cognito` outside `node_modules` hits only `PROGRESS.md`, `test/cognito-removed.test.js`, `test/no-committed-secrets.test.js` (its scan list) and the `cognito` provider drop check in `test/cid.test.js`. No sign-in path, setting or dependency remains.
- **AdMob IDs (round 80):** still a decision for William. Section 3 of the store rules says to keep Google test unit IDs until production IDs are supplied, but this repo's publisher ID may already be the production one. Not swapped; ads stay off.
- **Not changed, and why:** the open items are the same as round 89 (items 1 to 9). Each needs William's decision or access outside this repo, so this round adds only this log entry.
- Tests: 463 passing, 0 failing (unchanged).

## Round 91 (2026-12-03): cleartext guard for the Android release server URL

- **Why this item:** store rules section 3 and `docs/play-data-safety.md` open item 1 say a store build must reach an `https://` server, and `android/AndroidManifest.xml` allows cleartext. Nothing stopped a build from being pointed at a plain `http://` host. The host itself is still William's decision, so the check only refuses the wrong scheme.
- **Change:** `android/build.sh` now runs a guard before the SDK lookup. A `CONJURE_URL` that starts with `http://` is refused unless it is `localhost`, `127.0.0.1`, or a `10.` or `192.168.` address, or `CONJURE_ALLOW_CLEARTEXT=1` is set. `https://` URLs pass. The existing scheme and character checks are unchanged.
- **Tests:** `test/android-build-guard.test.js` (5 tests) runs only the guard. The SDK path is set to a folder that does not exist, so the script stops before any dependency fetch or APK build.
- **Not changed:** `usesCleartextTraffic="true"` in the manifest and the committed `localhost` default in `config.xml`. Both wait on William's release host decision (open item 1). Docs updated: `docs/play-data-safety.md` item 1 and the README test count (468).
- **Still open (round 89 list):** items 1 (release host and manifest cleartext), 2 (store consent gate), 3 (AdMob IDs), 4 (retention), 5 (native Delete account and Settings/About), 6 (App Bundle and signing), 7 (`ACCESS_NETWORK_STATE`), 8 (Cumulus ID provider hint), 9 (eight locales).
- Tests: 468 passing, 0 failing (was 463; 5 new).

## Round 92 (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on the branch: 468 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path in shipped files; `test/cognito-removed.test.js` and `test/cid.test.js` guard it.
- **Brief CSP (round 45):** the report-only policy is in place with exactly the two Amplitude hosts in `connect-src`. Nothing enforced, so no page changed.
- **Not changed, and why:** every item left on the round 89 and round 91 lists needs William's decision (release host, consent gate, AdMob IDs, retention, native Delete account placement, App Bundle and signing, `ACCESS_NETWORK_STATE`) or work in the infinitum-nexus repo (Cumulus ID provider hint, locales). None can be done offline without inventing a value or changing the layout, so this round adds only this entry.
- Tests: 468 passing, 0 failing (unchanged).

## Round 93 (2026-12-03): sweep of the deletion page and endpoint; baseline green, no code changed

- **Baseline:** `npm test` on the branch: 468 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path; `test/cognito-removed.test.js` guards it.
- **Deletion page flow (`public/account-delete.html`):** the button posts `{"confirm":"DELETE"}` as JSON with the same-origin credentials the endpoint needs. It shows the server's `error` text for 400, 403 and 409, and a sign-in prompt for 401. No defect found.
- **Local mode (`src/server.js` `principal`, `LOCAL`):** with no access store, the caller is `kind: "staff"`, so `POST /api/account/delete` returns 403 before any folder is touched. The local build folder cannot be removed through this route.
- **Not changed, and why:** the open items are still the round 89 list (items 1 to 9), each needing William's decision or access outside this repo. No unblocked item could be built and verified offline without inventing a value or changing the layout, so this round adds only this log entry.
- Tests: 468 passing, 0 failing (unchanged).

## Round 94 (2026-12-03): AdMob app ID disclosed in the data-safety doc

- **Baseline:** `npm test` on the branch: 468 passing, 0 failing, no hang.
- **Gap found:** `android/AndroidManifest.xml` declares a `com.google.android.gms.ads.APPLICATION_ID` meta-data entry (an AdMob app ID), but no Ads SDK is in the build and `AdsConfig.ADS_ENABLED` is `false`. `docs/play-data-safety.md` said only that no ad data is declared, so the doc did not match the shipped manifest. Play Console can detect an AdMob app ID in the APK.
- **Change:** `docs/play-data-safety.md` (Ads section) now names the meta-data entry and says it stays until William decides the AdMob IDs (round 89 item 3). The manifest is unchanged, because removing it is part of that decision.
- **Test:** `test/play-data-safety.test.js` gains one test. The doc must mention the AdMob app ID exactly when the manifest declares it, and `ADS_ENABLED` must be `false`.
- **Not changed:** the open items are the round 89 list (items 1 to 9). Each still needs William's decision or access outside this repo.
- Tests: 469 passing, 0 failing (was 468; 1 new). Full-suite run is in the commit check below.

## Round 95 (2026-12-03): sweep for the next store item; baseline green, no code changed

- **Baseline:** `npm test` on the branch: 469 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** re-checked. `grep -i cognito` outside `node_modules` hits only `PROGRESS.md`, the two guard tests (`test/cognito-removed.test.js`, `test/no-committed-secrets.test.js`) and the `cognito` drop check in `test/cid.test.js`. No sign-in path, setting or dependency remains.
- **Store rules section 4 (iOS items):** not applicable here. The repo has no Xcode project, no `Info.plist`, no `PrivacyInfo.xcprivacy` and no Swift sources. Those items belong to the iOS app's own repo.
- **Android build files:** no Gradle files exist in the repo (`android/build.sh` is the build), so there is no Gradle `targetSdk` to read beyond the round 35 check.
- **Not changed, and why:** every item left on the round 89 list (items 1 to 9) needs William's decision or access outside this repo. The AdMob IDs (item 3) are not swapped to Google's test IDs even though section 3 says to keep test IDs until production IDs are supplied, because the current ID may already be the owner's production one. That call stays with William. No unblocked item could be built and verified offline without inventing a value or changing the layout, so this round adds only this entry.
- Tests: 469 passing, 0 failing (unchanged).

## Round 96 (2026-12-03): sweep for the next store item; baseline green, no code changed

- **Baseline:** `npm test` on the branch: 469 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path in shipped files; `test/cognito-removed.test.js` guards it.
- **Open list:** the round 89 items (1 to 9) are unchanged. Items 1 to 7 need William's decision (release host, consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus, outside this repo.
- **Not changed, and why:** no unblocked item could be built and verified offline without inventing a value, changing the layout, or touching another repo. This round adds only this log entry. The round 95 entry, which was uncommitted, is committed with it.
- Tests: 469 passing, 0 failing (unchanged).

## Round 97 (2026-12-03): sweep for the next store item; baseline green, no code changed

- **Baseline:** `npm test` on the branch: 469 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path in shipped files; `test/cognito-removed.test.js` guards it.
- **Sign-in screen (rules section 1):** `src/server.js` still offers "Sign in with Cumulus ID" and "Create a Cumulus ID", and names Google and Apple only from the issuer's own provider list (round 36). The Russia mirror setting (`CID_ISSUER`) is still in place.
- **Open list:** the round 89 items (1 to 9) are unchanged. Items 1 to 7 need William's decision (release host, consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus, outside this repo.
- **Not changed, and why:** no unblocked item could be built and verified offline without inventing a value, changing the layout, or touching another repo. This round adds only this log entry.

## Round 98 (2026-12-03): sweep for the next store item; baseline green, no code changed

- **Baseline:** `npm test` on the branch: 469 passing, 0 failing.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path in shipped files; `test/cognito-removed.test.js` guards it.
- **Open list:** the round 89 items (1 to 9) are unchanged. Items 1 to 7 need William's decision. Items 8 and 9 are in infinitum-nexus, outside this repo.
- **Not changed, and why:** the same as rounds 92 to 97. Every remaining item needs a decision, a live credential, or work in another repo. This round adds only this log entry.
- Tests: 469 passing, 0 failing (unchanged).

## Round 99 (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 469 passing, 0 failing.
- **Housekeeping:** removed the duplicated "Tests" line at the end of round 98. Log text only.
- **TODO/FIXME sweep** (`src/`, `client/`, `public/`, `android/src`, `test/`): the only markers are in `android/src/com/conjure/app/AdsConfig.java` and `AmplitudeConfig.java`. Both say the app is built without Gradle, so the Amplitude and Ads SDK wiring waits on the pinned AAR (round 89 item 7) and the AdMob decision (item 3). The one `TODO` in `src/engine.js` is prompt text telling the model not to write TODOs, not a code gap.
- **MILESTONES.md:** open items are M5 (live baselines on the Russia models and the markdown re-run), M6 (one-click deploy of a deliverable, needs the Vercel connector authorized), and M7 (custom domain, backups, release-signed APK). All need live access, a credential, or a decision. None can be built and verified offline.
- **Not changed, and why:** the round 89 open list is unchanged (items 1 to 9). This round adds only this entry and the cleanup above.
- Tests: 469 passing, 0 failing (unchanged).

## Round 100 (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 469 passing, 0 failing.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path in shipped files; `test/cognito-removed.test.js` guards it.
- **Open list:** the round 89 items (1 to 9) are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo.
- **Not changed, and why:** no unblocked item could be finished and verified offline without inventing a value, changing the layout, or touching another repo. This round adds only this entry.
- Tests: 469 passing, 0 failing (unchanged).

## Round 101 (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 469 passing, 0 failing.
- **Brief top priority (Cognito):** unchanged from round 100; `test/cognito-removed.test.js` guards it.
- **Store rules checked again:** `docs/play-data-safety.md` matches the manifest (`targetSdk 35`, `minSdk 24`, INTERNET and ACCESS_NETWORK_STATE only). The web deletion endpoint and page are in place. Ads stay off, so UMP and ATT do not apply yet.
- **Open list:** the round 89 items (1 to 9) are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo.
- **Not changed, and why:** the same as rounds 92 to 100. No item can be built and verified offline without a decision, a credential, or work in another repo. This round adds only this entry.
- Tests: 469 passing, 0 failing (unchanged).

## Round 22 overnight build (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` (`node --test test/`) on `feat/conjure-build-2026-12-03`: 469 passing, 0 failing.
- **Brief top priority (Cognito):** still no Cognito sign-in path; `test/cognito-removed.test.js` guards it.
- **Sign-in screen (rules section 1):** `src/server.js` `loginPage` offers "Sign in with Cumulus ID" and "Create a Cumulus ID", and names Google and Apple only from `socialProviders(CID.issuer)` (`src/cid.js`), so nothing is hard-coded as available.
- **Open list:** the round 89 items (1 to 9) are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo.
- **Not changed, and why:** no unblocked item could be finished and verified offline. This round adds only this entry.
- Tests: 469 passing, 0 failing (unchanged).

## Round 23 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 469 passing, 0 failing.
- **Brief top priority (Cognito):** still no Cognito sign-in path in shipped files; `test/cognito-removed.test.js` guards it.
- **Sign-in screen (rules section 1):** `src/server.js` `LOGIN_PAGE` offers "Sign in with Cumulus ID" and "Create a Cumulus ID". It names Google and Apple only from `socialProviders(CID.issuer)` (`src/cid.js`), which reads `GET <issuer>/api/auth/providers` and never hard-codes a provider. Apple stays unnamed until the issuer lists it.
- **Open list:** the round 89 items (1 to 9) are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo.
- **Not changed, and why:** no unblocked item could be finished and verified offline. Adding a native Delete account control would change the Android layout (round 89 item 5), which the brief forbids without a decision. This round adds only this entry.
- Tests: 469 passing, 0 failing (unchanged).

## Round 26 overnight build (2026-12-03): staff gating re-checked; account deletion race found, not fixed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 469 passing, 0 failing, no hang.
- **Staff-only routes re-read** (`src/server.js`, around lines 604 to 682): product keys are refused on every non-`/v1/` path (line 634); users are refused on `/v1/`, `/api/admin/*` and `/dashboard` (line 635); `/dashboard` serves `dashboard.html` only to staff; `STATIC` lists only public assets, so `dashboard.html` is not reachable through the static path; `POST /api/settings` is staff-only. No defect found.
- **Finding, not fixed (account deletion race):** the build start path (`src/server.js`, around lines 344 to 356) checks `jobsOf(space)` and `plan`, then awaits `planOf(...)`, and only then registers the job with `jobs.set`. The deletion path (around lines 654 to 658) checks `jobsOf(space)`, then awaits `fs.rm(spaceDir(space))` and `access.deleteUser(who)`. If a build request is inside its `planOf` await when deletion starts, the deletion sees no job, the build then registers and writes into the folder that was just removed, and the output is left under the deleted account's space id. Because that id is a keyed hash of the Cumulus ID, a later sign-in with the same Cumulus ID gets the same folder back, so the leftover files would reappear. The window is short (one plan lookup), and it needs two requests at the same moment, so the impact is low.
- **Proposed fix (not applied):** a `deletingSpaces` Set. The delete handler adds the space before its first await, then checks `jobsOf`, and removes the space in a `finally`. The build path refuses with 409 if the space is in the set, checked synchronously immediately before `jobs.set`. Both sides run without an await between their check and their registration, so the two cannot interleave. It needs a test; a deterministic one is hard because the race window cannot be held open from a test without a hook, so it was not added in this round.
- **Not changed, and why:** the open list is the same as round 89 (items 1 to 9), and nothing else is unblocked. This round adds only this entry and the finding above.
- Tests: 469 passing, 0 failing (unchanged).

## Round 27 overnight build (2026-12-03): fix: a build could register into an account folder being deleted

- **Fixed the round 26 race** (`src/server.js` `runJob`, `POST /api/account/delete`; `src/access.js` `isActive`).
  - Deletion now marks the space in `deletingSpaces` before its first await, and removes the mark in a `finally`.
  - `runJob` checks, after its `planOf` await and with no await before `jobs.set`, that the space is not marked and that the account is still active (`access.isActive`). If not, it answers 409 "this account is being deleted" and registers nothing.
  - The deletion's own check of running jobs (409) is unchanged and still runs before the mark.
- **Cases covered by the reasoning:** a build resumed while deletion is still removing files is refused by the mark; a build resumed after deletion has finished is refused by `isActive`; a build that registered before deletion began is seen by the job check, and deletion is refused with 409.
- **Test** (`test/accounts.test.js`, 1 new): `isActive` is true for users, owners, product keys and `undefined`, false for an unknown user and for a deleted account, and other accounts stay active.
- **Not tested:** the interleaving itself. The window is one plan lookup and no test hook can hold it open, so the guarantee rests on the code reading above (the checks and `jobs.set` run in one synchronous block). A refine on an existing folder still goes through `runJob`, so it is covered too; the new-build branch calls `fs.mkdir` for the space before `runJob`, so a deletion during that call can leave an empty folder behind. No file content can be left there.
- Tests: 470 passing, 0 failing (was 469; 1 new).

**Still open (unchanged from round 89):** the in-app Delete account control on Android and its placement; the Android privacy link; retention periods (William's decision); the release host and cleartext traffic; the store consent gate (section 5); the Cumulus ID `provider` hint and direct Google and Apple buttons (outside this repo); the AdMob and Amplitude SDK checks before submission.

## Round 29 overnight build (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree, `d6fa729`): 470 passing, 0 failing.
- **Brief top priority (Cognito):** still no Cognito sign-in path. `test/cognito-removed.test.js` guards it.
- **Account-deletion race (round 27), residual case re-read:** `POST /api/conjure` (`src/server.js`, around line 779) calls `fs.mkdir(spaceDir(space))` before `runJob`, and that await has no deletion check. If a deletion finishes while the mkdir is in flight, the folder is recreated empty. `runJob` then refuses with 409 (its `deletingSpaces` and `isActive` checks), so no build file can be written. The leftover is an empty folder for the same space id, which a later sign-in with the same Cumulus ID would reuse. Nothing user-visible, so no change: a guard before the mkdir would narrow the window but cannot be tested deterministically, and the residual is harmless.
- **Not changed, and why:** the round 89 open list is unchanged (items 1 to 9). Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo.
- Tests: 470 passing, 0 failing (unchanged).

## Round 30 overnight build (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 470 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** still no Cognito sign-in path; `test/cognito-removed.test.js` guards it.
- **Sign-in and body handling re-read:** `src/cid.js` (state check, PKCE S256 verifier, sealed pending cookie with expiry, `safeNext` open-redirect guard) and `src/body.js` (JSON `null` refused, 413 on oversize). No defect found.
- **Residual re-checked (round 29):** `POST /api/conjure` still calls `fs.mkdir(spaceDir(space))` (`src/server.js` line 779) before `runJob`. The only effect of the in-flight race is an empty folder for the same space id. `runJob` refuses the build with 409, and no build file can be written there, so it is not changed.
- **Not changed, and why:** the open list is the same as round 89 (items 1 to 9). Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo. No unblocked item could be built and verified offline in this round.
- Tests: 470 passing, 0 failing (unchanged).

## Round 31 overnight build (2026-12-03): test fix: parallel test servers could share a port

- **Symptom:** one full `npm test` run failed with `401 !== 200` at `test/predict.test.js:155` (the key-rotation check). Re-runs of that file and of the full suite passed, so it was intermittent; the cause below is the likely one, not a reproduced one.
- **Cause:** Node runs test files in parallel. Each file picked a random port from a range, and the ranges overlapped (predict 46000 to 47800, server 47000 to 49000, guard 47600 to 48200, accounts 49000 and up). `startServer` waits on `/healthz` without checking that its own child process is still alive, so when a port was already taken, the test could talk to another test's server, which has different keys.
- **Fix** (test files only, no product code): `freePort()` asks the OS for an unused port. `startServer` in `test/predict.test.js`, `test/server.test.js`, `test/accounts.test.js` and `test/guard-wiring.test.js` now takes a free port for the server and a second free port for `PREVIEW_PORT`, so the preview port no longer has to be port + 1.
- **Not changed:** `test/geo.test.js` still uses a random range (49000 to 50000). Its `startServer` is synchronous, so converting it needs its callers changed too. The overlap with OS-assigned ports is unlikely but possible.
- **Not tested directly:** there is no unit test for `freePort`. The fix is test plumbing, and a test for it would only repeat what the suite already does on every run.
- Tests: 470 passing, 0 failing (two full runs after the change; unchanged count).

## Round 32 overnight build (2026-12-03): test fix: geo server tests moved to OS-assigned ports

- **Why this item:** round 31 left `test/geo.test.js` on a random range (49000 to 50000), the same cause as the earlier flake. Its `startServer` was synchronous, so it could not await a free port, and a taken port could let `/healthz` answer from another test's server.
- **Change** (test file only, no product code): `test/geo.test.js` gets the same `freePort()` helper as `test/accounts.test.js`. `startServer` still returns at once; the ports are picked inside `ready`, and `base` is set there. All callers already `await s.ready` before using `base`, so their code is unchanged.
- **Not changed:** the layout, the product server and the other test files.
- **Not tested directly:** `freePort` is a test helper, covered by every server test that runs.
- Tests: 470 passing, 0 failing (three full runs after the change; unchanged count).

**Still open (round 89 list):** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo.

## Round 33 overnight build (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree before this round): 470 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path in shipped files; `test/cognito-removed.test.js` guards it.
- **Store rules re-read** (`STORE-LAUNCH-RULES.md` sections 0 to 5) against the round 89 list. Items 1 to 7 are William's decisions (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and privacy link placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo. Nothing in the list can be finished and verified offline without inventing a value, changing the Android layout, or touching another repo.
- **Residual account-deletion gap (round 29) re-read:** an empty folder can still be left by a deletion that finishes during the `fs.mkdir` in `POST /api/conjure`. Moving the mkdir after the job registration would change the build path's ordering, which the round 27 guarantee depends on. It was not changed in an unattended round; it needs a deliberate refactor with a test hook.
- **Not changed, and why:** no unblocked item could be built and verified offline in one small increment. This round adds only this entry.
- Tests: 470 passing, 0 failing (unchanged).

## Round 34 overnight build (2026-12-03): fix: a refused build no longer leaves a space folder, which closes the round 29 residual

- **Fix** (`src/server.js`, `POST /api/conjure`): the handler called `fs.mkdir(spaceDir(space))` before `runJob`. That ran before the allowance (402), concurrency (409) and capacity (503) checks, so every refused request left an empty folder for the account. It also was the last open leftover from the round 27 deletion race: a deletion finishing during that `mkdir` recreated the folder for a deleted account.
- The mkdir is removed. The engine already creates the run's folder when the run starts (`Workspace.init` in `src/engine.js`, which creates the space folder recursively). That happens after `runJob` has registered the job, so deletion sees the running build and refuses, which is the guarantee round 27 relies on. Planning failures before that point also leave no folder now.
- **Test** (`test/accounts.test.js`, "monthly build allowance", 1 new): a Free account over its builds gets 402 and its space folder does not exist afterwards. The earlier version of the handler created that folder, so this assertion fails on the old code. (Reasoned from the code, not run against the old code.)
- Round 29's residual is closed. Round 33's note asked for a test hook around the mkdir; the removal makes that unnecessary.
- Tests: 471 passing, 0 failing (was 470; 1 new).

**Still open (round 89 list):** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo.

## Round 35 overnight build (2026-12-03): commit the round 34 fix; baseline green

- **Found:** the round 34 change (`src/server.js` mkdir removal, its test in `test/accounts.test.js`, the README count and this log) was still uncommitted in the working tree. The last commit was round 33.
- **Checked:** `src/engine.js` creates the run folder with `Workspace.init()` (recursive `mkdir`, `src/workspace.js:15`) after `runJob` registers the job, so nothing depends on the removed `mkdir`.
- **Action:** ran `npm test` on the uncommitted tree (471 passing, 0 failing) and committed it as one change. No new code.
- Tests: 471 passing, 0 failing (unchanged).

**Still open (round 89 list):** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo.

## Round 37 overnight build (2026-12-03): Android Amplitude narrowed to sessions and screen views

- **Found:** the brief says to keep Amplitude to page views and sessions only. The Android setup in `android/src/com/conjure/app/ConjureApp.java` also autocaptured app lifecycle events (app open, foreground and background), and the privacy policy and `docs/play-data-safety.md` described them. The web side was already within the brief (`pageViews` and `sessions`, checked by `test/amplitude-config.test.js`).
- **Change:** Android autocapture is now `SESSIONS` and `SCREEN_VIEWS` only. Screen views are the Android counterpart of web page views, so they stay. Lifecycle events are dropped.
- **Matching text:** `public/privacy.html` (analytics list), `docs/play-data-safety.md` (Android data list), and the comments in `ConjureApp.java` and `AmplitudeConfig.java`.
- **Tests** (updated to the new set, not new): `test/amplitude-config.test.js`, `test/play-data-safety.test.js` (also checks the doc lines), `test/privacy-policy.test.js` (also checks the policy no longer names app opens or background events).
- **Judgment call to confirm:** the brief names page views, so this round reads Android screen views as page views. If William meant Android to have no analytics events beyond sessions, `SCREEN_VIEWS` is the one line to remove in `ConjureApp.java` and the matching test and text.
- **Not verified on a device:** the Amplitude Android SDK is not vendored in this build (no Gradle; `android/scripts/fetch-deps.sh` fetches it on a machine with network access), so the change is checked by the source tests only.
- Tests: 471 passing, 0 failing (unchanged count; updated assertions, no new tests).

**Still open (round 89 list):** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo.

## Round 38 overnight build (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** clean tree on `feat/conjure-build-2026-12-03` (`717a84a`); `npm test`: 471 passing, 0 failing.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path; guarded by `test/cognito-removed.test.js`.
- **Account-deletion route re-read** (`src/server.js`, `POST /api/account/delete`, around lines 653 to 673): owner and product-key callers get 403, a running build gets 409, the space is marked in `deletingSpaces` before the first await and unmarked in a `finally`, and the plan cache and cookies are cleared after the removal. No defect found.
- **Not changed, and why:** the round 89 list is unchanged (items 1 to 9). Every item still needs William's decision or work in another repo (release host, retention, AdMob IDs, Android Delete account and privacy-link placement, App Bundle and signing, `ACCESS_NETWORK_STATE`, Cumulus ID `provider` hint, untranslated locales). Nothing can be finished and verified offline without inventing a value or changing the Android layout.
- Tests: 471 passing, 0 failing (unchanged).

## Round 39 overnight build (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `4b8e8be`): 471 passing, 0 failing, no hang.
- **Brief top priority (Cognito):** still no Cognito sign-in path. `grep -ri cognito` outside `node_modules` hits only this log, `test/cognito-removed.test.js`, `test/no-committed-secrets.test.js`, and the `cognito` drop check in `test/cid.test.js`.
- **Store rules re-checked against the repo** (`STORE-LAUNCH-RULES.md`): targetSdk 35 and `allowBackup="false"` are already asserted in `test/play-data-safety.test.js`. Section 4 iOS items do not apply (no Xcode project in this repo). Section 4 Apple 4.8 does not apply (no iOS app here).
- **TODO and FIXME sweep:** the only markers are the two Android build-tool notes (`AdsConfig.java`, `AmplitudeConfig.java`) and one prompt line in `src/engine.js`. None is open code.
- **Not changed, and why:** every item left on the round 89 list needs William's decision (release host and cleartext, consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`) or work in infinitum-nexus (Cumulus ID provider hint, locales). Doing any of them now would mean inventing a value or changing the Android layout, which the brief forbids. This round adds only this entry.
- **Next step for William:** answer round 89 items 1 to 7. Item 5 (in-app Delete account on Android) and item 2 (the HRVST consent gate) are the two that block store review.
- Tests: 471 passing, 0 failing (unchanged).

## Round 40 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `1a74af0`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path; guarded by `test/cognito-removed.test.js`.
- **Sign-in screen (`STORE-LAUNCH-RULES.md` section 1):** `src/server.js` `LOGIN_PAGE` offers "Sign in with Cumulus ID" and "Create a Cumulus ID". The Google and Apple line is added only from the issuer's provider list (round 36), so nothing is hard-coded.
- **Not changed, and why:** the round 89 list is unchanged (items 1 to 9). Each item needs William's decision (release host, consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`) or work in infinitum-nexus (Cumulus ID `provider` hint, locales). Doing any of them now would mean inventing a value or changing the Android layout, which the brief forbids.
- Tests: 471 passing, 0 failing (unchanged).

## Round 41 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `1395b17`): 471 passing, 0 failing.
- **Brief top priority (Cognito):** still no Cognito, Amplify or Amazon sign-in path; guarded by `test/cognito-removed.test.js`. `grep -ri cognito` outside `node_modules` hits only this log, the guard tests and the `cognito` drop check in `test/cid.test.js`.
- **Test count in docs:** `README.md` says 471, which matches the suite.
- **Open list:** the round 89 items (1 to 9) are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus, outside this repo. MILESTONES.md items M5, M6 and M7 still need live services, credentials or AWS changes.
- **Not changed, and why:** nothing in the open list can be finished and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 42 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `917f918`): 471 passing, 0 failing, exit 0.
- **Local links in `public/`:** every `href` and `src` that starts with `/` in `index.html`, `dashboard.html`, `account-delete.html` and `privacy.html` resolves to a file in `public/`, and the page routes they point at (`/login`, `/privacy`, `/account/delete`, `/studio`, `/dashboard`) are served in `src/server.js`. No broken link found.
- **Brief top priority (Cognito):** unchanged; guarded by `test/cognito-removed.test.js`.
- **Not changed, and why:** the round 89 list is unchanged (items 1 to 9). Items 1 to 7 need William's decision, and items 8 and 9 are in infinitum-nexus. Nothing else in the repo is unfinished and checkable offline.
- Tests: 471 passing, 0 failing (unchanged).

## Round 43 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `3d837cd`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** unchanged; `grep -ri cognito` outside `node_modules` still hits only this log, the guard tests (`test/cognito-removed.test.js`, `test/no-committed-secrets.test.js`) and the `cognito` drop check in `test/cid.test.js`.
- **ACCESS_NETWORK_STATE (round 89 item 7):** still cannot be settled offline. `android/` has no Amplitude AAR (`**/*amplitude*.aar` finds nothing), and `android/scripts/fetch-deps.sh` needs network access to fetch it.
- **Not changed, and why:** the round 89 list is unchanged (items 1 to 9). Each open item needs William's decision or work in another repo, and none can be finished and verified here without inventing a value or changing the Android layout.
- Tests: 471 passing, 0 failing (unchanged).

## Round 44 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `41ea832`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** unchanged; guarded by `test/cognito-removed.test.js`.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** adding the Android Delete account or privacy link would change the Android layout, which the brief forbids. Switching to an App Bundle or a release key, and changing the release host or cleartext setting, need William's decision. Nothing else in the repo is unfinished and checkable offline.
- Tests: 471 passing, 0 failing (unchanged).

## Round 45 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `a94628b`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** unchanged. `grep -ril cognito` outside `node_modules` hits only `PROGRESS.md`, `test/cognito-removed.test.js`, `test/no-committed-secrets.test.js` (its scan list) and the `cognito` provider drop check in `test/cid.test.js`.
- **Amplitude CSP (brief hard rule):** `src/server.js` `HTML_CSP_REPORT_ONLY` adds only `https://api2.amplitude.com` and `https://api.amplitude.com` to `connect-src`, as the brief allows.
- **Round 89 list:** items 1 to 9 are unchanged. Each still needs William's decision or work in infinitum-nexus, and none can be finished and verified offline without inventing a value or changing the Android layout.
- **Not changed, and why:** no unblocked item in the repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 46 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `e61ac50`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** unchanged; `grep -ri cognito` outside `node_modules` still hits only this log, the guard tests and the `cognito` drop check in `test/cid.test.js`.
- **Milestones:** `MILESTONES.md` has no open item that can be finished offline. M5 needs the live Russia models, M6 is done, and M7 needs live services, AWS changes or a signing key.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item in the repo. Adding the Android Delete account or privacy link would change the Android layout, and the untranslated locales are generated in another repo, so neither was attempted. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 47 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `3591b6e`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** unchanged; guarded by `test/cognito-removed.test.js`.
- **Round 89 list:** items 1 to 7 still need William's decision (release host and cleartext, consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus, outside this repo.
- **Not changed, and why:** no item can be finished and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 48 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** unchanged; `test/cognito-removed.test.js` guards it.
- **Crash path re-checked:** every async route runs inside `guardRequests` (`src/guard.js`), so a throw answers 500 and does not exit the process. The round 55 `null`-body crash is covered by `readJson` and its callers.
- **Route error mapping re-checked:** the interview route maps an unknown agent (`ConjureError("No such agent")`, the same class as `PredictError`) to 400, and a non-object body reads as `undefined` fields rather than throwing. The forecast create route maps `PredictError` to 400. No defect found.
- **Still open (unchanged from round 47):** items 1 to 7 need William's decision or access outside this repo; items 8 and 9 are in infinitum-nexus.
- **Not changed, and why:** no unblocked item with a verifiable offline fix. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 50 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** unchanged; `test/cognito-removed.test.js` guards it. `grep -ril cognito` outside `node_modules` hits only this log, the two guard tests and the `cognito` drop check in `test/cid.test.js`.
- **TODO and FIXME sweep:** the only markers are the two Android build-tool notes (`AdsConfig.java`, `AmplitudeConfig.java`) and one prompt line in `src/engine.js`. Both Android notes wait on the Gradle and AdMob decisions (round 89 items 3 and 6).
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 51 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** unchanged; `test/cognito-removed.test.js` guards it.
- **Store rules re-checked:** `android/AndroidManifest.xml` has `targetSdkVersion="35"` and `minSdkVersion="24"`, and `test/play-data-safety.test.js` asserts targetSdk 35 or higher. Ads stay off, so UMP and ATT do not apply yet.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 54 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Error text sent to clients:** `src/server.js` returns `err.message` in the search route (`json(res, err.status || 502, ...)` and the stream `error` event), and `friendly()` returns the Anthropic API error text. Grepped every `throw`/`new Error` under `src/search/`: the messages are fixed wording, a status code, or a service's error field. None builds a URL or header that carries a key. The Yandex and VEIL messages are the only ones that copy upstream text, and that text is not checked here; the grep does not prove a service could not echo a key back in its error.
- **Brief top priority (Cognito):** unchanged; `test/cognito-removed.test.js` guards it.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 55 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `05ca3b9`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** unchanged; guarded by `test/cognito-removed.test.js`.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision (release host and cleartext, consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 56 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `bbab470`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed. `test/cognito-removed.test.js` scans the shipped roots for `cognito`, `amplify` and "sign in / continue with Amazon". The only remaining mentions are this log, the guard tests and the `cognito` drop check in `test/cid.test.js`.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision (release host and cleartext, consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 57 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision (release host and cleartext, consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 58 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed. `test/cognito-removed.test.js` and the `cognito` drop check in `test/cid.test.js` guard it.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** the same blockers as rounds 50 to 57. The brief's store decisions (release host, consent gate, AdMob IDs, Android Delete account placement) cannot be built without a value or a layout change that William has not approved. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 59 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. `grep -ril cognito` outside `node_modules` hits only this log, the two guard tests and the `cognito` drop check in `test/cid.test.js`.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision (release host and cleartext, consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 60 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `c8aa5eb`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it, and the `cognito` drop check in `test/cid.test.js` covers the provider list.
- **Test coverage spot-check:** the `src/` modules `llm-auth.js`, `guard.js`, `config.js`, `providers.js`, `predict/openai.js` and `geo.js` are each imported by a test file. The round 63 truthy non-object body case is still the only open note in the `res.json()` readers, and it cannot throw.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 61 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `c426600`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **HTML injection sweep of `public/dashboard.html`:** every `innerHTML` write that carries server or user text goes through `esc()` (stat cells, recent forecasts, product rows, forecast detail, search answers, the key-reveal box). The remaining unescaped interpolations are numbers from the server (`round`, `total`, `dailyLimit`) and values built by `pct`, `secs` and `when`, which return fixed strings. No defect found. The vendored i18n runtime writes translated catalog strings, which are generated, not user input.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 62 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `910b11e`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. `grep -ril cognito` outside `node_modules` still hits only this log, the guard tests and the `cognito` drop check in `test/cid.test.js`.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 63 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `e6fb722`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 64 overnight build (2026-12-03): stale race note corrected; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Stale finding corrected:** the round 26 entry above says the account-deletion race was "found, not fixed". It was fixed in rounds 27 to 29. The code now has what round 26 proposed: `deletingSpaces` in `src/server.js` is marked before the first await in `POST /api/account/delete` and cleared in a `finally`; `runJob` refuses with 409 when the space is marked or `access.isActive(who)` is false, with no await between that check and `jobs.set`. The mkdir before `runJob` was removed in round 29, so a refused request leaves no folder.
- **Test coverage checked:** `test/accounts.test.js` covers `isActive` for deleted and other accounts, a running build blocking deletion (409), and deletion clearing builds, sign-in and cookies. The `deletingSpaces` interleaving itself has no direct test; it needs a hook to hold the deletion open, so none was added.
- **Staff owner (brief: admin `william@cumuluscloud.app`):** not hard-coded, by design. Owners come from the `CID_OWNERS` environment variable (`src/cid.js` `cidConfig`); with it empty, nobody is an owner. `deploy/aws/deploy.mjs` only prints the instruction to set it. Setting `CID_OWNERS` to the owner's Cumulus ID or email is a deploy-time step for William; no code or secret was changed.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 65 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `a45a477`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** the same conclusion as rounds 59 to 64. Nothing unblocked can be built and verified offline without inventing a value (release host, AdMob IDs, retention periods), changing the Android layout (in-app Delete account, Settings/About privacy link), or touching another repo (Cumulus ID provider hint, locales). This round adds only this entry.

## Round 66 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `bc1b427`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** the same conclusion as rounds 59 to 65. Nothing unblocked can be built and verified offline without inventing a value (release host, AdMob IDs, retention periods), changing the Android layout (in-app Delete account, Settings/About privacy link), or touching another repo (Cumulus ID provider hint, locales). This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 67 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed. `test/cognito-removed.test.js` guards it; a `grep -ril cognito` outside `node_modules` hits only the guard tests, the `cognito` drop check in `test/cid.test.js` and this log.
- **Store rules re-checked against the code:** the `/login` page names only the providers `socialProviders()` returns (`src/cid.js`), with "Create a Cumulus ID" next to "Sign in with Cumulus ID". `/account/delete` and the privacy page are served and linked from Settings/About (`test/delete-account-link.test.js`, `test/privacy-link.test.js`). Apple 4.8 does not apply here, because the repo has no iOS target.
- **Still open (round 89 list):** items 1 to 7 need William's decision or access outside this repo. Item 5 (Android in-app Delete account and Settings/About placement) would change the Android layout, which the brief forbids without approval. Item 8 is the Cumulus ID `provider` hint in infinitum-nexus; item 9 is the locales, generated in another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 68 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `328149b`): 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** the same conclusion as rounds 59 to 67. Nothing unblocked can be built and verified offline without inventing a value (release host, AdMob IDs, retention periods), changing the Android layout (in-app Delete account, Settings/About privacy link), or touching another repo (Cumulus ID provider hint, locales). This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 69 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Amplitude and CSP re-checked:** `src/server.js` `HTML_CSP_REPORT_ONLY` adds only `https://api2.amplitude.com` and `https://api.amplitude.com` to `connect-src`, as the brief allows.
- **TODO and FIXME sweep:** the only markers are the two Android build-tool notes (`AdsConfig.java`, `AmplitudeConfig.java`), one prompt line in `src/engine.js`, and fixtures in `test/`. None is open code.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** the same conclusion as rounds 59 to 68. Nothing unblocked can be built and verified offline without inventing a value (release host, AdMob IDs, retention periods), changing the Android layout (in-app Delete account, Settings/About privacy link), or touching another repo (Cumulus ID provider hint, locales). This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 70 overnight build, rerun (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed. `grep -ril cognito` outside `node_modules` hits only this log, the guard tests (`test/cognito-removed.test.js`, `test/no-committed-secrets.test.js`) and the `cognito` drop check in `test/cid.test.js`.
- **Checked against `STORE-LAUNCH-RULES.md`:** targetSdk 35 and minSdk 24 are in `android/AndroidManifest.xml`, and `test/play-data-safety.test.js` asserts them. The Amplitude web and Android configs are asserted in tests. The round 89 list (items 1 to 9) is unchanged.
- **Not changed, and why:** every open item still needs William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and privacy-link placement, App Bundle and signing, `ACCESS_NETWORK_STATE`) or work in infinitum-nexus (Cumulus ID `provider` hint, the eight locales). None can be finished and verified offline without inventing a value or changing the Android layout, which the brief forbids. This run adds only this entry.

## Round 71 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 471 passing, 0 failing, 59 suites, exit 0.
- **Brief context:** `BRIEF-conjure-12h.md` and `STORE-LAUNCH-RULES.md` were read. Their section 0 (Cognito) is recorded as done in earlier rounds and guarded by `test/cognito-removed.test.js`.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and privacy-link placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 471 passing, 0 failing (unchanged).

## Round 72 overnight build (2026-12-03): fix: the Android cleartext guard matched hostnames that only start with a local name

- **Finding:** the round 91 guard in `android/build.sh` used prefix patterns (`http://localhost*`, `http://127.0.0.1*`, `http://10.*`, `http://192.168.*`). A store build pointed at `http://localhost.example.com/`, `http://10.evil.example/` or `http://127.0.0.1.nip.io/` passed the guard as if it were a local test server, so plain http could reach a public host.
- **Fix** (`android/build.sh`, guard only): the host is taken as the text before any port, path, query or fragment, and it must equal `localhost` or `127.0.0.1`, or be a dotted-number `10.x` or `192.168.x` address. `CONJURE_ALLOW_CLEARTEXT=1` and the https path are unchanged.
- **Test** (`test/android-build-guard.test.js`, 1 new): six lookalike or userinfo hosts (`localhost.example.com`, `localhost@example.com`, `127.0.0.1.nip.io`, `10.evil.example`, `192.168.evil.example:4317`, `10.0.0.1.example.com`) are refused with status 1. The new test fails on the old prefix patterns. The existing localhost, LAN and https tests still pass.
- **Not changed:** the release host, `usesCleartextTraffic` and the `config.xml` `localhost:4317` value (still William's decision, round 89 item 1).
- Tests: 472 passing, 0 failing (was 471; 1 new). README test count updated to 472.

## Round 73 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `da7cd21`): 472 passing, 0 failing, 59 suites.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Malformed-input sweep (read, not run):**
  - `decodeURIComponent` is used in two places. The cookie parser (`src/server.js` `cookies`) wraps it in a try. The preview route (`src/server.js`, the `preview` handler) wraps it in a try and answers 400 "bad path". Neither can throw a 500 on a bad `%` sequence.
  - Every `JSON.parse` of a file on disk in `src/` is either inside a try (`access.js`, `settings.js`, `cli.js`, `server.js` run listing, `predict/service.js`, `verify.js`, `engine.js` manifest read) or on request input that is already guarded (`body.js`, `cid.js` sealed token, `server.js` signed ticket). `access.js` spreads the parsed value, so a file holding `null` loads as empty data.
- **Found, not changed (low value):** `src/engine.js` `refine` reads `manifest.history` and `manifest.intent` inside its run-level try. If a folder's `conjure.json` holds the JSON value `null` (only a hand-edited or damaged file can do that), the run fails with a raw "Cannot read properties of null" message. The process does not crash and no other user is affected, so it was left alone rather than adding a guard with no real input behind it.
- **Still open, unchanged from round 72:** every item needs a decision from William or access outside this repo: the release host and `usesCleartextTraffic`; the HRVST consent gate; the AdMob IDs; retention periods; the native Android Delete account and Settings/About privacy control; the App Bundle and signing; `ACCESS_NETWORK_STATE`; the Cumulus ID `provider` hint and direct Google and Apple buttons (infinitum-nexus); the enforcing CSP and the `id.cumuluscloud.app/id/bar.js` check; and the eight untranslated locales (`scripts/translate.ts` in infinitum-nexus).
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 472 passing, 0 failing (unchanged).

## Round 74 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 472 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed. `test/cognito-removed.test.js` guards it, and the `cognito` drop check in `test/cid.test.js` covers the provider list.
- **Unfinished-marker sweep (`src/`, `client/`, `public/`, `android/src`, `android/res`, `scripts/`, `deploy/`):** no stubs or open TODOs in shipped code. The only TODO-style notes are the two Android build-tool comments (`AdsConfig.java`, `AmplitudeConfig.java`), which describe the Gradle-free build and are not open work. The "placeholder" hits are HTML `placeholder` attributes and a checksum constant in `deploy/aws/deploy.mjs`.
- **Client SDK (`client/conjure.mjs`, `client/conjure.d.mts`):** the exported functions and the `ConjureClient` methods match between the implementation and the declaration file, and the README setup example uses only exported names.
- **Refine on a damaged manifest (`src/engine.js` `refine`):** a `conjure.json` holding `null` still reaches `manifest.intent` inside the try. It emits an `error` event and rethrows, so the run fails cleanly with a raw "Cannot read properties of null" message. Round 73 judged this low value, and this round agrees, so no guard was added.
- **Round 89 list:** items 1 to 9 are unchanged. Items 1 to 7 need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** nothing unblocked can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 472 passing, 0 failing (unchanged).

## Round 75 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 472 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Request-path review (read, not run):**
  - `src/body.js` `readJson`: the byte limit counts the raw bytes, decoding happens once, and a bare `null` body is refused, so no route reads fields off `null`.
  - `src/guard.js` `clientIp` trusts `X-Forwarded-For` only when the socket is loopback, so a remote client cannot pick its own address for the guessing lockout. `GuessGuard` locks after 10 failures, and the map is pruned under a flood.
  - `src/server.js` gate order: the sign-in check runs before the POST origin and content-type checks; `/api/account/delete`, `/api/cancel` and `/api/download` each confine their input to the caller's own space (admins may name another space only through `?space=` on download); `/api/cancel?id=` refuses another account's run unless the caller is an admin.
  - Preview server (`src/server.js`, `preview`): `confined()` is applied to the resolved path, the space prefix is checked, and `conjure.json` and `transcript.jsonl` are refused at every depth that matters.
- **Found, not changed (low value):** `GET /logout` signs out when `Sec-Fetch-Site` is `same-origin`. Only same-origin pages can send that header, so another site cannot use it to sign people out. Left as is.
- **Still open, unchanged from round 89:** the release host and cleartext traffic; the HRVST consent gate; the AdMob IDs; retention periods; the native Android Delete account and Settings/About privacy control; the App Bundle and signing; `ACCESS_NETWORK_STATE`; the Cumulus ID `provider` hint and direct Google and Apple buttons (infinitum-nexus); the eight untranslated locales (`scripts/translate.ts` in infinitum-nexus).
- **Not changed, and why:** none of the open items can be finished and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 472 passing, 0 failing (unchanged).

## Round 76 overnight build (2026-12-03): privacy policy link on the signed-out sign-in page

- **Finding:** `STORE-LAUNCH-RULES.md` section 3 says every app links its privacy policy inside the app and on its store listing. The signed-in pages (`public/index.html`, `public/account-delete.html`) link `/privacy`, but the signed-out sign-in page (`LOGIN_PAGE` in `src/server.js`, the first screen a store reviewer sees) did not.
- **Fix** (`src/server.js`, `LOGIN_PAGE` only): the footer now reads "Conjure™ · Infinitum Corporation · Privacy policy", with the link to `/privacy`. One CSS rule, `footer a{color:inherit}`, keeps the link in the footer's existing colour. No layout, branding or sign-in logic changed.
- **Test** (`test/server.test.js`, 1 new): the `/login` page links `/privacy`, and `/privacy` answers 200 without a session.
- **Not changed:** the sign-in screen already names only the providers the issuer offers (`socialProviders`), so the Google/Apple wording is unchanged. The round 89 items (release host and cleartext, HRVST consent gate, AdMob IDs, retention, native Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`, Cumulus ID `provider` hint, locales) still need William's decision or work in another repo.
- Tests: 473 passing, 0 failing (was 472; 1 new). README test count updated to 473.

## Round 77 overnight build (2026-12-03): sweep for the next item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `c194bed`): 473 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Open list:** the round 89 items (1 to 9) are unchanged. Items 1 to 7 need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus.
- **Not changed, and why:** the one code item left open by earlier rounds (a `conjure.json` holding JSON `null` gives a raw error in `refine`, rounds 73 and 74) is a low-value message change with no real input behind it, so it was not touched. Nothing else unblocked can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 473 passing, 0 failing (unchanged).

## Round 78 overnight build (2026-12-03): fix: refine on a non-object conjure.json gave a raw TypeError

- **Bug** (`src/engine.js` `refine`): a `conjure.json` that parses but is not an object (the JSON `null`, a number, a string or an array) passed the missing-file check, then `manifest.intent` threw a raw TypeError ("Cannot read properties of null"), which the UI showed as-is. This is the same class of fault as rounds 55, 62 and 63, and it was the open item from rounds 73 and 74.
- **Fix:** a parse failure and a non-object manifest now both raise the same `ConjureError` as a missing file ("no conjure.json in ...; refine works on folders Conjure created"). No other code changed.
- **Test** (`test/conjure.test.js`, 1 new): `refine` refuses `null`, `42`, `"text"`, `[]` and unparseable text with a `ConjureError` naming conjure.json.
- **Not changed:** the list and preview routes in `src/cli.js` and `src/server.js` already skip a bad `conjure.json` inside a try block, so they were not touched.
- Tests: 474 passing, 0 failing (was 473; 1 new). README test count updated to 474.

## Round 79 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (after `8e31028`): 474 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed. `test/cognito-removed.test.js` guards it; `test/cid.test.js` covers the provider drop.
- **Store checks re-read:** `targetSdkVersion` is 35 (`android/AndroidManifest.xml`); the signed-out sign-in page links `/privacy` (round 76); the CSP in `src/server.js` (`HTML_CSP_REPORT_ONLY`) allows only this origin and the two Amplitude hosts in `connect-src`.
- **Still open, unchanged from round 89:** items 1 to 7 need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 474 passing, 0 failing (unchanged).

## Round 80 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree, branch confirmed): 474 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Checked, no change needed:** the sign-in redirect URI (`src/server.js` `publicHost` and `redirectUri`). `X-Forwarded-Host` is used only when it is listed in `CONJURE_FRONT_HOSTS`; otherwise the `Host` header is used, and the flow's pending cookie is bound to that request, so a forged host only affects the sender's own sign-in.
- **No iOS project in this repo:** there is no `.xcodeproj`, `Info.plist` or `PrivacyInfo.xcprivacy`, so the section 3 and 4 iOS items do not apply here.
- **Still open, unchanged from round 89:** items 1 to 7 need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 474 passing, 0 failing (unchanged).

## Round 81 overnight build (2026-12-03): fix: `conjure list` stopped on a non-number cost

- **Bug:** `src/cli.js` `list` formatted every manifest's cost with `m.costUsd.toFixed(4)` whenever `costUsd` was not `null`. Conjure always writes a number, but a hand-edited `conjure.json` with `"costUsd": "0.5"` made `toFixed` throw outside the per-folder `try`, so the whole list crashed with a TypeError and no deliverable was shown.
- **Reproduced first:** a new test in `test/cli.test.js` (`a hand-edited cost that is not a number ...`) failed with `m.costUsd.toFixed is not a function`.
- **Fix:** the cost is shown only when `typeof m.costUsd === "number"`. Other rows are unchanged, and a row with a bad cost still lists its intent and marks.
- README test line updated to 475.
- Tests: 475 passing, 0 failing (was 474; 1 new).
- Open items unchanged from round 80: they still need William's decisions or services outside this clone.

## Round 82 overnight build (2026-12-03): sweep of `conjure list` against hand-edited manifests; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 475 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Checked by reading `src/cli.js` `list` (lines 81 to 103), after the round 81 fix:**
  - The manifest read, `history` and `createdAt` lookup, and `JSON.parse` sit inside the per-folder `try`, so `null`, a number or a bad `history` skip that folder instead of stopping the list.
  - The remaining fields are only read or printed: `m.verification?.ok`, `m.provider`, `m.intent` (template strings, no method calls), and `m.history.length` behind a truthy check. A non-string `at` only goes through `String()`, and an invalid date prints "Invalid Date" without throwing.
  - No other crash path found, so nothing was changed.
- **Open items unchanged from round 89:** items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- Tests: 475 passing, 0 failing (unchanged).

## Round 83 rerun (2026-12-03): sweep for an unblocked store item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `33da038`): 475 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed. No `cognito`, `amplify` or Amazon sign-in string outside the guard tests (`test/cognito-removed.test.js`).
- **Store rules checked against the code:** the sign-in screen names Google and Apple only when the issuer lists them, and offers Sign in with Cumulus ID and Create a Cumulus ID; the deletion route and page, the `/privacy` link on sign-in and the Conjure footer, `allowBackup=false`, and `targetSdkVersion` 35 are in place.
- **Still open, all needing a decision or access outside this clone:** the release host and manifest cleartext (item 1); the HRVST consent gate (item 2); the AdMob production IDs versus the store rule to keep test IDs until they are supplied (item 3, flagged, not changed); retention periods (item 4); the native Android Delete account and Settings/About placement (item 5); the App Bundle and signing (item 6); `ACCESS_NETWORK_STATE` (item 7); the Cumulus ID `provider` hint (item 8, infinitum-nexus); the eight untranslated locales (item 9).
- **Not changed, and why:** none of the open items can be built and verified offline without inventing a value, changing the Android layout, or touching another repo. This round adds only this entry.
- Tests: 475 passing, 0 failing (unchanged).

## Round 84 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 475 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Checked by reading, no bug found:**
  - `src/cli.js` `stats()` (used for generate and refine results): `u` and `durationMs` always come from `finishStats` in `src/engine.js`, which sets `usage` and `durationMs` on every run, so the unguarded `u.input_tokens` cannot be undefined from engine output.
  - `toFixed` and `localeCompare` call sites in `src/`: each receives a number or a `String(...)` value, or is behind a `typeof` check (the round 81 case).
- **Open items unchanged from round 89:** items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus or another repo.
- Tests: 475 passing, 0 failing (unchanged).

## Overnight build run (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 475 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed. `grep -ril cognito` outside `node_modules` hits only this log, the guard tests (`test/cognito-removed.test.js`, `test/no-committed-secrets.test.js`) and the `cognito` drop check in `test/cid.test.js`. No `COGNITO_*` setting, Amplify or Cognito SDK dependency, or Amazon sign-in button remains.
- **Checked, no change needed:** the HTML CSP is still report-only by design (`HTML_CSP_REPORT_ONLY` in `src/server.js`, with the two Amplitude hosts in `connect-src`). Enforcing it needs the inline-script decision noted in the code, so it was not switched on.
- **Open items, unchanged from round 89:** items 1 to 7 need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no open item can be finished and verified offline without inventing a value, changing the Android layout, or touching another repo. This run adds only this entry.
- Tests: 475 passing, 0 failing (unchanged).

## Round 2 overnight build (2026-12-03): sweep for an unblocked store item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree at `310f8d4`): 475 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Sign-in providers (`STORE-LAUNCH-RULES.md` section 1):** `/login` names Google and Apple only from `socialProviders()` (`src/cid.js`, a live `GET <issuer>/api/auth/providers`, empty on any failure). Nothing is hard-coded, so this matches the rule. The direct Google and Apple buttons still wait for the Cumulus ID `provider` hint (round 89 item 8, infinitum-nexus).
- **AdMob application ID in the manifest (`android/AndroidManifest.xml`):** left as it is. `test/play-data-safety.test.js` asserts that it is both declared and disclosed in `docs/play-data-safety.md`, so removing it would reverse a documented decision. It is round 89 item 3, which William decides.
- **Not changed, and why:** the remaining store items are the round 89 list (items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus). The one code-level item still open, the native Android Delete account and Settings/About link, needs a layout change, which the brief forbids. This round adds only this entry.
- Tests: 475 passing, 0 failing (unchanged).

## Round 3 overnight build (2026-12-03): sweep for an unblocked item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 475 passing, 0 failing, 59 suites, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Checked against the round 89 list:** items 1 to 7 still need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no open item can be finished and verified offline without inventing a value, changing the Android layout, or touching another repo. This run adds only this entry.
- Tests: 475 passing, 0 failing (unchanged).

## Round 4 overnight build (2026-12-03): fix: client SDK had no per-request timeout, so a hung request stalled `wait()` forever

- **Brief top priority (Cognito):** still removed (`test/cognito-removed.test.js` guards it). The store items on the round 89 list still need William's decisions or work in another repo, so none was taken.
- **Bug** (`client/conjure.mjs` `createConjure`): `timeoutMs` only bounded the poll loop in `wait()`, which checks its deadline between polls. A single `fetch` with no timeout or signal could hang indefinitely, so `wait()` and `predict()` never reached the 504. The same gap applied to `start`, `get` and every other call. This SDK is copied into products, so the hang reaches them too.
- **Fix:** each HTTP exchange now has its own limit, `requestTimeoutMs` (default 30 s, new option). On timeout it aborts the fetch and rejects with a `ConjureApiError` (status 504, "Conjure API did not answer within N ms"), even when `fetch` ignores its signal (it is raced). A caller's `AbortSignal` still reaches the request and keeps its own reason. `timeoutMs` and `wait()` are unchanged. `client/conjure.d.mts` declares the new option.
- **Tests** (`test/client-sdk.test.js`, 4 new): a fetch that never answers gives a 504 after the limit; `wait()` ends on one stuck poll; the timeout aborts the fetch's signal; a caller's abort is not turned into a timeout.
- **Not changed:** `CONJURE_CLIENT_VERSION` stays `1.0.0` (products sync the copy from this file, so a version bump is a release call). The `timeoutMs` default of 300 s for `wait()` is unchanged.
- README test line updated to 479.
- Tests: 479 passing, 0 failing (was 475; 4 new).

## Round 5 overnight build (2026-12-03): fix: a caller's signal switched off the time limit on search and model calls

- **Bug:** three outbound calls used `signal ?? AbortSignal.timeout(n)`. When the caller passed a signal (the server's run and search controllers always do), the time limit was dropped and only the caller's abort could end the request. A hung Yandex Search, VEIL Search or open-weights model server would stall the run or search until someone cancelled it by hand. The same class of bug as round 4's client SDK fix, but on the server.
  - `src/search/yandex.js` (`yandexSearch`), `src/search/veil.js` (`veilSearch`), `src/providers.js` (`OpenWeightsProvider.turn`).
- **Fix:** new `src/timeout-signal.js` `boundedSignal(ms, signal)`, which fires on the caller's abort or on the time limit, whichever comes first. The three calls use it. `yandexSearch` and `veilSearch` take a `timeoutMs` option (default 15 s, unchanged), so tests can run fast. The open-weights limit is still `timeoutMs` on the provider (default 10 min).
- `src/search/crawl.js` already combined the two signals with `AbortSignal.any`, so it was not affected.
- **Tests:** `test/timeout-signal.test.js` (3 tests: the limit alone, a caller signal that never aborts, a caller's abort with its reason). `test/bounded-requests.test.js` (3 tests, each with a fetch that never answers and a caller signal that never aborts: a hung model call ends on its limit; a hung Yandex call falls back to VEIL, which answers; a hung VEIL call ends on its limit). A hung call with the old code would have waited with no end, so these tests carry no separate timeout guard; a hang would show as a stalled test run, not a clean failure.
- README test line updated to 485.
- Tests: 485 passing, 0 failing (was 479; 6 new).
- **Not changed:** the Claude path (`ClaudeProvider`) uses the SDK's own `timeout` option, which is already a time limit, so it was not touched.
- **Still open:** the items from round 89 are unchanged (William's decisions, or work in another repo).

## Round 6 (2026-12-03): fix: Stop on a prediction run waited for the model server

- **Baseline:** `npm test` on the branch (`397e288`): 485 passing, 0 failing.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The store items on the round 89 list still need William's decisions or work in another repo, so none was taken.
- **Bug** (`src/predict/service.js`, `src/predict/openai.js`): a prediction run's Stop (`PredictionService.cancel`) aborts the run's controller, but the model calls never received that signal. The open-weights path used only its own 10-minute limit, and the Claude path used a bare `fetch`. The run checks for Stop only between steps, so a Stop during a simulation step waited for every model call in that step, up to 10 minutes each, before the run ended.
- **Fix:**
  - `modelSetup` takes the run's `signal`. Each `complete` call and the report's fetch receive it (`withSignal`, `withFetchSignal`). The vendored engine (`src/predict/vendor/conjure.ts`) is unchanged; the wrapper adds the signal from outside.
  - `run()` creates the controller before the model setup, so the setup gets the same signal Stop aborts.
  - `src/predict/openai.js` `chat()` takes the caller's signal and uses `boundedSignal` (`src/timeout-signal.js`), so the 10-minute limit still applies alongside Stop.
- **Test** (`test/predict-cancel.test.js`, 1 new): a local server takes the model request and never answers. Stop must end the run as `cancelled` within 3 seconds. It failed on the old code (the run was still `running`) and passes now.
- **Not changed:** `claudeComplete` in the vendored engine still builds its request without a time limit of its own, so the Claude path is now cancellable but not time-bounded. That was already the case before this round. The vendored file is a copy of Nexus, so changing it belongs in that repo.
- **Still open (round 89 list):** items 1 to 9 are unchanged.
- README test line updated to 486.
- Tests: 486 passing, 0 failing (was 485; 1 new).

## Round 7 overnight build (2026-12-03): fix: a non-JSON 200 from the model server gave a raw SyntaxError

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (`8c07934`): 486 passing, 0 failing, 60 suites, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The store items on the round 89 list still need William's decisions or work in another repo, so none was taken.
- **Bug:** three model-server call sites read a 200 response with a bare `res.json()`: `openaiComplete` and `openaiAsAnthropicFetch` (`src/predict/openai.js`) and `OpenWeightsProvider.turn` (`src/providers.js`). A gateway page or a cut-off body with status 200 threw `SyntaxError: Unexpected token '<' ... is not valid JSON`, which reached the run's error message as-is. The same class as rounds 55, 62 and 63.
- **Reproduced first:** two new tests failed with that SyntaxError on the old code.
- **Fix:** each of the three reads is now `res.json().catch(() => null)`. The existing null check on the next line then gives the plain "The model server answered with no completion." message, the same one a `null` answer already gets. No other code changed.
- **Tests:** `test/openai.test.js` (1 new: both openai entry points), `test/open-weights.test.js` (1 new: `OpenWeightsProvider.turn`).
- **Swept, no change needed:** every outbound `fetch` in `src/` now has a time limit or a caller signal (rounds 4, 5 and 6); the `JSON.parse` calls on stored or request data sit inside try blocks or behind a null check (`readJson` refuses a bare `null`).
- **Not changed:** the vendored `src/predict/vendor/` files are a copy of Nexus, so their `res.json()` calls belong in that repo.
- **Still open (round 89 list):** unchanged. Items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus.
- README test line updated to 488.
- Tests: 488 passing, 0 failing (was 486; 2 new).

## Round 10 overnight build (2026-12-03): fix: `wait()` left one abort listener per poll on the caller's signal

- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items still need William's decisions or work in another repo, so none was taken.
- **Bug** (`client/conjure.mjs` `sleep`, used by `wait()`): each poll added an `abort` listener to the caller's signal and removed it only if the signal fired. A `wait()` that polled 24 times left 24 listeners on the caller's signal (checked with `events.getEventListeners`), so a long-lived signal (for example a server's shutdown controller) grew with every forecast it waited on.
- **Fix:** `sleep` removes its listener when the timer fires, and rejects at once if the signal is already aborted (the abort-before-start case had no check before).
- **Tests** (`test/client-sdk.test.js`, 2 new): after 25 polls the caller's signal has no abort listeners left (fails on the old code: 24 left); a signal aborted before `wait()` starts rejects with its own reason.
- README test line updated to 490.
- **Swept, no change needed:** `exchange`, `call`, `handleMention` and the route handlers in the same file; no other unbounded listener pattern found in `client/`.
- **Still open (round 89 list):** items 1 to 9 unchanged.
- Tests: 490 passing, 0 failing (was 488; 2 new).

## Round 11 overnight build (2026-12-03): fix: "Sign in to Conjure" on the deletion page could not return to it

- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it.
- **Bug** (`src/server.js` `handleLogin`, `public/account-delete.html`): the sign-in helper in `src/cid.js` already seals a `next` path and returns it after the callback, with the open-redirect guard (`safeNext`). The server never used it: `/auth/cid/start` always passed no `next`, and the callback always redirected to `/`. So a reviewer or user who signed in from the deletion page landed in the app and had to find the page again. The page's link also went to `/login`, which does not carry a return path.
- **Fix:**
  - `/auth/cid/start` takes `?next=` and passes it to `startSignIn` (which keeps it only for same-site paths).
  - The callback redirects to the sealed `next` (default `/`). Nothing else in the sign-in flow changed.
  - The deletion page's "Sign in to Conjure" link is `/auth/cid/start?next=%2Faccount%2Fdelete`. Its text and layout are unchanged.
- **Test** (`test/accounts.test.js`, 1 new in "deleting an account"): the deletion page's link returns to `/account/delete` after the fake issuer's callback; an outside `next` (`https://evil.example/`) falls back to `/`.
- **Not changed:** the `/login` page (no visible change). The eight untranslated locales and the round 89 items 1 to 7 are unchanged; they need William's decisions.
- Tests: 491 passing, 0 failing (was 490; 1 new). README test line updated to 491.

## Round 12 overnight build (2026-12-03): fix: a bad env value stopped prediction runs or aborted every model call

- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items are unchanged and still need William's decisions or work in another repo.
- **Bugs** (env values read without a check):
  - `CONJURE_PREDICT_CONCURRENCY=two` (or any non-number) gave a queue concurrency of NaN in `src/predict/service.js`. `running < NaN` is never true, so queued prediction runs never started.
  - `CONJURE_LLM_TIMEOUT_MS=10m` (or `0`) in `src/predict/openai.js` gave `AbortSignal.timeout(NaN)` / `(0)`, which fires at once, so every open-weights model call aborted immediately.
- **Fix:** `limitFromEnv(value, fallback)` in `src/timeout-signal.js` keeps a positive whole number and falls back to the default otherwise. Both call sites use it. Good values behave as before.
- **Tests** (`test/timeout-signal-env.test.js`, new, 3 tests): the helper's accepted and refused values; a bad `CONJURE_LLM_TIMEOUT_MS` (fresh module load) still completes a model call; a bad `CONJURE_PREDICT_CONCURRENCY` falls back to 2 and a good one is read.
- **Confirmed before the fix:** the new test file failed to load with the helper missing; the old constructor and timeout expressions produce NaN and zero as described above.
- **Not changed:** other env numbers (`PORT`, `CONJURE_MOCK_DELAY`, `CONJURE_MAX_JOBS`) already fall back or fail loudly. The `Math.max(1, concurrency)` path with a fractional explicit argument is left as it was.
- Tests: 494 passing, 0 failing (was 491; 3 new). README test line updated to 494.

## Round 13 overnight build (2026-12-03): fix: one bad server-sent frame ended the run or prediction display

- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items are unchanged and still need William's decisions or work in another repo.
- **Bug** (`public/index.html` `run`, `public/dashboard.html` answer stream and prediction feed): each server-sent frame was parsed with a bare `JSON.parse`. A frame that was not JSON threw out of the read loop, so the rest of the run's or answer's events were never shown. The run itself went on server-side, so the page showed a raw SyntaxError and stopped following it.
- **Fix:** each parse is guarded. A bad frame is skipped (`continue` in the two read loops, `return` in the prediction feed's handler); the next frame or update still draws. No markup, style or layout changed.
- **Tests** (`test/stream-frames.test.js`, new, 4 tests): the three guarded parses are present and the bare forms are gone; every inline script on both pages compiles (`vm.Script`), so a syntax slip in page code fails the suite.
- **Not changed:** the server always writes valid JSON in these frames, so this guards against a truncated or corrupt frame, not a known live fault.
- **Still open (round 89 list):** items 1 to 7 need William's decision; items 8 and 9 are in infinitum-nexus. Android `usesCleartextTraffic="true"` and `allowBackup` stay as documented.
- README test line updated to 498.
- Tests: 498 passing, 0 failing (was 494; 4 new).

## Round 14 overnight build (2026-12-03): fix: a corrupt access store loaded as empty and was then overwritten

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 498 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items are unchanged and still need William's decisions or work in another repo.
- **Bug** (`src/access.js` `AccessStore.load`): every read or parse error was swallowed, so a cut-off or hand-edited `access.json` left the store empty. The next `save()` (any sign-in, plan change, product key or build count) then replaced the file, dropping every account, product key and count in it. The server also started with no error.
- **Fix:** a missing file (`ENOENT`) or an empty file still starts an empty store. Any other read error is rethrown. A file that does not parse throws `"<file> is not valid JSON; fix or restore it before starting the server"`, and nothing is written. Valid files load as before.
- **Test** (`test/access.test.js`, 2 new in "loading the store"): a missing or empty file starts empty; a corrupt file rejects the load and its bytes are unchanged. The corrupt-file test failed on the old code ("Missing expected rejection") and passes now.
- **Effect for operators:** a corrupt `access.json` now stops the server at start with that message. Restore the file from a copy, or move it aside to start with an empty store.
- **Not changed:** the same swallow-and-continue pattern in `src/predict/service.js` `load()` (a bad run record is skipped, and that run is not shown) and in `server.js` `history()`. Both only lose a single record from a list, never the whole store, so they are left as they were.
- README test line updated to 500.
- Tests: 500 passing, 0 failing (was 498; 2 new).

## Round 15 overnight build (2026-12-03): fix: concurrent sign-ins and saves failed with ENOENT

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 500 passing, 0 failing.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items are unchanged and still need William's decisions or work in another repo.
- **Bug** (`src/access.js` `AccessStore.save`): every save wrote to the same temp path (`access.json.<pid>.tmp`) and nothing queued saves. Each sign-in and build-count change saves the whole store, so two requests at once shared the temp file. The first rename moved it away and the second failed with `ENOENT`. Reproduced first: 39 of 40 simultaneous `userByCid` sign-ins rejected. A `save()` that failed in `userByCid` surfaced as a failed sign-in, and the mixed bytes of two writes could leave `access.json` unparseable, which round 14 now refuses at startup.
- **Fix:**
  - `save()` queues behind the previous save; `writeStore()` does the write and each queued save stringifies the store when it runs, so the file holds the newest state.
  - The temp name adds a random UUID, so no two writes can share a path. A failed write removes its temp file.
- **Test** (`test/access.test.js`, 1 new in "concurrent saves"): 40 simultaneous sign-ins all succeed and all 40 accounts are on disk after reloading. It failed on the old code (39 `ENOENT` rejections) and passes now.
- **Not changed, same pattern:** `src/settings.js` `save()` (`settings.json.<pid>.tmp`, no queue) and `src/predict/service.js` `save(rec)` (`<id>.json.<pid>.tmp`, no queue). Neither was reproduced; both are only written by one call at a time in the current code paths, so they were left alone for this round.
- README test line updated to 501.
- Tests: 501 passing, 0 failing (was 500; 1 new).

## Round 16 overnight build (2026-12-03): fix: overlapping saves of one prediction record failed with ENOENT

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 501 passing, 0 failing.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items are unchanged and still need William's decisions or work in another repo.
- **Bug** (`src/predict/service.js` `save`): every save of a run record wrote to the same temp path (`<id>.json.<pid>.tmp`) with no queue, the same pattern round 15 fixed for the access store. Two saves of one record at once shared that file, and the second rename failed with `ENOENT`. This can happen when two interview answers (`ask`) finish together, or when a run's final save overlaps a late save. The interview answer was then reported as failed even though the model had answered.
  - Reproduced first: 40 overlapping saves of one record gave 39 `ENOENT` rejections on the old code.

## Round 17 overnight build (2026-12-03): fix: overlapping geo-routing saves failed with ENOENT

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 503 passing, 0 failing.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items are unchanged and still need William's decisions or work in another repo.
- **Bug** (`src/settings.js` `save`): the same pattern rounds 15 and 16 fixed in the access store and prediction records. Every save wrote to `settings.json.<pid>.tmp` with no queue, so two geo-routing toggles at once shared the temp file and the second rename failed with `ENOENT`. Round 16 listed this as the one remaining case.
  - Reproduced first: 40 overlapping `setGeoRouting` calls gave 39 failures on the old code.
- **Fix:**
  - `save()` queues behind the previous save (`this.writing`). The write runs `writeFile()`, which reads the setting when it runs, so the file holds the newest value.
  - The temp name adds a random UUID, and a failed write removes its temp file.
- **Tests** (`test/settings.test.js`, 2 new): 40 overlapping toggles all succeed, the file holds the last value and no `.tmp` is left (this failed on the old code with 39 rejections); a failed save (a directory at the file's path) rejects, leaves no temp file, and the next save works.
- **Checked:** `src/` has no other shared temp path. The only `.tmp` names are the UUID ones in `src/access.js`, `src/predict/service.js` and `src/settings.js`.
- README test line updated to 505.
- Tests: 505 passing, 0 failing (was 503; 2 new).
- **Fix:**
  - `save()` queues behind the previous save of any record (`this.writing`). Each queued write stringifies the record when it runs, so the file holds the newest state.
  - The temp name adds a random UUID, and a failed write removes its temp file.
- **Test** (`test/predict-save.test.js`, new, 2 tests): 40 overlapping saves all succeed and the file holds the newest value with no `.tmp` left; a save that fails (BigInt in the record) rejects, leaves no temp file, and the next save works.
- **Not changed, same pattern:** `src/settings.js` `save()` (`settings.json.<pid>.tmp`, no queue). Two geo-routing toggles at once could hit the same race. It is one call per toggle in the UI, so it was left for a later round; the same fix applies.
- README test line updated to 503.
- Tests: 503 passing, 0 failing (was 501; 2 new).

## Round 18 overnight build (2026-12-03): a corrupt prediction run record is logged, not dropped silently

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 505 passing, 0 failing.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items (1 to 9) are unchanged and still need William's decisions or work in another repo, so none was taken.
- **Bug** (`src/predict/service.js` `load`): a run record that is not valid JSON (for example a file cut off by a crash mid-write) was skipped with an empty `catch`. The run then vanished from the prediction list with no log line, so the loss could not be seen. Round 17 noted this and left it as it was; this round makes it visible.
- **Fix:** the skipped file name is kept in `service.skipped` and a `console.warn` names it. The file itself is not touched, and valid records load as before.
- **Test** (`test/predict-save.test.js`, 1 new): a valid record and a truncated one are written to a temp dir; the valid one loads, the truncated one is not shown, is listed in `skipped`, produces exactly one warning naming it, and its bytes are unchanged.
- **Not changed:** the same empty `catch` in `src/server.js` `history()` and `src/cli.js` `list` (both only skip one row of a list, and the CLI is a local tool).
- README test line updated to 506.
- Tests: 506 passing, 0 failing (was 505; 1 new).

## Round 19 overnight build (2026-12-03): fix: a build with an unreadable conjure.json vanished from history with no log line

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03`: 506 passing, 0 failing.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items (1 to 9) still need William's decisions or work in another repo, so none was taken.
- **Bug** (`src/server.js` `history()` and `src/cli.js` `list`): the same empty `catch` round 18 named as the remaining case. A deliverable whose `conjure.json` was cut off by a crash, or hand-broken, was skipped with no log line, so it disappeared from the history list and the CLI list.
- **Fix:**
  - A folder with no `conjure.json` is still skipped silently, since it is not a build.
  - A `conjure.json` that exists but will not parse is left out as before, and the log names the file. The server logs it once per file, because the history list is polled. The CLI logs it on stderr.
  - The file itself is not touched.
- **Tests** (`test/cli.test.js`, 2 new; `test/server.test.js`, 1 new): a truncated manifest is left out, named on stderr and its bytes kept; a folder with no manifest prints no warning; in the server, the valid build still lists, the broken one does not, and the warning appears once across two history calls.
- **Not changed:** `src/server.js` account-folder migration (`catch {}` around the legacy move) and `src/providers.js`/`src/verify.js`/`src/search/research.js` parse fallbacks. They are guarded fallbacks or retry paths, not lost data.
- README test line updated to 509.
- Tests: 509 passing, 0 failing (was 506; 3 new).

## Round 20 overnight build (2026-12-03): sweep for an unblocked store item; baseline green, no code changed

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree): 509 passing, 0 failing, 63 suites, exit 0.
- **Brief top priority (Cognito):** still removed. The only matches for `cognito` outside `PROGRESS.md` are the guard test (`test/cognito-removed.test.js`), a negative assertion in `test/cid.test.js` and the committed-secret scan.
- **Checked, no defect found:**
  - Account deletion race: a build that starts during `POST /api/account/delete` is refused, because the space is marked in `deletingSpaces` before the first await. A build already running gets 409.
  - Prediction records are not owned by sign-in accounts. They are created only through the product API (`/v1`, product keys), so deleting a user account leaves none of its data behind.
  - Sign-in screen: the "Create a Cumulus ID" button and the Google/Apple line (from the issuer's provider list) are present; the deletion page's sign-in link returns to `/account/delete`.
- **Still open, unchanged from round 89:** items 1 to 7 need William's decision (release host and cleartext, HRVST consent gate, AdMob IDs, retention, Android Delete account and Settings/About placement, App Bundle and signing, `ACCESS_NETWORK_STATE`). Items 8 and 9 are in infinitum-nexus or another repo.
- **Not changed, and why:** no unblocked item can be built and verified offline without inventing a value, changing the Android layout, or touching another repo.
- Tests: 509 passing, 0 failing (unchanged).

## Round 21 overnight build (2026-12-03): fix: a cancelled forecast was posted as "is forecasting" in products

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree): 509 passing, 0 failing, 63 suites, exit 0.
- **Brief top priority (Cognito):** still removed; `test/cognito-removed.test.js` guards it. The round 89 open items (1 to 9) still need William's decisions or work in another repo, so none was taken.
- **Bug** (`client/conjure.mjs` `formatForecast`, used by `handleMention` and the drop-in routes): a cancelled prediction has no report, and it fell through to the "still in progress" text. A product's chat therefore read `Conjure™ is forecasting "…" (round 2 of 5).` for a run the owner had stopped. Cancelled runs are set in `src/predict/service.js` (`cancel`, and the `catch` in `run`) and carry no report.
- **Fix:** a `cancelled` status with no report now returns `Conjure™ stopped forecasting "<question>" before it finished.` The failed and in-progress texts are unchanged.
- **Test** (`test/client-sdk.test.js`, 1 new in "formatForecast"): a cancelled run gives the stopped text.
- **Not changed:** the client SDK copy in products is synced from this file (its header says so), so the fix reaches them on the next sync. `README.md` test line updated to 510.
- Tests: 510 passing, 0 failing (was 509; 1 new).

## Round 22 overnight build (2026-12-03): fix: a damaged settings file turned geo routing off with no log line

- **Baseline:** `npm test` on `feat/conjure-build-2026-12-03` (clean tree): 510 passing, 0 failing, exit 0.
- **Brief top priority (Cognito):** still removed. `grep -ril cognito|amplify` outside `PROGRESS.md` matches only the guard tests (`test/cognito-removed.test.js`, `test/cid.test.js`) and the committed-secret scan.
- **Bug** (`src/settings.js` `SettingsStore.load`): any read or parse error was caught and the geo-routing switch was set to off with no message. A hand-edited or half-written `settings.json` therefore switched geo routing off silently, and the next toggle rewrote it. Geo routing feeds the policy annotation on runs, so an unexplained change matters.
- **Fix:** a missing file still loads as defaults with no message (first run). A file that exists but does not parse, or cannot be read, still loads as defaults so the server starts, and now logs one `console.warn` line naming `settings.json` and the reason. It follows the prediction-record warning (`src/predict/service.js`). The file is not rewritten at load.
- **Tests** (`test/settings.test.js`): the damaged-file test now asserts the warning; new tests cover a missing file (no warning) and an unreadable path (a directory at the file path, `EISDIR`, warning names "could not be read").
- **Not changed:** the store still does not refuse to start on a damaged settings file (unlike `src/access.js`, which refuses so accounts are not overwritten). The switch is one boolean and an explicit toggle rewrites it, so a refusal to start would be a larger behaviour change than this fix needs.
- **Still open, unchanged from round 89:** items 1 to 7 need William's decisions; items 8 and 9 are in another repo. README test count updated to 512.
- Tests: 512 passing, 0 failing (was 510; 2 new).
