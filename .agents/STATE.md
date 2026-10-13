# STATE

## 2026-10-13 - Database inventory corrected: theprawnsplit only

- CORRECTION: the sgconnectsphere/swiperboxd database list came from GitHub
  code search, not live usage. swiperboxd's rate_limiter.py is marked
  "IMPLEMENTED BUT NOT WIRED" (not imported by app.py); sgConnectSphere2026's
  Upstash transport is optional and paused. The only live Upstash Redis
  database is theprawnsplit (used by theprawnsplit's api/relay.ts), which is
  what Bryan sees in his Upstash console.
- Reconfigured: DATABASES now holds only theprawnsplit with the plain
  UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN pair; tests, README,
  .env.example, and deploy-worker.sh updated to match. tsc + 8/8 tests pass.

## 2026-10-13 - Upstash keepalive Worker scaffold complete

- Objective complete: TypeScript Cloudflare Worker for sgconnectsphere and
  swiperboxd is pushed to main in commits 4354353 and 60138f9.
- Verification: npm ci, npx tsc --noEmit, npm test (8/8), and Wrangler dry run
  pass. Remote Worker CI, TruffleHog, and LFS checks pass; the Bun fixture
  workflow skips because Bun support is not enabled for this Node-only project.
- Decisions: daily schedule is 08:17 UTC; Upstash writes use a seven-day TTL.
  Current Upstash documentation says free-tier archival begins after a minimum
  of 30 inactive days, so README describes this as preventive maintenance.
- Safety: do not deploy or set Worker secrets in this task. Never commit secret
  values.
- Owner next step: log in to Cloudflare interactively and run
  ./deploy-worker.sh with the two Upstash URL/token pairs, PING_SECRET, and
  DISCORD_WEBHOOK_URL. No Worker deployment or secret setup was performed here.
