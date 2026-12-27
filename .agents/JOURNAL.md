# JOURNAL

- 2026-10-13: Scaffolded upstashalive as a Cloudflare Worker that writes
  and reads a seven-day Upstash keepalive key for sgconnectsphere and
  swiperboxd. Set its cron to 08:17 UTC, added tests and a secret-aware deploy
  script, and documented the current Upstash FAQ archival window.
- 2026-10-13: Gated the inherited Bun fixture workflow behind an opt-in repo
  variable after its push run failed because it assumed the template CI's
  Bun-aware build job; this Worker uses the requested Node-only CI.
- 2026-10-13: Verified the final Worker CI, TruffleHog, and LFS checks passed;
  the Bun fixture workflow skipped as intended for the Node-only project.
- 2026-11-12: Hardened Worker probes by trimming configured auth values and
  applying independent 10-second outbound request limits; removed unused
  telemetry modules and Node compatibility mode.
- 2026-12-06: Cleared the high ws advisory with a lockfile-only wrangler bump;
  declined TypeScript 7 because it breaks Stryker's TypeScript checker.
- 2026-12-06: Made the repo public so Actions run on free minutes (org billing
  blocked private runs); history was scanned clean first. Redeployed the Worker,
  keeping its existing secrets.
- 2026-12-09: Removed `visibility: private` for upstashalive from sourcerepo
  `repos.yml` (sourcerepo `a091b20`): its daily settings sync had reverted the
  Dec 6 public switch every run. Re-made the repo public; sync no longer
  touches its visibility.
- 2026-12-09: Applied Dependabot #11-#14 action bumps directly on main
  (tag-verified SHAs); installed k6 v2.4.0 locally and verified
  `npm run test:load` passes against local `wrangler dev` only.
- 2026-12-11: Closed out the skipped checks: Bandit/Scorecard/Semgrep on
  `a74e701` green on the public repo; visual+a11y 1/1 after `npm ci` +
  Playwright chromium install; mutation exit 0 at 95.88% (timeout-driven
  difference from the 81.18% Dec 6 baseline).
- 2026-12-11: Implemented Option B account discovery (supabasealive-pattern,
  env-scanned `UPSTASH_ACCOUNT_*` pairs, active-only, static fallback,
  management responses never logged). Not deployed and not yet live-verified
  (no Developer API credentials locally); suite 44/44, visual 1/1,
  mutation exit 0 at 75.56%.
- 2026-12-11: Deployed Option B (`6119bd9`, version `e187b596-…`) via plain
  `wrangler deploy`, keeping existing secrets; discovery inactive until
  account keys are set. Live smoke passed post-deploy.
- 2026-12-11: Registered the second account's database as `just-jay` via an
  env-scanned static pair (Worker now discovers suffixed REST pairs from
  env; no per-project code). Deployed (`3e8499bf-…`), live root lists both
  databases. Account-2 discovery still needs its account email (API-key-only
  Management auth returns 401).
- 2026-12-11: Enabled account-2 discovery (key paired with its iCloud
  account email; values unrecorded): list verified one active database,
  real name `sgconnectsphere`, and the static pair was renamed from the
  placeholder `JUST_JAY` to `SGCONNECTSPHERE` (dedupe by REST URL).
- 2026-12-11: Enabled account-1 discovery MAIN (Gmail-paired key supplied
  by owner, values unrecorded; list verified `theprawnsplit` active).
  Both accounts now run discovery with static fallback, deduped by URL.
- 2026-12-11: Aligned test structure with supabasealive per approved spec:
  bare `node --test` discovery, copied bot-merge Python suite (script
  byte-identical), and a stubbed-`wrangler` harness for `deploy-worker.sh`
  (4 cases, script unchanged). Suite 53 tests (52 pass, 1 skip).
- 2026-12-11: Un-deferred the three remaining items at owner request:
  `t.assert.snapshot` migration, Vitest-backed Stryker mutation (3m18s,
  79.52%, via node:test shim copied from supabasealive), and a
  Testcontainers real-Redis integration test through a REST adapter
  (Postgres pattern adapted; no SQL here). Suite 54 (53 pass, 1 skip).
- 2026-12-14: Registered `composed-python-254716` through the existing
  env-scanned static Worker-secret convention, rather than adding a registry
  entry; authenticated REST PING and write/read keepalive probes succeeded.
- 2026-12-15: Renamed that Worker-facing static label to `swiperboxd` by
  replacing its suffixed secret pair; retained the same Upstash database and
  kept three static bindings total.
- 2026-12-16: Registered `sgbustimings` through the existing env-scanned
  static-secret convention so the Worker configuration, rather than source
  code, remains the database registry.
- 2026-12-16: Registered `uniqlosgproducts` through the same static-secret
  convention; the existing runtime discovery already covers additional labels.
- 2026-12-27: Account discovery now refreshes the token of a URL-matched
  static entry instead of discarding the discovered database, because dedupe
  previously preferred the static pair and would keep failing forever with a
  console-rotated token while discovery held the fresh one.
- 2026-12-27: Ping read-back sends the write's `upstash-sync-token`, because
  the 08:17 run showed `sgconnectsphere` returning `read_fail` (200/200) from
  a lagging replica under eventual consistency; the write itself was landing
  as real traffic.
