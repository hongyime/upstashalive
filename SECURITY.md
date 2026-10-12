# Security Policy

## Reporting a Vulnerability

Do not open a public GitHub issue for security vulnerabilities.

Report vulnerabilities privately using this repository's GitHub Report a
vulnerability option, when available. Otherwise, open an issue asking for a
private reporting channel without sharing vulnerability details.

Please include a description, steps to reproduce, and potential impact. Allow
reasonable time for a fix before public disclosure.

## Automated Security

- TruffleHog scans changes for accidentally committed secrets.
- CodeQL and Semgrep provide static analysis.
- Dependabot tracks GitHub Actions and npm dependencies.

## Worker Secrets

Upstash REST URLs and tokens, PING_SECRET, and DISCORD_WEBHOOK_URL belong in
Cloudflare Worker secrets. Use deploy-worker.sh or Wrangler's secret commands
to configure them. Never commit these values, .env files, or local Wrangler
secret files.

The Worker reports database names, statuses, HTTP status codes, and durations.
It does not include REST URLs, tokens, ping secrets, webhook URLs, or upstream
response bodies in logs or HTTP responses.
