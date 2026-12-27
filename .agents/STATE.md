# STATE

## 2026-12-27 - Full Upstash audit; discovered token now refreshes static pair

- Audited every Upstash database reachable from this repo, the live Worker
  secrets list, GitHub, and local app checkouts: five Redis databases
  (`theprawnsplit`, `sgconnectsphere`, `swiperboxd`, `sgbustimings`,
  `uniqlosgproducts`), all with static Worker secret pairs; account discovery
  additionally covers the first two accounts. No Vector/Search/Blob databases
  found. `sgconnectsphere` is account two's Redis database; its app
  (`sgConnectSphere2026`) deliberately pauses the notification transport
  behind two flags, so the daily keepalive ping is the traffic that holds it.
- Fixed a silent-failure mode: when a discovered database's REST URL matched
  a static entry, discovery was discarded and the static token always won,
  so a token rotated in the Upstash console would fail every run with no
  signal. The discovered token now replaces the static one when returned.
- The 2026-12-27 08:17 UTC scheduled run (live Worker logs) reported
  `sgconnectsphere` as `read_fail` with write=200/read=200 while the other
  four databases were `ok`: the SET landed (real traffic), but the GET was
  served by a lagging replica with the previous value. The read-back now
  sends the SET response's `upstash-sync-token` (read-your-writes); the
  header flow was verified live against `swiperboxd` and `uniqlosgproducts`.
  Confirmation for `sgconnectsphere` itself is the next 08:17 UTC run.
- Direct REST probes with local app credentials succeeded (SET/GET
  `upstashalive:ping`) for `swiperboxd` and `uniqlosgproducts`. A stale
  Dec 2 Vercel preview endpoint for swiperboxd no longer resolves; production
  env vars were refreshed Dec 14 and are unaffected.
- `DISCORD_WEBHOOK_URL` is not set on the live Worker, so non-OK runs
  currently alert nobody; the sgconnectsphere inactivity email may predate
  or have evaded the Dec 11-16 registrations.
- Waiting on Bryan: set `DISCORD_WEBHOOK_URL` as a Worker secret; if any REST
  token pasted into chat was rotated in Upstash, update that database's
  Worker token secret (discovery self-heals `theprawnsplit` and
  `sgconnectsphere` only).

## 2026-12-16 - Fifth database registered (configuration only)

- Registered the Upstash database labelled `swiperboxd` using the env-scanned
  static secret pair `UPSTASH_REDIS_REST_URL_SWIPERBOXD` /
  `_TOKEN_SWIPERBOXD`; no source, test, or deploy-script change
  was required. Its secret names are present on the live Worker and the
  existing Worker runtime discovers suffixed pairs automatically.
- Verified the supplied REST credentials with an authenticated PING, then a
  SET and matching GET of `upstashalive:ping` with its normal seven-day TTL.
  Secret values are not recorded here.
- Documented the binding with empty `.env.example` placeholders and the
  README database-to-secret mapping table.
- Added `sgbustimings` through the same env-scanned static secret convention;
  its authenticated REST PING and keepalive SET/GET succeeded. There are now
  four matched static URL/token pairs. Secret values are not recorded here.
- Added `uniqlosgproducts` through the same static-secret convention. Its
  REST URL/token pair is documented as empty placeholders only; its
  authenticated PING and seven-day keepalive SET/GET succeeded before both
  credentials were uploaded as Worker secrets.
- Cloudflare's deployment-list request was transiently unavailable and the
  configured `workers.dev` subdomain is not in repository configuration, so
  the live status-page label could not be checked in this session. This does
  not affect the successful secret uploads or the direct database probe.

## Current live configuration

- Static fallback pairs cover `theprawnsplit`, `sgconnectsphere`,
  `swiperboxd`, `sgbustimings`, and `uniqlosgproducts`. Account discovery is
  also configured for the
  first two native accounts and dedupes against their static counterparts.
- The Worker runs daily at 08:17 UTC. After the fifth configuration change,
  typecheck, 54 tests (53 pass, 1 opt-in Upstash skip), and the Wrangler
  dry-run build passed.

### Waiting on Bryan

- Set `DISCORD_WEBHOOK_URL` as a Worker secret so non-OK runs alert somebody.
- If a REST token pasted into chat was rotated in Upstash, replace the
  matching Worker token secret; it must never enter a committed file.
- Optional: run an authenticated live `/ping` after the next scheduled run
  to see the Worker report every database by label.
