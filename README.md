# upstashalive

A Cloudflare Worker that keeps selected Upstash Redis databases active with one
daily write and read-back through the Upstash REST API.

## Why

Upstash's current FAQ says free-tier databases are archived after a minimum of
30 days of inactivity. Older community reports have described shorter windows,
so this Worker writes daily as a precaution. Upstash keeps a backup when a free
database is archived; this job is intended to avoid inactivity archival, not to
replace backups.

References: [Upstash inactivity FAQ](https://upstash.com/docs/redis/help/faq)
and [Upstash REST API](https://upstash.com/docs/redis/features/restapi).

## Architecture

- Cloudflare Cron Trigger runs every day at 08:17 UTC.
- Each configured database receives a POST SET to
  upstashalive:ping with the current ISO timestamp and a 604800-second
  expiry.
- The Worker then issues GET for the same key and confirms the returned value
  matches the timestamp it wrote.
- Database results are reported as ok, write_fail, read_fail,
  skipped_no_config, or network_error.
- Failures are logged and summarized to Discord when a webhook is configured.
- The public root page lists database names and the schedule. Manual probes at
  /ping require the PING_SECRET query parameter.
- Databases can also be discovered per Upstash account: each
  UPSTASH_ACCOUNT_<LABEL>_EMAIL / _API_KEY secret pair lists that account's
  databases through the Upstash Developer API
  (GET https://api.upstash.com/v2/redis/databases) and pings the active ones.
  This matters because a free Upstash account holds only one database, so
  keeping several free accounts alive would otherwise need a code change and
  two secrets per database. Discovered databases are reported as
  <label>/<database name>. Only state "active" databases are pinged. If
  discovery fails for an account, that account reports network_error and the
  static registry below is still pinged as a fallback. A discovered database
  whose REST URL matches a static entry is pinged once, under its static name;
  the discovered REST token replaces the static token when the Developer API
  returns one, so a token rotated in the Upstash console does not strand the
  static pair with a stale credential.

Only the database name, status, HTTP status codes, and duration appear in
results. REST URLs, tokens, the ping secret, the Discord webhook URL, account
emails/API keys, and Developer API responses are never returned or logged.

## Databases and secrets

| Database | REST URL secret | REST token secret |
| --- | --- | --- |
| theprawnsplit | UPSTASH_REDIS_REST_URL | UPSTASH_REDIS_REST_TOKEN |
| sgconnectsphere | UPSTASH_REDIS_REST_URL_SGCONNECTSPHERE | UPSTASH_REDIS_REST_TOKEN_SGCONNECTSPHERE |
| swiperboxd | UPSTASH_REDIS_REST_URL_SWIPERBOXD | UPSTASH_REDIS_REST_TOKEN_SWIPERBOXD |
| sgbustimings | UPSTASH_REDIS_REST_URL_SGBUSTIMINGS | UPSTASH_REDIS_REST_TOKEN_SGBUSTIMINGS |
| uniqlosgproducts | UPSTASH_REDIS_REST_URL_UNIQLOSGPRODUCTS | UPSTASH_REDIS_REST_TOKEN_UNIQLOSGPRODUCTS |

| Other secret | Purpose |
| --- | --- |
| PING_SECRET | Authorizes manual GET /ping?secret=... requests |
| DISCORD_WEBHOOK_URL | Receives a message when any database is not ok |
| UPSTASH_ACCOUNT_<LABEL>_EMAIL / _API_KEY | Optional discovery, one pair per Upstash account |

All values must be configured as Cloudflare Worker secrets. The tracked
.env.example contains empty values only. Do not commit credentials or local
secret files.

## Setup and local development

Install dependencies:

    npm ci

Start the local Worker:

    npm run dev

The worker tests use mocked Upstash and Discord requests:

    npm test
    npm run typecheck

## Deploy

Install dependencies and provide all required secret values through the
process environment, using a local secret manager or shell environment. Do not
fill them into .env.example.

Log in interactively if this machine is not already authenticated, then run:

    npx wrangler login
    ./deploy-worker.sh

The script checks that the database URL/token pair and PING_SECRET are
present (DISCORD_WEBHOOK_URL is optional). It logs in, deploys the Worker,
then sends each value to Wrangler's secret prompt through standard input. It
does not print secret values.

The daily Worker schedule is 08:17 UTC, deliberately 17 minutes after
supabasealive.

## Add an Upstash account (discovery)

Preferred when covering more than one free account: a free account holds one
database, so accounts — not databases — are the unit that changes.

1. In that Upstash account's console, open Account > Developer API and create
   a Read/Write API key. Read-only keys do not return REST tokens, so
   discovered databases would report skipped_no_config. The Developer API is
   only available on native Upstash accounts (not Vercel/Fly-created ones).
   If Credential Protection is enabled on the account, the API omits REST
   tokens the same way; keep a static registry entry for that database as the
   fallback instead.
2. Provide UPSTASH_ACCOUNT_<LABEL>_EMAIL and UPSTASH_ACCOUNT_<LABEL>_API_KEY
   in the deployment environment, where <LABEL> is uppercase letters, digits,
   or underscores — for example UPSTASH_ACCOUNT_MAIN_EMAIL. No code change or
   redeploy of the Worker script is needed to add an account; the deploy
   script discovers these variables by prefix alongside the database ones.
3. Databases created later in that account are discovered and pinged on the
   next run automatically. Treat the Developer API key as an account-level
   credential: it can read database tokens, so store it only as a Worker
   secret and rotate it from the console if it is ever exposed.

## Add a database

Preferred, no code change: set a suffixed secret pair in the deployment
environment — UPSTASH_REDIS_REST_URL_<LABEL> and
UPSTASH_REDIS_REST_TOKEN_<LABEL>, where <LABEL> is uppercase letters, digits,
or underscores. The Worker scans its environment for these pairs at runtime
and reports the database under the label lowercased with hyphens (for
example SGCONNECTSPHERE is reported as sgconnectsphere, which is how that
database above is registered). The deploy script discovers variables with these names
and prefixes, so setting the secrets is the whole registration; add empty
entries to .env.example and a row to the table above to document it.

Alternatively, the first database uses the un-suffixed
UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN pair, whose name comes from
the DATABASES array in src/index.ts. Account discovery (above) takes
precedence automatically: a discovered database whose REST URL matches a
static entry is pinged once under the static name.

Static entries remain the fallback when discovery is not configured or
fails, and are the way to cover an account whose Developer API response
carries no REST token.

## Checks

    npm ci
    npx tsc --noEmit
    npm test
    npx wrangler deploy --dry-run --outdir dist

## License

Apache-2.0. See LICENSE and NOTICE.
