import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.ts";

const PING_SECRET = "synthetic-ping-secret";
const WEBHOOK_URL = "https://discord.invalid/webhook-synthetic";
const DB_URL = "https://theprawnsplit.redis.invalid";
const DB_TOKEN = "synthetic-token-theprawnsplit";
const STATUSES = new Set(["ok", "write_fail", "read_fail", "skipped_no_config", "network_error"]);
const SECRETS = [PING_SECRET, WEBHOOK_URL, DB_URL, DB_TOKEN];

function env(overrides = {}) {
  return {
    PING_SECRET,
    DISCORD_WEBHOOK_URL: WEBHOOK_URL,
    UPSTASH_REDIS_REST_URL: DB_URL,
    UPSTASH_REDIS_REST_TOKEN: DB_TOKEN,
    ...overrides,
  };
}

function stubUpstash(t, calls = []) {
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const requestUrl = String(input);
    const method = init.method ?? "GET";
    calls.push({ url: requestUrl, method, headers: new Headers(init.headers), body: init.body });

    if (requestUrl === WEBHOOK_URL) {
      return new Response(null, { status: 204 });
    }
    if (method === "POST") {
      return new Response(JSON.stringify({ result: "OK" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const write = calls.find((call) => call.method === "POST" && call.url !== WEBHOOK_URL);
    const value = write ? decodeURIComponent(new URL(write.url).pathname.split("/")[3]) : undefined;
    return new Response(JSON.stringify({ result: value }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return calls;
}

test("contract: /ping response shape, cache headers, and content type", async (t) => {
  const calls = stubUpstash(t);
  const response = await worker.fetch(new Request("https://worker.invalid/ping?secret=" + PING_SECRET), env());
  const payload = await response.json();
  const output = JSON.stringify(payload);

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.match(response.headers.get("Content-Type"), /^application\/json; charset=utf-8$/);

  assert.equal(typeof payload.ranAt, "string");
  assert.equal(Number.isNaN(Date.parse(payload.ranAt)), false);
  assert.ok(Array.isArray(payload.results));
  assert.equal(payload.results.length, 1);

  const [result] = payload.results;
  assert.deepEqual(Object.keys(result).sort(), ["durationMs", "name", "readStatus", "status", "writeStatus"].sort());
  assert.equal(result.name, "theprawnsplit");
  assert.ok(STATUSES.has(result.status));
  assert.equal(result.status, "ok");
  assert.equal(typeof result.durationMs, "number");
  assert.ok(result.durationMs >= 0);
  assert.equal(result.writeStatus, 200);
  assert.equal(result.readStatus, 200);

  const redis = calls.filter((call) => call.url !== WEBHOOK_URL);
  assert.equal(redis.length, 2);
  assert.equal(redis[0].method, "POST");
  assert.equal(redis[1].method, "GET");

  const writeUrl = new URL(redis[0].url);
  const parts = writeUrl.pathname.split("/");
  assert.equal(parts[1], "set");
  assert.equal(parts[2], "upstashalive:ping");
  assert.match(decodeURIComponent(parts[3]), /^\d{4}-\d{2}-\d{2}T.*Z$/);
  assert.deepEqual(parts.slice(4), ["EX", "604800"]);
  assert.equal(new URL(redis[1].url).pathname, "/get/upstashalive:ping");
  assert.equal(redis[0].headers.get("Authorization"), "Bearer " + DB_TOKEN);
  assert.equal(redis[1].headers.get("Authorization"), "Bearer " + DB_TOKEN);

  for (const secret of SECRETS) assert.equal(output.includes(secret), false, "secret leaked in /ping");
});

test("contract: /ping skipped_no_config has no optional status fields and no upstream calls", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async () => new Response("{}", { status: 200 }));
  const response = await worker.fetch(new Request("https://worker.invalid/ping?secret=" + PING_SECRET), { PING_SECRET });
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.deepEqual(
    payload.results.map((r) => [r.name, r.status]),
    [["theprawnsplit", "skipped_no_config"]],
  );
  assert.deepEqual(Object.keys(payload.results[0]).sort(), ["durationMs", "name", "status"].sort());
  assert.equal(calls.length, 0);
});

test("contract: /health exact body and headers", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async () => {
    calls.push(1);
    return new Response("{}", { status: 200 });
  });
  const response = await worker.fetch(new Request("https://worker.invalid/health"), env());

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.match(response.headers.get("Content-Type"), /^text\/plain; charset=utf-8$/);
  assert.equal(calls.length, 0);
});

test("contract: /ping auth failures do not probe upstream", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async () => {
    calls.push(1);
    return new Response("{}", { status: 200 });
  });

  const wrong = await worker.fetch(new Request("https://worker.invalid/ping?secret=wrong"), env());
  const missing = await worker.fetch(new Request("https://worker.invalid/ping"), env());
  const unconfigured = await worker.fetch(new Request("https://worker.invalid/ping?secret=x"), env({ PING_SECRET: "" }));

  assert.equal(wrong.status, 401);
  assert.equal(await wrong.text(), "Unauthorized");
  assert.equal(missing.status, 401);
  assert.equal(unconfigured.status, 503);
  assert.equal(unconfigured.headers.get("Cache-Control"), "no-store");
  assert.equal(calls.length, 0);
});

test("contract: root status page stable HTML shape", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async () => {
    calls.push(1);
    return new Response("{}", { status: 200 });
  });
  const response = await worker.fetch(new Request("https://worker.invalid/"), env());
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.match(response.headers.get("Content-Type"), /^text\/html; charset=utf-8$/);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<h1>upstashalive<\/h1>/);
  assert.match(html, /<h2>Databases<\/h2>/);
  assert.match(html, /<li>theprawnsplit<\/li>/);
  assert.match(html, /Daily schedule: 08:17 UTC/);
  assert.equal(calls.length, 0);
});

test("contract: Discord failure webhook receives JSON { content } and no secrets", async (t) => {
  const discord = [];
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const requestUrl = String(input);
    const method = init.method ?? "GET";
    if (requestUrl === WEBHOOK_URL) {
      discord.push({ method, headers: new Headers(init.headers), body: JSON.parse(String(init.body)) });
      return new Response(null, { status: 204 });
    }
    if (method === "POST") return new Response("upstream " + SECRETS.join(" "), { status: 503 });
    return new Response(JSON.stringify({ result: null }), { status: 200 });
  });

  const pending = [];
  await worker.scheduled(
    { cron: "17 8 * * *", scheduledTime: Date.now() },
    env(),
    { waitUntil: (promise) => pending.push(promise) },
  );
  await Promise.all(pending);

  assert.equal(discord.length, 1);
  assert.equal(discord[0].method, "POST");
  assert.match(discord[0].headers.get("Content-Type"), /^application\/json$/);
  assert.deepEqual(Object.keys(discord[0].body), ["content"]);
  assert.equal(typeof discord[0].body.content, "string");
  assert.match(discord[0].body.content, /\*\*upstashalive\*\*/);
  assert.match(discord[0].body.content, /theprawnsplit/);
  assert.match(discord[0].body.content, /write_fail/);
  assert.match(discord[0].body.content, /write=503/);
  const output = JSON.stringify(discord[0].body);
  for (const secret of SECRETS) assert.equal(output.includes(secret), false, "secret leaked to Discord");
});
