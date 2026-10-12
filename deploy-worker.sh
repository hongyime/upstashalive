#!/usr/bin/env bash
set -euo pipefail

required_vars=(
  UPSTASH_REDIS_REST_URL_SGCONNECTSPHERE
  UPSTASH_REDIS_REST_TOKEN_SGCONNECTSPHERE
  UPSTASH_REDIS_REST_URL_SWIPERBOXD
  UPSTASH_REDIS_REST_TOKEN_SWIPERBOXD
  PING_SECRET
)

# DISCORD_WEBHOOK_URL is optional: the Worker skips Discord alerts when unset.
optional_vars=(
  DISCORD_WEBHOOK_URL
)
missing_vars=()

for name in "${required_vars[@]}"; do
  value="$(printenv "$name" || true)"
  if [[ -z "$value" ]]; then
    missing_vars+=("$name")
  fi
done

if (( ${#missing_vars[@]} > 0 )); then
  printf 'Missing required environment variables: %s\n' "${missing_vars[*]}" >&2
  exit 1
fi

upstash_secret_names=()
while IFS= read -r name; do
  case "$name" in
    UPSTASH_REDIS_REST_URL_*|UPSTASH_REDIS_REST_TOKEN_*)
      upstash_secret_names+=("$name")
      ;;
  esac
done < <(compgen -e)

secret_names=("${upstash_secret_names[@]}" PING_SECRET)
for name in "${optional_vars[@]}"; do
  if [[ -n "$(printenv "$name" || true)" ]]; then
    secret_names+=("$name")
  fi
done

printf '1. Logging into Cloudflare (this may open your browser)...\n'
npx wrangler login

printf '2. Deploying the Cloudflare Worker...\n'
npx wrangler deploy

printf '3. Setting Worker secrets from the process environment...\n'
for name in "${secret_names[@]}"; do
  value="$(printenv "$name")"
  printf 'Setting %s...\n' "$name"
  printf '%s' "$value" | npx wrangler secret put "$name"
done

printf 'Worker deployment and secret configuration completed.\n'
