import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.ts";

const PING_SECRET = "synthetic-ping-secret";
const DB_URL = "https://theprawnsplit.redis.invalid";
const DB_TOKEN = "synthetic-token-theprawnsplit";

function env() {
  return {
    PING_SECRET,
    UPSTASH_REDIS_REST_URL: DB_URL,
    UPSTASH_REDIS_REST_TOKEN: DB_TOKEN,
  };
}

test("regression snapshot: root status page output", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 200 }));
  const response = await worker.fetch(new Request("https://worker.invalid/"), env());
  const html = await response.text();

  assert.equal(
    html,
    [
      "<!doctype html>",
      '<html lang="en">',
      "<head>",
      '  <meta charset="utf-8">',
      '  <meta name="viewport" content="width=device-width, initial-scale=1">',
      "  <title>upstashalive</title>",
      '  <style>body{font:16px system-ui,sans-serif;max-width:42rem;margin:3rem auto;padding:0 1rem;color:#17212b}code{background:#f2f4f7;padding:.15rem .35rem;border-radius:.25rem}</style>',
      "</head>",
      "<body>",
      "  <main>",
      "    <h1>upstashalive</h1>",
      "    <p>Cloudflare Worker that writes and reads one short-lived keepalive key per configured Upstash Redis database.</p>",
      "    <p>Daily schedule: 08:17 UTC. Manual probes require the <code>/ping</code> secret.</p>",
      "    <h2>Databases</h2>",
      "    <ul><li>theprawnsplit</li></ul>",
      "  </main>",
      "</body>",
      "</html>",
    ].join("\n"),
  );
});

test("regression snapshot: /ping JSON sans volatile fields", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const method = init.method ?? "GET";
    calls.push({ url: String(input), method });
    if (method === "POST") {
      return new Response(JSON.stringify({ result: "OK" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const post = calls.find((call) => call.method === "POST");
    const value = decodeURIComponent(new URL(post.url).pathname.split("/")[3]);
    return new Response(JSON.stringify({ result: value }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const response = await worker.fetch(new Request("https://worker.invalid/ping?secret=" + PING_SECRET), env());
  const payload = await response.json();

  const sanitized = {
    results: payload.results.map((r) => ({
      name: r.name,
      status: r.status,
      writeStatus: r.writeStatus,
      readStatus: r.readStatus,
    })),
  };
  assert.deepEqual(sanitized, {
    results: [{ name: "theprawnsplit", status: "ok", writeStatus: 200, readStatus: 200 }],
  });
});

test("regression snapshot: scheduled logs and Discord content sans volatile fields", async (t) => {
  const logs = [];
  const errors = [];
  const discord = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  t.mock.method(console, "error", (...args) => errors.push(args.join(" ")));
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const requestUrl = String(input);
    const method = init.method ?? "GET";
    if (requestUrl === "https://discord.invalid/webhook-synthetic") {
      discord.push(JSON.parse(String(init.body)).content);
      return new Response(null, { status: 204 });
    }
    if (method === "POST") {
      return new Response(JSON.stringify({ result: "OK" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(JSON.stringify({ result: null }), { status: 200 });
  });

  const pending = [];
  await worker.scheduled(
    { cron: "17 8 * * *", scheduledTime: 0 },
    { ...env(), DISCORD_WEBHOOK_URL: "https://discord.invalid/webhook-synthetic" },
    { waitUntil: (promise) => pending.push(promise) },
  );
  await Promise.all(pending);

  const parsedLogs = logs.map((line) => {
    const entry = JSON.parse(line);
    if (entry.event === "scheduled_run") {
      return { event: entry.event, cron: entry.cron };
    }
    return {
      event: entry.event,
      database: entry.database,
      status: entry.status,
      writeStatus: entry.writeStatus,
      readStatus: entry.readStatus,
    };
  });

  assert.deepEqual(parsedLogs, [
    { event: "scheduled_run", cron: "17 8 * * *" },
    { event: "database_ping", database: "theprawnsplit", status: "read_fail", writeStatus: 200, readStatus: 200 },
  ]);
  assert.deepEqual(errors, []);
  assert.deepEqual(discord, [
    "**upstashalive** reported non-OK databases:\n❌ theprawnsplit — read_fail (write=200 read=200)",
  ]);
  const output = JSON.stringify({ logs, errors, discord });
  for (const secret of [PING_SECRET, DB_URL, DB_TOKEN, "https://discord.invalid/webhook-synthetic"]) {
    assert.equal(output.includes(secret), false, "secret leaked");
  }
});
