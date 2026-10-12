/**
 * Upstash Redis keep-alive Cloudflare Worker.
 *
 * Runs daily at 08:17 UTC. Each configured database receives a real SET and
 * matching GET through the Upstash REST API. The SET value expires after seven
 * days, keeping the maintenance keyspace small.
 */

export interface Env {
  UPSTASH_REDIS_REST_URL_SGCONNECTSPHERE?: string;
  UPSTASH_REDIS_REST_TOKEN_SGCONNECTSPHERE?: string;
  UPSTASH_REDIS_REST_URL_SWIPERBOXD?: string;
  UPSTASH_REDIS_REST_TOKEN_SWIPERBOXD?: string;
  PING_SECRET?: string;
  DISCORD_WEBHOOK_URL?: string;
}

interface DatabaseConfig {
  name: string;
  urlEnv: keyof Env;
  tokenEnv: keyof Env;
}

const DATABASES: DatabaseConfig[] = [
  {
    name: "sgconnectsphere",
    urlEnv: "UPSTASH_REDIS_REST_URL_SGCONNECTSPHERE",
    tokenEnv: "UPSTASH_REDIS_REST_TOKEN_SGCONNECTSPHERE",
  },
  {
    name: "swiperboxd",
    urlEnv: "UPSTASH_REDIS_REST_URL_SWIPERBOXD",
    tokenEnv: "UPSTASH_REDIS_REST_TOKEN_SWIPERBOXD",
  },
];

const PING_KEY = "upstashkeepalive:ping";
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

async function getResult(response: Response): Promise<unknown> {
  try {
    const payload = (await response.json()) as UpstashReply;
    return payload.result;
  } catch {
    return undefined;
  }
}

async function pingDatabase(database: DatabaseConfig, env: Env): Promise<PingResult> {
  const startedAt = Date.now();
  const urlValue = env[database.urlEnv];
  const token = env[database.tokenEnv];

  if (!urlValue?.trim() || !token?.trim()) {
    return {
      name: database.name,
      status: "skipped_no_config",
      durationMs: Date.now() - startedAt,
    };
  }

  const baseUrl = urlValue.trim().replace(/\/+$/, "");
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
    writeResponse = await fetch(writeUrl, { method: "POST", headers });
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

  let readResponse: Response;
  try {
    readResponse = await fetch(baseUrl + "/get/" + PING_KEY, {
      method: "GET",
      headers,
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

async function pingAll(env: Env): Promise<PingResult[]> {
  return Promise.all(DATABASES.map((database) => pingDatabase(database, env)));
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
  const content = ["**upstashkeepalive** reported non-OK databases:", ...lines].join("\n");

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
    if (!response.ok) {
      console.error(JSON.stringify({ event: "discord_delivery_failed", status: response.status }));
    }
  } catch {
    console.error(JSON.stringify({ event: "discord_delivery_failed" }));
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderStatusPage(): string {
  const databaseRows = DATABASES.map((database) => "<li>" + escapeHtml(database.name) + "</li>").join("");
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    "  <title>upstashkeepalive</title>",
    "  <style>body{font:16px system-ui,sans-serif;max-width:42rem;margin:3rem auto;padding:0 1rem;color:#17212b}code{background:#f2f4f7;padding:.15rem .35rem;border-radius:.25rem}</style>",
    "</head>",
    "<body>",
    "  <h1>upstashkeepalive</h1>",
    "  <p>Cloudflare Worker that writes and reads one short-lived keepalive key per configured Upstash Redis database.</p>",
    "  <p>Daily schedule: 08:17 UTC. Manual probes require the <code>/ping</code> secret.</p>",
    "  <h2>Databases</h2>",
    "  <ul>" + databaseRows + "</ul>",
    "</body>",
    "</html>",
  ].join(String.fromCharCode(10));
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
      const expected = env.PING_SECRET;
      if (!expected?.trim()) {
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

    return new Response(renderStatusPage(), {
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
