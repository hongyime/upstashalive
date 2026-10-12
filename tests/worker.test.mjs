import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.ts";

const PING_SECRET = "synthetic-ping-secret";
const WEBHOOK_URL = "https://discord.invalid/webhook-synthetic";
const DATABASES = [
  {
    name: "sgconnectsphere",
    host: "sgconnectsphere.redis.invalid",
    urlEnv: "UPSTASH_REDIS_REST_URL_SGCONNECTSPHERE",
    tokenEnv: "UPSTASH_REDIS_REST_TOKEN_SGCONNECTSPHERE",
    url: "https://sgconnectsphere.redis.invalid",
    token: "synthetic-token-sgconnectsphere",
  },
  {
    name: "swiperboxd",
    host: "swiperboxd.redis.invalid",
    urlEnv: "UPSTASH_REDIS_REST_URL_SWIPERBOXD",
    tokenEnv: "UPSTASH_REDIS_REST_TOKEN_SWIPERBOXD",
    url: "https://swiperboxd.redis.invalid",
    token: "synthetic-token-swiperboxd",
  },
];
const SECRET_VALUES = [
  PING_SECRET,
  WEBHOOK_URL,
  ...DATABASES.flatMap((database) => [database.url, database.token]),
];

function configuredEnv(overrides = {}) {
  return {
    PING_SECRET,
    DISCORD_WEBHOOK_URL: WEBHOOK_URL,
    ...Object.fromEntries(
      DATABASES.flatMap((database) => [
        [database.urlEnv, database.url],
        [database.tokenEnv, database.token],
      ]),
    ),
    ...overrides,
  };
}

function manualRequest(secret = PING_SECRET) {
  return new Request("https://maintenance.invalid/ping?secret=" + encodeURIComponent(secret));
}

function stubFetch(t, options = {}) {
  const calls = [];
  const discordMessages = [];
  const storedValues = new Map();
  const writeFailures = options.writeFailures ?? new Map();
  const readFailures = options.readFailures ?? new Map();
  const networkFailures = options.networkFailures ?? new Set();
  const upstreamErrorBody = SECRET_VALUES.join(" ");

  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const requestUrl = String(input);
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    calls.push({ url: requestUrl, method, headers, body: init.body });

    if (requestUrl === WEBHOOK_URL) {
      const payload = JSON.parse(String(init.body));
      discordMessages.push(payload.content);
      return new Response(null, { status: 204 });
    }

    const url = new URL(requestUrl);
    if (networkFailures.has(url.hostname)) {
      throw new Error(upstreamErrorBody);
    }
    if (method === "POST") {
      const failureStatus = writeFailures.get(url.hostname);
      if (failureStatus) {
        return new Response(upstreamErrorBody, { status: failureStatus });
      }
      const value = decodeURIComponent(url.pathname.split("/")[3]);
      storedValues.set(url.hostname, value);
      return new Response(JSON.stringify({ result: "OK" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    const failureStatus = readFailures.get(url.hostname);
    if (failureStatus) {
      return new Response(upstreamErrorBody, { status: failureStatus });
    }
    return new Response(JSON.stringify({ result: storedValues.get(url.hostname) }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  return { calls, discordMessages };
}

test("each configured database receives SET then GET with its REST token", async (t) => {
  const mock = stubFetch(t);
  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const redisCalls = mock.calls.filter((call) => call.url !== WEBHOOK_URL);

  assert.equal(response.status, 200);
  assert.deepEqual(
    payload.results.map((result) => [result.name, result.status]),
    [
      ["sgconnectsphere", "ok"],
      ["swiperboxd", "ok"],
    ],
  );
  assert.equal(redisCalls.length, 4);

  for (const database of DATABASES) {
    const databaseCalls = redisCalls.filter((call) => new URL(call.url).hostname === database.host);
    assert.equal(databaseCalls.length, 2);
    assert.equal(databaseCalls[0].method, "POST");
    assert.equal(databaseCalls[1].method, "GET");
    assert.equal(databaseCalls[0].headers.get("Authorization"), "Bearer " + database.token);
    assert.equal(databaseCalls[1].headers.get("Authorization"), "Bearer " + database.token);

    const writeUrl = new URL(databaseCalls[0].url);
    const writeParts = writeUrl.pathname.split("/");
    assert.equal(writeParts[1], "set");
    assert.equal(writeParts[2], "upstashkeepalive:ping");
    assert.match(decodeURIComponent(writeParts[3]), /^\d{4}-\d{2}-\d{2}T.*Z$/);
    assert.deepEqual(writeParts.slice(4), ["EX", "604800"]);
    assert.equal(new URL(databaseCalls[1].url).pathname, "/get/upstashkeepalive:ping");
  }
});

test("missing database URL or token returns skipped_no_config without requests", async (t) => {
  const mock = stubFetch(t);
  const response = await worker.fetch(manualRequest(), { PING_SECRET });
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert(payload.results.every((result) => result.status === "skipped_no_config"));
  assert.equal(mock.calls.length, 0);
});

test("write failures report write_fail and stop before GET for that database", async (t) => {
  const mock = stubFetch(t, {
    writeFailures: new Map([["sgconnectsphere.redis.invalid", 503]]),
  });
  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "sgconnectsphere");
  const failedCalls = mock.calls.filter(
    (call) => new URL(call.url).hostname === "sgconnectsphere.redis.invalid",
  );

  assert.equal(failed.status, "write_fail");
  assert.equal(failed.writeStatus, 503);
  assert.deepEqual(failedCalls.map((call) => call.method), ["POST"]);
});

test("GET failures report read_fail after a successful SET", async (t) => {
  const mock = stubFetch(t, {
    readFailures: new Map([["sgconnectsphere.redis.invalid", 502]]),
  });
  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "sgconnectsphere");
  const failedCalls = mock.calls.filter(
    (call) => new URL(call.url).hostname === "sgconnectsphere.redis.invalid",
  );

  assert.equal(failed.status, "read_fail");
  assert.equal(failed.readStatus, 502);
  assert.deepEqual(failedCalls.map((call) => call.method), ["POST", "GET"]);
});

test("fetch exceptions return network_error without exposing error details", async (t) => {
  const mock = stubFetch(t, {
    networkFailures: new Set(["sgconnectsphere.redis.invalid"]),
  });
  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "sgconnectsphere");
  const failedCalls = mock.calls.filter(
    (call) => new URL(call.url).hostname === "sgconnectsphere.redis.invalid",
  );

  assert.equal(failed.status, "network_error");
  assert.deepEqual(failedCalls.map((call) => call.method), ["POST"]);
  const output = JSON.stringify(payload);
  for (const secret of SECRET_VALUES) {
    assert.equal(output.includes(secret), false, "secret value leaked");
  }
});

test("/ping rejects missing, incorrect, and unconfigured secrets before probing", async (t) => {
  const mock = stubFetch(t);
  const wrongSecret = await worker.fetch(manualRequest("incorrect"), configuredEnv());
  const noSecret = await worker.fetch(
    new Request("https://maintenance.invalid/ping"),
    configuredEnv(),
  );
  const unconfigured = await worker.fetch(manualRequest(), { ...configuredEnv(), PING_SECRET: "" });

  assert.equal(wrongSecret.status, 401);
  assert.equal(noSecret.status, 401);
  assert.equal(unconfigured.status, 503);
  assert.equal(mock.calls.length, 0);
});

test("no secret values appear in HTTP responses, logs, or Discord messages", async (t) => {
  const mock = stubFetch(t, {
    writeFailures: new Map([["sgconnectsphere.redis.invalid", 503]]),
    readFailures: new Map([["swiperboxd.redis.invalid", 502]]),
  });
  const logs = [];
  const errors = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  t.mock.method(console, "error", (...args) => errors.push(args.join(" ")));

  const manualResponse = await worker.fetch(manualRequest(), configuredEnv());
  const manualBody = await manualResponse.text();
  const statusResponse = await worker.fetch(new Request("https://maintenance.invalid/"));
  const statusBody = await statusResponse.text();
  const pending = [];
  await worker.scheduled(
    { cron: "17 8 * * *", scheduledTime: Date.now() },
    configuredEnv(),
    { waitUntil: (promise) => pending.push(promise) },
  );
  await Promise.all(pending);

  assert.equal(mock.discordMessages.length, 1);
  assert.match(mock.discordMessages[0], /sgconnectsphere/);
  assert.match(mock.discordMessages[0], /swiperboxd/);
  const output = JSON.stringify({
    manualBody,
    statusBody,
    logs,
    errors,
    discordMessages: mock.discordMessages,
  });
  for (const secret of SECRET_VALUES) {
    assert.equal(output.includes(secret), false, "secret value leaked");
  }
});

test("the root status page lists databases and does not trigger probes", async (t) => {
  const mock = stubFetch(t);
  const response = await worker.fetch(new Request("https://maintenance.invalid/"), configuredEnv());
  const page = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get("Content-Type"), /text\/html/);
  assert.match(page, /sgconnectsphere/);
  assert.match(page, /swiperboxd/);
  assert.equal(mock.calls.length, 0);
});
