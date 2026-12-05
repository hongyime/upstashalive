# STATE

## 2026-11-12 - Worker probe hardening: complete

- Trimmed configured Redis and manual-ping credentials, added independent
  10-second timeouts to Redis and Discord requests, and covered `/health`.
- Removed unused telemetry browser modules and the unnecessary `nodejs_compat`
  Wrangler flag. No deployment or secret changes were made.
- Verified with `npm run typecheck`, `npm test` (9 passing), and `npm run build`
  (Wrangler dry run).

## 2026-11-30 - Full multi-layer testing rollout (12 items)

- Added contract, snapshot, property (`fast-check`), scheduled E2E, local smoke,
  opt-in disposable Upstash integration + local Discord sink, visual regression +
  axe a11y (`Playwright` + `@axe-core/playwright`), mutation testing
  (`StrykerJS`), k6 load script, CI `npm audit --audit-level=high`, npm
  Dependabot, post-deploy `/health` + `/` smoke, and Semgrep blocking. Minimal
  source change: `<main>` landmark for a11y; exported pure helpers for testing.
- Verified `npm test` (35 passing), `npm run typecheck`, `npm run build`,
  `npm run smoke`, `npm run test:integration` (real Upstash skipped; local
  Discord passed), `npm run test:visual`, `npm run test:mutation` (81.18%),
  `npm audit --audit-level=high`. Not verified: real Upstash integration
  (skipped without `UPSTASH_TEST_REST_*`), k6 (`k6` not installed), real deploy.

## 2026-12-06 - Follow-up sweep (Claude Code)

- Fixed high `ws` advisory (GHSA-37g9-w4hg-h9qr) via `npm audit fix`
  (wrangler 4.171.0 / ws 8.23.1, lockfile only). Remaining moderate:
  `minimatch` via Stryker; only fix is a breaking Stryker downgrade, so it is accepted.
- Rejected TypeScript 7 (PR #6): typecheck/tests pass but Stryker's TS checker
  crashes (`ts.parseConfigFileTextToJson is not a function`). Stay on 5.9.x until
  Stryker supports TS 7.
- Applied Dependabot action bumps (#4,#7,#8,#9,#10) directly on main, plus
  `codeql-action/init` to the same v4.39.5 SHA so CodeQL sub-actions match;
  PRs closed as superseded, #6 (TS 7) closed as declined.
- Verified: typecheck, `npm test` 35/35, build, smoke, visual+a11y 1/1,
  mutation 81.18%, `npm audit --audit-level=high` clean.

### Waiting on Bryan
- GitHub Actions jobs do not start: account billing/spending-limit failure on
  the owning account. CI, Semgrep, Bandit, Heartbeat all fail for this reason.
- Deployed 2026-12-06 with plain `wrangler deploy` (existing Worker secrets
  kept; previous live version was 2026-10-13). Post-deploy smoke on the
  workers.dev URL passed; `/ping` without secret returns 401.
- Repo is PRIVATE (hongyime org), so Actions consume paid minutes; history
  scanned clean of secrets if it is ever made public.
- No Upstash credentials exist locally: real integration test still needs a
  disposable DB's `UPSTASH_TEST_REST_*` in a gitignored `.env`.
- k6 not installed; `npm run test:load` unverified.
- Upstream (sourcerepo, not this repo): Scorecard fails on private repos
  ("Resource not accessible by integration"); sync removed the npm Dependabot entry.
