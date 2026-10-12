# upstashkeepalive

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
  upstashkeepalive:ping with the current ISO timestamp and a 604800-second
  expiry.
- The Worker then issues GET for the same key and confirms the returned value
  matches the timestamp it wrote.
- Database results are reported as ok, write_fail, read_fail,
  skipped_no_config, or network_error.
- Failures are logged and summarized to Discord when a webhook is configured.
- The public root page lists database names and the schedule. Manual probes at
  /ping require the PING_SECRET query parameter.

Only the database name, status, HTTP status codes, and duration appear in
results. REST URLs, tokens, the ping secret, and the Discord webhook URL are
never returned or logged.

## Databases and secrets

| Database | REST URL secret | REST token secret |
| --- | --- | --- |
| sgconnectsphere | UPSTASH_REDIS_REST_URL_SGCONNECTSPHERE | UPSTASH_REDIS_REST_TOKEN_SGCONNECTSPHERE |
| swiperboxd | UPSTASH_REDIS_REST_URL_SWIPERBOXD | UPSTASH_REDIS_REST_TOKEN_SWIPERBOXD |

| Other secret | Purpose |
| --- | --- |
| PING_SECRET | Authorizes manual GET /ping?secret=... requests |
| DISCORD_WEBHOOK_URL | Receives a message when any database is not ok |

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

The script checks that the two database URL/token pairs, PING_SECRET, and
DISCORD_WEBHOOK_URL are present. It logs in, deploys the Worker, then sends
each value to Wrangler's secret prompt through standard input. It does not
print secret values.

The daily Worker schedule is 08:17 UTC, deliberately 17 minutes after
supabasealive.

## Add a database

1. Add its name and matching URL/token environment-variable names to the
   DATABASES array and Env interface in src/index.ts.
2. Provide UPSTASH_REDIS_REST_URL_<NAME> and
   UPSTASH_REDIS_REST_TOKEN_<NAME> in the deployment environment. The deploy
   script discovers additional variables with these prefixes.
3. Add empty entries to .env.example and document the database in the table
   above.
4. Add or update a test fixture and run the checks listed above.

## Checks

    npm ci
    npx tsc --noEmit
    npm test
    npx wrangler deploy --dry-run --outdir dist

## License

Apache-2.0. See LICENSE and NOTICE.
