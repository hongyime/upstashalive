# STATE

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

- The recently supplied Redis tokens were pasted into chat. Rotate them in
  Upstash when convenient, then replace the matching Worker token secrets;
  they must never enter a committed file.
- Optional: run an authenticated live `/ping` after the next scheduled run
  to see the Worker report the new database by label.
