import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.ts";

const PING_SECRET = "synthetic-ping-secret";
const DB_URL = "https://theprawnsplit.redis.invalid";
const DB_TOKEN = "synthetic-token-theprawnsplit";
const WEBHOOK_URL = "https://discord.invalid/webhook-synthetic";

test("scheduled trigger E2E: cron, pingAll, logs, ctx.waitUntil, Discord, no secret leak", async (t) => {
  const logs = [];
  const errors = [];
  const discord = [];
  const calls = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  t.mock.method(console, "error", (...args) => errors.push(args.join(" ")));
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const requestUrl = String(input);
    const method = init.method ?? "GET";
    calls.push({ url: requestUrl, method, headers: new Headers(init.headers), body: init.body });
    if (requestUrl === WEBHOOK_URL) {
      discord.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    if (method === "POST") {
      return new Response(JSON.stringify({ result: "OK" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const post = calls.find((call) => call.method === "POST" && call.url !== WEBHOOK_URL);
    const value = decodeURIComponent(new URL(post.url).pathname.split("/")[3]);
    return new Response(JSON.stringify({ result: value }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const pending = [];
  await worker.scheduled(
    { cron: "17 8 * * *", scheduledTime: 0 },
    {
      PING_SECRET,
      DISCORD_WEBHOOK_URL: WEBHOOK_URL,
      UPSTASH_REDIS_REST_URL: DB_URL,
      UPSTASH_REDIS_REST_TOKEN: DB_TOKEN,
    },
    { waitUntil: (promise) => pending.push(promise) },
  );

  assert.equal(pending.length, 1); // notifyDiscord is scheduled via ctx.waitUntil
  await Promise.all(pending);

  const redis = calls.filter((call) => call.url !== WEBHOOK_URL);
  assert.deepEqual(redis.map((call) => call.method), ["POST", "GET"]);
  assert.equal(new URL(redis[0].url).pathname.split("/")[2], "upstashalive:ping");
  assert.equal(redis[0].headers.get("Authorization"), "Bearer " + DB_TOKEN);

  const parsedLogs = logs.map((line) => JSON.parse(line));
  assert.deepEqual(parsedLogs[0], { event: "scheduled_run", cron: "17 8 * * *", scheduledTime: "1970-01-01T00:00:00.000Z" });
  assert.equal(parsedLogs.length, 2);
  assert.equal(parsedLogs[1].event, "database_ping");
  assert.equal(parsedLogs[1].database, "theprawnsplit");
  assert.equal(parsedLogs[1].status, "ok");
  assert.equal(parsedLogs[1].writeStatus, 200);
  assert.equal(parsedLogs[1].readStatus, 200);
  assert.equal(typeof parsedLogs[1].durationMs, "number");
  assert.ok(parsedLogs[1].durationMs >= 0);
  assert.deepEqual(errors, []);
  assert.deepEqual(discord, []); // no Discord call on success

  const output = JSON.stringify({ logs, errors, discord });
  for (const secret of [PING_SECRET, DB_URL, DB_TOKEN, WEBHOOK_URL]) {
    assert.equal(output.includes(secret), false, "secret leaked");
  }
});

test("scheduled trigger E2E: no secret leak on failure + Discord waitUntil", async (t) => {
  const logs = [];
  const errors = [];
  const discord = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  t.mock.method(console, "error", (...args) => errors.push(args.join(" ")));
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const requestUrl = String(input);
    const method = init.method ?? "GET";
    if (requestUrl === WEBHOOK_URL) {
      discord.push(JSON.parse(String(init.body)));
      return new Response(null, { status: 204 });
    }
    if (method === "POST") return new Response("boom " + DB_TOKEN, { status: 503 });
    return new Response(JSON.stringify({ result: null }), { status: 200 });
  });

  const pending = [];
  await worker.scheduled(
    { cron: "17 8 * * *", scheduledTime: 0 },
    {
      PING_SECRET,
      DISCORD_WEBHOOK_URL: WEBHOOK_URL,
      UPSTASH_REDIS_REST_URL: DB_URL,
      UPSTASH_REDIS_REST_TOKEN: DB_TOKEN,
    },
    { waitUntil: (promise) => pending.push(promise) },
  );
  await Promise.all(pending);

  assert.equal(pending.length, 1);
  assert.equal(discord.length, 1);
  assert.match(discord[0].content, /write_fail/);
  const output = JSON.stringify({ logs, errors, discord });
  for (const secret of [PING_SECRET, DB_URL, DB_TOKEN, WEBHOOK_URL]) {
    assert.equal(output.includes(secret), false, "secret leaked");
  }
});
