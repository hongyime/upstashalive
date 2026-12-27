import assert from "node:assert/strict";
import test from "node:test";
import worker from "../src/index.ts";

const PING_SECRET = "synthetic-ping-secret";
const WEBHOOK_URL = "https://discord.invalid/webhook-synthetic";
const DATABASES = [
  {
    name: "theprawnsplit",
    host: "theprawnsplit.redis.invalid",
    urlEnv: "UPSTASH_REDIS_REST_URL",
    tokenEnv: "UPSTASH_REDIS_REST_TOKEN",
    url: "https://theprawnsplit.redis.invalid",
    token: "synthetic-token-theprawnsplit",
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
  const syncTokens = options.syncTokens ?? new Map();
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
      const responseHeaders = { "Content-Type": "application/json" };
      const syncToken = syncTokens.get(url.hostname);
      if (syncToken) responseHeaders["upstash-sync-token"] = syncToken;
      return new Response(JSON.stringify({ result: "OK" }), {
        status: 200,
        headers: responseHeaders,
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
  const response = await worker.fetch(
    manualRequest(),
    configuredEnv({
      PING_SECRET: " " + PING_SECRET + " ",
      UPSTASH_REDIS_REST_TOKEN: " " + DATABASES[0].token + " ",
    }),
  );
  const payload = await response.json();
  const redisCalls = mock.calls.filter((call) => call.url !== WEBHOOK_URL);

  assert.equal(response.status, 200);
  assert.deepEqual(
    payload.results.map((result) => [result.name, result.status]),
    [["theprawnsplit", "ok"]],
  );
  assert.equal(redisCalls.length, 2);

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
    assert.equal(writeParts[2], "upstashalive:ping");
    assert.match(decodeURIComponent(writeParts[3]), /^\d{4}-\d{2}-\d{2}T.*Z$/);
    assert.deepEqual(writeParts.slice(4), ["EX", "604800"]);
    assert.equal(new URL(databaseCalls[1].url).pathname, "/get/upstashalive:ping");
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
    writeFailures: new Map([["theprawnsplit.redis.invalid", 503]]),
  });
  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "theprawnsplit");
  const failedCalls = mock.calls.filter(
    (call) => new URL(call.url).hostname === "theprawnsplit.redis.invalid",
  );

  assert.equal(failed.status, "write_fail");
  assert.equal(failed.writeStatus, 503);
  assert.deepEqual(failedCalls.map((call) => call.method), ["POST"]);
});

test("GET failures report read_fail after a successful SET", async (t) => {
  const mock = stubFetch(t, {
    readFailures: new Map([["theprawnsplit.redis.invalid", 502]]),
  });
  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "theprawnsplit");
  const failedCalls = mock.calls.filter(
    (call) => new URL(call.url).hostname === "theprawnsplit.redis.invalid",
  );

  assert.equal(failed.status, "read_fail");
  assert.equal(failed.readStatus, 502);
  assert.deepEqual(failedCalls.map((call) => call.method), ["POST", "GET"]);
});

test("read-back carries the write response sync token for read-your-writes", async (t) => {
  const mock = stubFetch(t, {
    syncTokens: new Map([["theprawnsplit.redis.invalid", "synthetic-sync-token"]]),
  });
  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const result = payload.results.find((r) => r.name === "theprawnsplit");
  const getCall = mock.calls.find(
    (call) => call.method === "GET" && new URL(call.url).hostname === "theprawnsplit.redis.invalid",
  );

  assert.equal(result.status, "ok");
  assert.equal(getCall.headers.get("upstash-sync-token"), "synthetic-sync-token");
  assert.equal(JSON.stringify(payload).includes("synthetic-sync-token"), false);
});

test("fetch exceptions return network_error without exposing error details", async (t) => {
  const mock = stubFetch(t, {
    networkFailures: new Set(["theprawnsplit.redis.invalid"]),
  });
  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "theprawnsplit");
  const failedCalls = mock.calls.filter(
    (call) => new URL(call.url).hostname === "theprawnsplit.redis.invalid",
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

test("/health returns ok without external requests", async (t) => {
  const mock = stubFetch(t);
  const response = await worker.fetch(new Request("https://maintenance.invalid/health"), configuredEnv());

  assert.equal(response.status, 200);
  assert.equal(await response.text(), "ok");
  assert.equal(mock.calls.length, 0);
});

test("no secret values appear in HTTP responses, logs, or Discord messages", async (t) => {
  const mock = stubFetch(t, {
    writeFailures: new Map([["theprawnsplit.redis.invalid", 503]]),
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
  assert.match(mock.discordMessages[0], /theprawnsplit/);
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
  assert.match(page, /theprawnsplit/);
  assert.equal(mock.calls.length, 0);
});

test("invalid JSON from SET reports write_fail without reading", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    calls.push({ url: String(input), method: init.method ?? "GET" });
    return new Response("not-json", { status: 200 });
  });

  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "theprawnsplit");

  assert.equal(failed.status, "write_fail");
  assert.equal(failed.writeStatus, 200);
  assert.deepEqual(calls.map((call) => call.method), ["POST"]);
});

test("non-OK SET result reports write_fail", async (t) => {
  t.mock.method(globalThis, "fetch", async () => {
    return new Response(JSON.stringify({ result: "NOPE" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });

  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "theprawnsplit");

  assert.equal(failed.status, "write_fail");
  assert.equal(failed.writeStatus, 200);
});

test("invalid JSON from GET reports read_fail after successful SET", async (t) => {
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
    return new Response("not-json", { status: 200 });
  });

  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "theprawnsplit");

  assert.equal(failed.status, "read_fail");
  assert.equal(failed.readStatus, 200);
  assert.deepEqual(calls.map((call) => call.method), ["POST", "GET"]);
});

test("read timeout reports network_error after successful SET without secret leakage", async (t) => {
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
    throw new DOMException("timeout", "TimeoutError");
  });

  const response = await worker.fetch(manualRequest(), configuredEnv());
  const payload = await response.json();
  const failed = payload.results.find((result) => result.name === "theprawnsplit");
  const output = JSON.stringify(payload);

  assert.equal(failed.status, "network_error");
  assert.equal(failed.writeStatus, 200);
  assert.deepEqual(calls.map((call) => call.method), ["POST", "GET"]);
  for (const secret of SECRET_VALUES) {
    assert.equal(output.includes(secret), false, "secret value leaked");
  }
});

test("Discord delivery failure does not leak secrets", async (t) => {
  const logs = [];
  const errors = [];
  t.mock.method(console, "log", (...args) => logs.push(args.join(" ")));
  t.mock.method(console, "error", (...args) => errors.push(args.join(" ")));

  let discordAttempts = 0;
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const requestUrl = String(input);
    if (requestUrl === WEBHOOK_URL) {
      discordAttempts += 1;
      throw new Error(SECRET_VALUES.join(" "));
    }
    const method = init.method ?? "GET";
    if (method === "POST") {
      return new Response(SECRET_VALUES.join(" "), { status: 503 });
    }
    return new Response(JSON.stringify({ result: null }), { status: 200 });
  });

  const pending = [];
  await worker.scheduled(
    { cron: "17 8 * * *", scheduledTime: Date.now() },
    configuredEnv(),
    { waitUntil: (promise) => pending.push(promise) },
  );
  await Promise.all(pending);

  assert.equal(discordAttempts, 1);
  const output = JSON.stringify({ logs, errors });
  for (const secret of SECRET_VALUES) {
    assert.equal(output.includes(secret), false, "secret value leaked");
  }
});

test("trailing slashes on UPSTASH_REDIS_REST_URL are trimmed", async (t) => {
  const mock = stubFetch(t);
  const response = await worker.fetch(
    manualRequest(),
    configuredEnv({ UPSTASH_REDIS_REST_URL: DATABASES[0].url + "///" }),
  );
  await response.json();

  const redisCalls = mock.calls.filter((call) => call.url !== WEBHOOK_URL);
  assert.equal(redisCalls.length, 2);
  assert.doesNotMatch(new URL(redisCalls[0].url).pathname, /^\/\//);
  assert.match(redisCalls[0].url, /^https:\/\/theprawnsplit\.redis\.invalid\/set\//);
  assert.match(redisCalls[1].url, /^https:\/\/theprawnsplit\.redis\.invalid\/get\//);
});

test("PING_SECRET is trimmed but provided secret must match exactly", async (t) => {
  const mock = stubFetch(t);

  const trimmedConfigured = await worker.fetch(
    manualRequest(),
    configuredEnv({ PING_SECRET: " " + PING_SECRET + " " }),
  );
  assert.equal(trimmedConfigured.status, 200);
  await trimmedConfigured.json();

  const paddedProvided = await worker.fetch(manualRequest(" " + PING_SECRET + " "), configuredEnv());
  assert.equal(paddedProvided.status, 401);
  assert.equal(mock.calls.length, 2); // only the two calls from the successful trimmed-secret case
});
