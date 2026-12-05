# Vendored upstream

- Repository: `InfinitumCorp/infinitum-crypto` (branch `feat/inf512-v1`)
- Upstream commit: `6d7b7751354059ee594cf3635e9cdf07780da371`
- Vendored: 2026-12-06
- Files (byte-identical, verified by SHA-256 comparison against upstream):
  - `src/format.ts`, `src/node.ts`, `src/web.ts`, `src/index.ts`
  - `vectors/inf512-v1.json`
  - `README.md`, `SECURITY-ENCRYPTION.md`
- Envelope bytes are frozen; vectors in `vectors/inf512-v1.json` are the contract.
  Do not edit these files by hand — re-vendor from upstream instead.

Note on `.ts` imports: the vendored sources import each other with `./format.js`
style specifiers. Conjure runs them through Node's built-in TypeScript stripping
(Node >= 22.6 with type stripping enabled), which does not rewrite specifiers;
on Node 24+ (type stripping default) `.js` specifiers resolve to the sibling
`.ts` files out of the box. `node.js`/`web.ts` were kept unmodified as required
by the work definition; Conjure's own code imports only from `node.ts`.
