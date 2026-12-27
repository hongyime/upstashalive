/**
 * Upstash Redis keep-alive Cloudflare Worker.
 *
 * Runs daily at 08:17 UTC. Each configured database receives a real SET and
 * matching GET through the Upstash REST API. The SET value expires after seven
 * days, keeping the maintenance keyspace small.
 *
 * Databases come from the static DATABASES registry, plus optional account
 * discovery: each UPSTASH_ACCOUNT_<LABEL>_EMAIL / _API_KEY secret pair lists
 * that account's databases via the Upstash Developer API and pings the active
 * ones. Discovery failures never block the static fallback, and management
 * responses (which contain tokens) are never logged or returned. A free
 * Upstash account holds only one database, so discovery is what lets many
 * free accounts be kept alive without a code change per database.
 */

export interface Env {
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  UPSTASH_REDIS_REST_URL_SGCONNECTSPHERE?: string;
  UPSTASH_REDIS_REST_TOKEN_SGCONNECTSPHERE?: string;
  PING_SECRET?: string;
  DISCORD_WEBHOOK_URL?: string;
  [key: string]: string | undefined;
}

export interface DatabaseConfig {
  name: string;
  urlEnv: keyof Env;
  tokenEnv: keyof Env;
}

const DATABASES: DatabaseConfig[] = [
  {
    name: "theprawnsplit",
    urlEnv: "UPSTASH_REDIS_REST_URL",
    tokenEnv: "UPSTASH_REDIS_REST_TOKEN",
  },
];

const PING_KEY = "upstashalive:ping";
const PING_TTL_SECONDS = 604800;

type PingStatus =
  | "ok"
  | "write_fail"
  | "read_fail"
  | "skipped_no_config"
  | "network_error";

interface PingResult {
  name: string;
  status: PingStatus;
  writeStatus?: number;
  readStatus?: number;
  durationMs: number;
}

interface UpstashReply {
  result?: unknown;
}

export async function getResult(response: Response): Promise<unknown> {
  try {
    const payload = (await response.json()) as UpstashReply;
    return payload.result;
  } catch {
    return undefined;
  }
}

interface PingTarget {
  name: string;
  url: string;
  token: string;
}

const STATIC_URL_PATTERN = /^UPSTASH_REDIS_REST_URL_([A-Z][A-Z0-9_]*)$/;
const STATIC_TOKEN_PATTERN = /^UPSTASH_REDIS_REST_TOKEN_([A-Z][A-Z0-9_]*)$/;

export function discoverStaticDatabases(
  env: Env,
  known: DatabaseConfig[] = DATABASES,
): DatabaseConfig[] {
  const knownEnvNames = new Set(known.flatMap((database) => [database.urlEnv, database.tokenEnv]));
  const suffixes = new Set<string>();
  for (const key of Object.keys(env)) {
    const match = STATIC_URL_PATTERN.exec(key) ?? STATIC_TOKEN_PATTERN.exec(key);
    if (match) suffixes.add(match[1]);
  }
  return [...suffixes]
    .sort((a, b) => a.localeCompare(b))
    .filter(
      (suffix) =>
        !knownEnvNames.has(`UPSTASH_REDIS_REST_URL_${suffix}`) &&
        !knownEnvNames.has(`UPSTASH_REDIS_REST_TOKEN_${suffix}`),
    )
    .map((suffix) => ({
      name: suffix.toLowerCase().replace(/_/g, "-"),
      urlEnv: `UPSTASH_REDIS_REST_URL_${suffix}`,
      tokenEnv: `UPSTASH_REDIS_REST_TOKEN_${suffix}`,
    }));
}

const MANAGEMENT_DATABASES_URL = "https://api.upstash.com/v2/redis/databases";
const ACCOUNT_EMAIL_PATTERN = /^UPSTASH_ACCOUNT_([A-Z][A-Z0-9_]*)_EMAIL$/;
const ACCOUNT_API_KEY_PATTERN = /^UPSTASH_ACCOUNT_([A-Z][A-Z0-9_]*)_API_KEY$/;

export interface AccountConfig {
  label: string;
  emailEnv: string;
  apiKeyEnv: string;
}

export function discoverAccounts(env: Env): AccountConfig[] {
  const suffixes = new Map<string, { emailEnv?: string; apiKeyEnv?: string }>();
  for (const key of Object.keys(env)) {
    const emailMatch = ACCOUNT_EMAIL_PATTERN.exec(key);
    const apiKeyMatch = emailMatch ? null : ACCOUNT_API_KEY_PATTERN.exec(key);
    const suffix = emailMatch?.[1] ?? apiKeyMatch?.[1];
    if (!suffix) continue;
    const entry = suffixes.get(suffix) ?? {};
    if (emailMatch) entry.emailEnv = key;
    else entry.apiKeyEnv = key;
    suffixes.set(suffix, entry);
  }
  return [...suffixes.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([suffix, entry]) => ({
      label: suffix.toLowerCase(),
      emailEnv: entry.emailEnv ?? `UPSTASH_ACCOUNT_${suffix}_EMAIL`,
      apiKeyEnv: entry.apiKeyEnv ?? `UPSTASH_ACCOUNT_${suffix}_API_KEY`,
    }));
}

export function restUrlFromEndpoint(endpoint: string): string {
  const value = endpoint.trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(value)) return value;
  if (/(^|\.)upstash\.io$/i.test(value)) return "https://" + value;
  return "https://" + value + ".upstash.io";
}

interface ManagementDatabase {
  database_id?: unknown;
  database_name?: unknown;
  state?: unknown;
  endpoint?: unknown;
  rest_token?: unknown;
}

function textField(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

async function listAccountDatabases(
  label: string,
  email: string,
  apiKey: string,
): Promise<ManagementDatabase[] | null> {
  let response: Response;
  try {
    response = await fetch(MANAGEMENT_DATABASES_URL, {
      method: "GET",
      headers: { Authorization: "Basic " + btoa(email + ":" + apiKey) },
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    console.error(JSON.stringify({ event: "account_discovery_failed", account: label }));
    return null;
  }
  if (!response.ok) {
    console.error(JSON.stringify({ event: "account_discovery_failed", account: label, status: response.status }));
    return null;
  }
  try {
    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) throw new Error("invalid management response");
    return payload as ManagementDatabase[];
  } catch {
    console.error(JSON.stringify({ event: "account_discovery_failed", account: label }));
    return null;
  }
}

async function pingDatabase(database: PingTarget): Promise<PingResult> {
  const startedAt = Date.now();
  const token = database.token;
  const baseUrl = database.url;
  const timestamp = new Date().toISOString();
  const headers = { Authorization: "Bearer " + token };
  const writeUrl =
    baseUrl +
    "/set/" +
    PING_KEY +
    "/" +
    encodeURIComponent(timestamp) +
    "/EX/" +
    PING_TTL_SECONDS;

  let writeResponse: Response;
  try {
    writeResponse = await fetch(writeUrl, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return {
      name: database.name,
      status: "network_error",
      durationMs: Date.now() - startedAt,
    };
  }

  if (!writeResponse.ok || (await getResult(writeResponse)) !== "OK") {
    return {
      name: database.name,
      status: "write_fail",
      writeStatus: writeResponse.status,
      durationMs: Date.now() - startedAt,
    };
  }

  // Upstash replicas are eventually consistent; the write's sync token makes
  // the read-back reflect the write instead of a stale replica value.
  const syncToken = writeResponse.headers.get("upstash-sync-token");
  const readHeaders = syncToken ? { ...headers, "upstash-sync-token": syncToken } : headers;

  let readResponse: Response;
  try {
    readResponse = await fetch(baseUrl + "/get/" + PING_KEY, {
      method: "GET",
      headers: readHeaders,
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return {
      name: database.name,
      status: "network_error",
      writeStatus: writeResponse.status,
      durationMs: Date.now() - startedAt,
    };
  }

  if (!readResponse.ok || (await getResult(readResponse)) !== timestamp) {
    return {
      name: database.name,
      status: "read_fail",
      writeStatus: writeResponse.status,
      readStatus: readResponse.status,
      durationMs: Date.now() - startedAt,
    };
  }

  return {
    name: database.name,
    status: "ok",
    writeStatus: writeResponse.status,
    readStatus: readResponse.status,
    durationMs: Date.now() - startedAt,
  };
}

interface TargetResolution {
  targets: PingTarget[];
  extraResults: PingResult[];
}

export async function resolveTargets(
  env: Env,
  databases: DatabaseConfig[] = DATABASES,
): Promise<TargetResolution> {
  const extraResults: PingResult[] = [];
  const staticTargets: PingTarget[] = [];
  const staticByUrl = new Map<string, PingTarget>();

  const effectiveDatabases = [...databases, ...discoverStaticDatabases(env, databases)];
  for (const database of effectiveDatabases) {
    const url = env[database.urlEnv]?.trim().replace(/\/+$/, "");
    const token = env[database.tokenEnv]?.trim();
    if (!url || !token) {
      extraResults.push({ name: database.name, status: "skipped_no_config", durationMs: 0 });
      continue;
    }
    const target: PingTarget = { name: database.name, url, token };
    staticTargets.push(target);
    if (!staticByUrl.has(url)) staticByUrl.set(url, target);
  }

  const discoveredTargets: PingTarget[] = [];
  const discoveredUrls = new Set<string>();

  for (const account of discoverAccounts(env)) {
    const startedAt = Date.now();
    const accountResult = (status: PingStatus): PingResult => ({
      name: `account:${account.label}`,
      status,
      durationMs: Date.now() - startedAt,
    });
    const email = env[account.emailEnv]?.trim();
    const apiKey = env[account.apiKeyEnv]?.trim();
    if (!email || !apiKey) {
      extraResults.push(accountResult("skipped_no_config"));
      continue;
    }

    const listed = await listAccountDatabases(account.label, email, apiKey);
    if (listed === null) {
      extraResults.push(accountResult("network_error"));
      continue;
    }

    const active = listed.filter((database) => textField(database.state) === "active");
    if (active.length === 0) {
      extraResults.push(accountResult("skipped_no_config"));
      continue;
    }

    for (const database of active) {
      const rawName =
        textField(database.database_name).replace(/[\r\n]+/g, " ") ||
        textField(database.database_id).replace(/[\r\n]+/g, " ") ||
        "unnamed";
      const name = `${account.label}/${rawName}`;
      const endpoint = textField(database.endpoint);
      if (!endpoint) {
        extraResults.push({
          name,
          status: "skipped_no_config",
          durationMs: Date.now() - startedAt,
        });
        continue;
      }
      const url = restUrlFromEndpoint(endpoint);
      const discoveredToken = textField(database.rest_token);
      const staticTarget = staticByUrl.get(url);
      if (staticTarget) {
        // Discovery returns the account's current REST token, so it refreshes
        // a static pair whose token was rotated in the Upstash console.
        // No token in the response (credential protection) keeps the static one.
        if (discoveredToken) staticTarget.token = discoveredToken;
        continue;
      }
      if (discoveredUrls.has(url)) continue;
      const token = discoveredToken;
      if (!token) {
        extraResults.push({
          name,
          status: "skipped_no_config",
          durationMs: Date.now() - startedAt,
        });
        continue;
      }
      discoveredTargets.push({ name, url, token });
      discoveredUrls.add(url);
    }
  }

  return { targets: [...staticTargets, ...discoveredTargets], extraResults };
}

export async function pingAll(env: Env, databases: DatabaseConfig[] = DATABASES): Promise<PingResult[]> {
  const { targets, extraResults } = await resolveTargets(env, databases);
  const results = await Promise.all(targets.map((target) => pingDatabase(target)));
  return [...results, ...extraResults];
}

async function notifyDiscord(env: Env, results: PingResult[]): Promise<void> {
  const webhookUrl = env.DISCORD_WEBHOOK_URL?.trim();
  const failures = results.filter((result) => result.status !== "ok");
  if (!webhookUrl || failures.length === 0) return;

  const lines = failures.map((result) => {
    const statusCodes = [
      result.writeStatus === undefined ? "" : "write=" + result.writeStatus,
      result.readStatus === undefined ? "" : "read=" + result.readStatus,
    ]
      .filter(Boolean)
      .join(" ");
    return "❌ " + result.name + " — " + result.status + (statusCodes ? " (" + statusCodes + ")" : "");
  });
  const content = ["**upstashalive** reported non-OK databases:", ...lines].join("\n");

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      console.error(JSON.stringify({ event: "discord_delivery_failed", status: response.status }));
    }
  } catch {
    console.error(JSON.stringify({ event: "discord_delivery_failed" }));
  }
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderStatusPage(env: Env = {}): string {
  const names = [
    ...new Set([
      ...DATABASES.map((database) => database.name),
      ...discoverStaticDatabases(env).map((database) => database.name),
    ]),
  ];
  const databaseRows = names.map((name) => "<li>" + escapeHtml(name) + "</li>").join("");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    "  <title>upstashalive</title>",
    "  <style>body{font:16px system-ui,sans-serif;max-width:42rem;margin:3rem auto;padding:0 1rem;color:#17212b}code{background:#f2f4f7;padding:.15rem .35rem;border-radius:.25rem}</style>",
    "</head>",
    "<body>",
    "  <main>",
    "    <h1>upstashalive</h1>",
    "    <p>Cloudflare Worker that writes and reads one short-lived keepalive key per configured Upstash Redis database.</p>",
    "    <p>Daily schedule: 08:17 UTC. Manual probes require the <code>/ping</code> secret.</p>",
    "    <h2>Databases</h2>",
    "    <ul>" + databaseRows + "</ul>",
    "  </main>",
    "</body>",
    "</html>",
  ].join("\n");
}

async function secretMatches(candidate: string, expected: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [candidateHash, expectedHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(candidate)),
    crypto.subtle.digest("SHA-256", encoder.encode(expected)),
  ]);
  const candidateBytes = new Uint8Array(candidateHash);
  const expectedBytes = new Uint8Array(expectedHash);
  let difference = 0;
  for (let index = 0; index < candidateBytes.length; index += 1) {
    difference |= candidateBytes[index] ^ expectedBytes[index];
  }
  return difference === 0;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const responseHeaders = { "Cache-Control": "no-store" };

    if (url.pathname === "/ping") {
      const expected = env.PING_SECRET?.trim();
      if (!expected) {
        return new Response("Manual probes are not configured", {
          status: 503,
          headers: responseHeaders,
        });
      }

      const provided = url.searchParams.get("secret");
      if (provided === null || !(await secretMatches(provided, expected))) {
        return new Response("Unauthorized", { status: 401, headers: responseHeaders });
      }

      const results = await pingAll(env);
      return new Response(
        JSON.stringify({ ranAt: new Date().toISOString(), results }, null, 2),
        {
          headers: { ...responseHeaders, "Content-Type": "application/json; charset=utf-8" },
        },
      );
    }

    if (url.pathname === "/health") {
      return new Response("ok", {
        headers: { ...responseHeaders, "Content-Type": "text/plain; charset=utf-8" },
      });
    }

    return new Response(renderStatusPage(env), {
      headers: { ...responseHeaders, "Content-Type": "text/html; charset=utf-8" },
    });
  },

  async scheduled(
    event: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    const results = await pingAll(env);
    console.log(
      JSON.stringify({
        event: "scheduled_run",
        cron: event.cron,
        scheduledTime: new Date(event.scheduledTime).toISOString(),
      }),
    );
    for (const result of results) {
      console.log(
        JSON.stringify({
          event: "database_ping",
          database: result.name,
          status: result.status,
          writeStatus: result.writeStatus,
          readStatus: result.readStatus,
          durationMs: result.durationMs,
        }),
      );
    }
    ctx.waitUntil(notifyDiscord(env, results));
  },
} satisfies ExportedHandler<Env>;
