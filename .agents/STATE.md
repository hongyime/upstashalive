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
- Deployed 2026-12-06 with plain `wrangler deploy` (existing Worker secrets
  kept; previous live version was 2026-10-13). Post-deploy smoke on the
  workers.dev URL passed; `/ping` without secret returns 401.
- Repo made PUBLIC 2026-12-06 (Bryan's choice) after a clean secret scan of
  history: private-repo Actions were blocked by org billing. Post-switch runs
  passed: Worker CI, Semgrep, Bandit, OSSF Scorecard.
- No Upstash credentials exist locally: real integration test still needs a
  disposable DB's `UPSTASH_TEST_REST_*` in a gitignored `.env`.
- k6 not installed; `npm run test:load` unverified.
- Upstream (sourcerepo, not this repo): sync removed the npm Dependabot entry.

## 2026-12-09 - Public durably, Dependabot #11-#14, k6 (supersedes Dec 6 waiting list)

- Root cause of the Dec 6 public switch reverting: sourcerepo `repos.yml`
  had `visibility: private` for upstashalive, and its daily settings sync
  (09:00 UTC) re-applied it every run (hence the Dec 7 Bandit SARIF-upload
  failure on an otherwise passing scan). Removed that line in sourcerepo
  (`a091b20`; repos are public by default there) and re-made this repo
  public via API. Verified PUBLIC.
- Applied Dependabot #11-#14 directly on main (setup-node v7.2.0,
  scorecard-action v2.6.0, setup-python v7.1.0, dependency-review-action
  v5.0.1; each pinned SHA verified against its release tag); PRs closed
  as superseded.
- Installed k6 v2.4.0 to `~/.local/bin` (release checksum verified).
  `npm run test:load` against local `wrangler dev` passed: 6318 checks
  at 100%, p95 ~40ms, thresholds met. Local target only, never production.
- Created gitignored `.env` skeleton (mode 600, `UPSTASH_TEST_REST_*`
  empty) for a disposable test DB. Values are pasted locally by Bryan,
  never via chat; real Upstash integration test still pending that.
- Verified: typecheck, `npm test` 35/35, build, smoke,
  `npm audit --audit-level=high` clean.

## 2026-12-11 - Remaining checks closed out

- Dispatched Bandit / OSSF Scorecard (new v2.6.0 pin) / Semgrep runs on
  `a74e701` all completed successfully on the now-public repo (conclusions
  read from the public run pages while the API was rate-limited).
- Visual + a11y rerun passed (1/1) after `npm ci` and
  `npx playwright install chromium` (local `node_modules` and the browser
  binary were missing).
- Mutation rerun exited 0 at 95.88% (62 killed, 101 timeout, 7 survived,
  53 no-cov). This differs from the Dec 6 baseline (81.18%): the gap is
  timeouts, not newly killed survivors. `src/` unchanged.

## 2026-12-11 - Option B: per-account discovery (implemented, NOT deployed)

- Modeled on supabasealive's discovery pattern, adapted: accounts are
  configured purely by secrets — `UPSTASH_ACCOUNT_<LABEL>_EMAIL` +
  `UPSTASH_ACCOUNT_<LABEL>_API_KEY` pairs are scanned from env at runtime
  (no code change per account). Each run lists that account's databases via
  `GET api.upstash.com/v2/redis/databases` (Basic email:key, 10s timeout),
  pings only `state == "active"` ones (reported as `<label>/<name>`), and
  dedupes against static entries by REST URL. List failure/partial creds/
  zero active/tokenless DB -> network_error or skipped_no_config for that
  account/DB, with the static DATABASES registry still pinged as fallback.
  Management responses are never logged or returned (leakage-tested).
  Root page stays static (no management call per view).
- Why: a free Upstash account holds exactly 1 database (official pricing),
  so many free accounts are the scaling unit, not databases. New DBs in a
  configured account enrol automatically; new accounts need one Read/Write
  Developer API key + 2 secrets (deploy script discovers them by prefix).
- Verified: typecheck, `npm test` 44/44 (9 new discovery tests: active-only
  filtering, tokenless, list failure + fallback, partial creds, dedupe,
  no-secret-leak), build, smoke, audit-high clean, visual+a11y 1/1,
  mutation exit 0 at 75.56% (192 killed, 12 timeout, 66 survived — the
  drop vs Dec 11's 95.88% is timeouts normalising plus survivors in the new
  discovery branches; `src/index.ts` grew by that feature).
- NOT verified live: no Developer API credentials exist on this machine, so
  the Management API response shape is docs-based; endpoint handling is
  defensive (slug, bare *.upstash.io host, or full URL). Worker NOT
  redeployed — activation needs Bryan: create a Read/Write Developer API
  key per native account (Credential Protection on an account hides
  rest_token -> that DB reports skipped_no_config and needs its static
  entry), set the UPSTASH_ACCOUNT_* secrets, then approve a deploy and
  check one manual /ping.

## 2026-12-11 - Option B deployed

- Deployed `6119bd9` at Bryan's request with plain `wrangler deploy`
  (Worker version `e187b596-dfc5-4326-abd7-5e677cc92567`); existing Worker
  secrets kept untouched. Discovery is inactive until
  `UPSTASH_ACCOUNT_*` secrets are set — static pinging unchanged.
- Post-deploy live checks passed: smoke on the workers.dev URL, `/health`
  ok, `/` 200, `/ping` without secret 401.
- Activation next step is Bryan's: Read/Write Developer API key per native
  account -> set the secret pair -> one manual /ping to confirm discovered
  names report ok.

## 2026-12-11 - Second database registered (just-jay, static env-scan)

- The second account's database is registered as `just-jay` via a suffixed
  static secret pair (`UPSTASH_REDIS_REST_URL_JUST_JAY` /
  `_TOKEN_JUST_JAY`), set at owner direction (values never recorded in
  this repo). The Worker now also scans env for such suffixed pairs at
  runtime, so future projects need only secrets, no code change; the label
  is derived from the suffix (rename = change suffix).
- Verified with the supplied REST credentials directly (SET OK, GET match)
  before registering, then deployed (version `3e8499bf-…`): live smoke
  passed and the root page lists both `theprawnsplit` and `just-jay`. The
  theprawnsplit Worker REST secrets were likewise refreshed at owner
  direction earlier the same day (values not recorded).
- Account-2 discovery is not enabled yet: the Management API rejects
  API-key-only auth (401 for empty-user, key-as-user, and Bearer variants);
  it needs the account email paired with the key. Once set as
  `UPSTASH_ACCOUNT_*` secrets, discovery dedupes by REST URL against this
  static entry, and the static pair can then be dropped.
- Verified: typecheck, `npm test` 46/46 (2 new env-scan tests), build,
  smoke. Mutation/visual not re-run for this change (static-scan branches
  covered by the new tests).

## 2026-12-11 - Account-2 discovery enabled; static pair renamed

- Paired the second account's Developer API key with its account email
  (values never recorded here; the Gmail-paired first key is not yet
  supplied). Management API list verified live: one active database,
  real name `sgconnectsphere`, REST token present — also confirming the
  endpoint field can be a full `*.upstash.io` host, which
  `restUrlFromEndpoint` already normalises.
- Set `UPSTASH_ACCOUNT_SECOND_EMAIL` / `_API_KEY` Worker secrets, so
  discovery now lists account 2 every run; its database dedupes by REST
  URL against the static pair (pinged once, under the static name).
- Renamed the static pair `JUST_JAY` -> `SGCONNECTSPHERE` to match the
  real database name (old pair secrets deleted, new pair set, code/docs
  updated). Account-1 discovery still needs its Developer API key value
  paired with the Gmail account email.

## 2026-12-11 - Account-1 discovery enabled (both accounts complete)

- Owner supplied the Gmail account's Developer API key (value never
  recorded here). Management list verified live: `theprawnsplit` active,
  REST token present, endpoint matching the static REST URL.
- Set `UPSTASH_ACCOUNT_MAIN_EMAIL` / `_API_KEY` Worker secrets; discovery
  dedupes this database against the static main pair by REST URL. Both
  accounts are now discovery + static-fallback. Live root lists each
  database name once; smoke and unauthenticated `/ping` (401) pass. The
  next 08:17 UTC cron exercises both paths end to end.

## 2026-12-11 - Test-structure alignment with supabasealive (T1–T3)

- T1 bare `node --test` discovery (`c91324f`): `scripts.test` no longer
  enumerates files; probe-verified (temporary test auto-discovered, then
  removed). The opt-in integration test is now included in `npm test` and
  skips without env.
- T2 bot-merge suite (`873aa3e`): `tests/test_checked_bot_merge.py`
  (14 cases) + 15-line node wrapper copied verbatim from supabasealive;
  synced `.github/scripts/checked-bot-merge.py` re-verified byte-identical
  (sha256 `9156d62d…`) before copying.
- T3 deploy-script harness (`a87ca8b`): `tests/deploy-script.test.mjs` —
  temp fixture + `npx` shim, 4 cases (missing-required refusal, minimal
  put set, full discovery incl. near-miss exclusion, empty Discord),
  sentinel-value leak asserts. `deploy-worker.sh` unchanged (no bug found).
- Suite now 53 tests (52 pass, 1 integration skip). The three items
  initially deferred there were then implemented below at owner request.

## 2026-12-11 - Deferred test items un-deferred (snapshot API, Vitest mutation, Testcontainers)

- Snapshot API (`0726523`): `tests/snapshot.test.mjs` now uses built-in
  `t.assert.snapshot()` (3 snapshots, `tests/snapshot.test.mjs.snapshot`
  committed; `--test-update-snapshots` verified idempotent). Also feeds
  the Vitest shim below.
- Vitest mutation (`9daddd3`): copied supabasealive's shim pattern —
  `vitest.config.mjs` aliases `node:test` to `mutation/node-test-shim.ts`
  (copied verbatim) so the core suites run under both node:test (primary)
  and Vitest; `mutation/worker.vitest.ts` adds a native subset (8 tests).
  Stryker switched to the Vitest runner (`coverageAnalysis: off`,
  concurrency 4). Verified: `vitest run` 54 pass (its snapshots live in
  `tests/__snapshots__/` alongside the node snapshot file), and
  `npm run test:mutation` completes exit 0 in 3m18s (was 7–9 min) at
  79.52% (329 killed, 1 timeout, 64 survived, 21 no-cov; thresholds
  unchanged, break null).
- Testcontainers Redis (`cd5c43e`): `tests/redis.integration.test.mjs`
  starts `redis:7-alpine` via GenericContainer behind a minimal
  Upstash-REST-shaped adapter and drives real `pingAll` against it
  (ok result, key + TTL asserted, cleanup in `finally`); skips when
  Docker is unavailable. Adapted from supabasealive's Postgres pattern —
  there is no SQL in this repo. Passes locally (~9s) and in CI.
  `test:integration` now includes it. Suite: 54 tests (53 pass, 1 skip).
  New devDeps (vitest, stryker vitest-runner, testcontainers, redis)
  keep `npm audit --audit-level=high` clean.
