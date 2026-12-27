import assert from "node:assert/strict";
import test from "node:test";
import { discoverAccounts, discoverStaticDatabases, pingAll, restUrlFromEndpoint } from "../src/index.ts";

const MANAGEMENT_URL = "https://api.upstash.com/v2/redis/databases";
const STATIC_URL = "https://static-db.upstash.io";
const STATIC_TOKEN = "synthetic-static-token";
const ACCT_EMAIL = "acct@example.com";
const ACCT_KEY = "synthetic-account-api-key";
const ACCT_ENV = {
  UPSTASH_REDIS_REST_URL: STATIC_URL,
  UPSTASH_REDIS_REST_TOKEN: STATIC_TOKEN,
  UPSTASH_ACCOUNT_MAIN_EMAIL: ACCT_EMAIL,
  UPSTASH_ACCOUNT_MAIN_API_KEY: ACCT_KEY,
};

function installMocks(t, management) {
  const calls = [];
  const errors = [];
  t.mock.method(console, "error", (...args) => errors.push(args.join(" ")));
  t.mock.method(globalThis, "fetch", async (input, init = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ url, method, headers: new Headers(init.headers) });
    if (url === MANAGEMENT_URL) return management();
    if (method === "POST") {
      return new Response(JSON.stringify({ result: "OK" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const origin = new URL(url).origin;
    const post = calls.find(
      (call) => call.method === "POST" && new URL(call.url).origin === origin,
    );
    const value = decodeURIComponent(new URL(post.url).pathname.split("/")[3]);
    return new Response(JSON.stringify({ result: value }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  return { calls, errors };
}

function managementOk(databases) {
  return () =>
    new Response(JSON.stringify(databases), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
}

test("discoverAccounts scans paired and partial account env vars", () => {
  const accounts = discoverAccounts({
    UPSTASH_ACCOUNT_MAIN_EMAIL: "a@example.com",
    UPSTASH_ACCOUNT_MAIN_API_KEY: "k1",
    UPSTASH_ACCOUNT_BACKUP_API_KEY: "k2",
    UPSTASH_REDIS_REST_URL: "https://example.invalid",
    UNRELATED: "x",
  });
  assert.deepEqual(accounts, [
    {
      label: "backup",
      emailEnv: "UPSTASH_ACCOUNT_BACKUP_EMAIL",
      apiKeyEnv: "UPSTASH_ACCOUNT_BACKUP_API_KEY",
    },
    {
      label: "main",
      emailEnv: "UPSTASH_ACCOUNT_MAIN_EMAIL",
      apiKeyEnv: "UPSTASH_ACCOUNT_MAIN_API_KEY",
    },
  ]);
  assert.deepEqual(discoverAccounts({}), []);
});

test("restUrlFromEndpoint normalises slug, host, and full URL", () => {
  assert.equal(restUrlFromEndpoint("disc-one"), "https://disc-one.upstash.io");
  assert.equal(
    restUrlFromEndpoint("us1-disc-one.upstash.io"),
    "https://us1-disc-one.upstash.io",
  );
  assert.equal(
    restUrlFromEndpoint("https://us1-disc-one.upstash.io/"),
    "https://us1-disc-one.upstash.io",
  );
});

test("pingAll with no account secrets never calls the management API", async (t) => {
  const { calls } = installMocks(t, () => {
    throw new Error("management must not be called");
  });
  const results = await pingAll({
    UPSTASH_REDIS_REST_URL: STATIC_URL,
    UPSTASH_REDIS_REST_TOKEN: STATIC_TOKEN,
  });
  assert.deepEqual(
    results.map((r) => [r.name, r.status]),
    [["theprawnsplit", "ok"]],
  );
  assert.equal(calls.some((c) => c.url === MANAGEMENT_URL), false);
});

test("discovery pings active databases only, with account auth, without leaking secrets", async (t) => {
  const { calls, errors } = installMocks(
    t,
    managementOk([
      {
        database_name: "disc1",
        state: "active",
        endpoint: "disc-one",
        rest_token: "disc-token-1",
        password: "db-password-1",
      },
      {
        database_name: "disc2",
        state: "suspended",
        endpoint: "disc-two",
        rest_token: "disc-token-2",
      },
      {
        database_name: "disc3",
        state: "active",
        endpoint: "https://disc-three.upstash.io/",
        rest_token: "disc-token-3",
      },
    ]),
  );

  const results = await pingAll(ACCT_ENV);

  assert.deepEqual(
    results.map((r) => [r.name, r.status]),
    [
      ["theprawnsplit", "ok"],
      ["main/disc1", "ok"],
      ["main/disc3", "ok"],
    ],
  );
  const managementCall = calls.find((c) => c.url === MANAGEMENT_URL);
  assert.equal(
    managementCall.headers.get("Authorization"),
    "Basic " + btoa(ACCT_EMAIL + ":" + ACCT_KEY),
  );
  assert.equal(calls.some((c) => c.url.includes("disc-two")), false);
  assert.deepEqual(errors, []);

  const output = JSON.stringify(results) + errors.join(" ");
  for (const secret of [ACCT_KEY, ACCT_EMAIL, "disc-token-1", "disc-token-3", "db-password-1", STATIC_TOKEN]) {
    assert.equal(output.includes(secret), false, "secret leaked: " + secret);
  }
});

test("discovered database matching a static REST URL is pinged once, under the static name", async (t) => {
  installMocks(
    t,
    managementOk([
      {
        database_name: "theprawnsplit",
        state: "active",
        endpoint: "static-db",
        rest_token: STATIC_TOKEN,
      },
    ]),
  );
  const results = await pingAll(ACCT_ENV);
  assert.deepEqual(
    results.map((r) => [r.name, r.status]),
    [["theprawnsplit", "ok"]],
  );
});

test("discovered token refreshes a stale static token for the same REST URL", async (t) => {
  const { calls } = installMocks(
    t,
    managementOk([
      {
        database_name: "theprawnsplit",
        state: "active",
        endpoint: "static-db",
        rest_token: "fresh-discovered-token",
      },
    ]),
  );
  const results = await pingAll(ACCT_ENV);
  assert.deepEqual(
    results.map((r) => [r.name, r.status]),
    [["theprawnsplit", "ok"]],
  );
  const post = calls.find((c) => c.method === "POST");
  assert.equal(post.headers.get("Authorization"), "Bearer fresh-discovered-token");
  assert.equal(JSON.stringify(results).includes(STATIC_TOKEN), false);
});

test("active database without a REST token reports skipped_no_config and is not pinged", async (t) => {
  const { calls } = installMocks(
    t,
    managementOk([
      { database_name: "tokenless", state: "active", endpoint: "tokenless-db" },
    ]),
  );
  const results = await pingAll(ACCT_ENV);
  assert.deepEqual(
    results.map((r) => [r.name, r.status]),
    [
      ["theprawnsplit", "ok"],
      ["main/tokenless", "skipped_no_config"],
    ],
  );
  assert.equal(calls.some((c) => c.url.includes("tokenless-db")), false);
});

test("management list failure reports the account, keeps the static fallback working, and leaks nothing", async (t) => {
  const { errors } = installMocks(
    t,
    () =>
      new Response(JSON.stringify({ error: "boom " + ACCT_KEY }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      }),
  );
  const results = await pingAll(ACCT_ENV);
  assert.deepEqual(
    results.map((r) => [r.name, r.status]),
    [
      ["theprawnsplit", "ok"],
      ["account:main", "network_error"],
    ],
  );
  assert.match(errors.join(" "), /account_discovery_failed/);
  const output = JSON.stringify(results) + errors.join(" ");
  assert.equal(output.includes(ACCT_KEY), false, "account key leaked");
  assert.equal(output.includes(ACCT_EMAIL), false, "account email leaked");
});

test("partial account credentials report skipped_no_config without calling management", async (t) => {
  const { calls } = installMocks(t, () => {
    throw new Error("management must not be called");
  });
  const results = await pingAll({
    UPSTASH_REDIS_REST_URL: STATIC_URL,
    UPSTASH_REDIS_REST_TOKEN: STATIC_TOKEN,
    UPSTASH_ACCOUNT_MAIN_API_KEY: ACCT_KEY,
  });
  assert.deepEqual(
    results.map((r) => [r.name, r.status]),
    [
      ["theprawnsplit", "ok"],
      ["account:main", "skipped_no_config"],
    ],
  );
  assert.equal(calls.some((c) => c.url === MANAGEMENT_URL), false);
});

test("account with no active databases reports skipped_no_config", async (t) => {
  installMocks(t, managementOk([{ database_name: "old", state: "passive", endpoint: "old-db", rest_token: "tok" }]));
  const results = await pingAll(ACCT_ENV);
  assert.deepEqual(
    results.map((r) => [r.name, r.status]),
    [
      ["theprawnsplit", "ok"],
      ["account:main", "skipped_no_config"],
    ],
  );
});

test("discoverStaticDatabases finds suffixed pairs and skips known entries", () => {
  const env = {
    UPSTASH_REDIS_REST_URL: "https://main.invalid",
    UPSTASH_REDIS_REST_TOKEN: "t0",
    UPSTASH_REDIS_REST_URL_JUST_JAY: "https://just-jay.invalid",
    UPSTASH_REDIS_REST_TOKEN_JUST_JAY: "t1",
    UPSTASH_REDIS_REST_URL_PARTIAL: "https://partial.invalid",
  };
  assert.deepEqual(discoverStaticDatabases(env), [
    {
      name: "just-jay",
      urlEnv: "UPSTASH_REDIS_REST_URL_JUST_JAY",
      tokenEnv: "UPSTASH_REDIS_REST_TOKEN_JUST_JAY",
    },
    {
      name: "partial",
      urlEnv: "UPSTASH_REDIS_REST_URL_PARTIAL",
      tokenEnv: "UPSTASH_REDIS_REST_TOKEN_PARTIAL",
    },
  ]);
  assert.deepEqual(
    discoverStaticDatabases(
      env,
      [{ name: "just-jay", urlEnv: "UPSTASH_REDIS_REST_URL_JUST_JAY", tokenEnv: "UPSTASH_REDIS_REST_TOKEN_JUST_JAY" }],
    ),
    [
      {
        name: "partial",
        urlEnv: "UPSTASH_REDIS_REST_URL_PARTIAL",
        tokenEnv: "UPSTASH_REDIS_REST_TOKEN_PARTIAL",
      },
    ],
  );
});

test("pingAll registers an env-scanned static pair without any code entry", async (t) => {
  const { calls } = installMocks(t, () => {
    throw new Error("management must not be called");
  });
  const results = await pingAll({
    UPSTASH_REDIS_REST_URL: STATIC_URL,
    UPSTASH_REDIS_REST_TOKEN: STATIC_TOKEN,
    UPSTASH_REDIS_REST_URL_JUST_JAY: "https://just-jay.redis.invalid",
    UPSTASH_REDIS_REST_TOKEN_JUST_JAY: "synthetic-just-jay-token",
  });
  assert.deepEqual(
    results.map((r) => [r.name, r.status]),
    [
      ["theprawnsplit", "ok"],
      ["just-jay", "ok"],
    ],
  );
  const justJayPost = calls.find(
    (c) => c.method === "POST" && c.url.startsWith("https://just-jay.redis.invalid/"),
  );
  assert.equal(justJayPost.headers.get("Authorization"), "Bearer synthetic-just-jay-token");
  assert.equal(calls.some((c) => c.url === MANAGEMENT_URL), false);
});
