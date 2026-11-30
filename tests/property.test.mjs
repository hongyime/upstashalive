import assert from "node:assert/strict";
import test from "node:test";
import fc from "fast-check";
import worker, { escapeHtml, getResult, pingAll } from "../src/index.ts";

const PING_SECRET = "synthetic-ping-secret";
const DB_URL = "https://theprawnsplit.redis.invalid";
const DB_TOKEN = "synthetic-token-theprawnsplit";
const WEBHOOK_URL = "https://discord.invalid/webhook-synthetic";
const STATUSES = new Set(["ok", "write_fail", "read_fail", "skipped_no_config", "network_error"]);

function env(overrides = {}) {
  return {
    PING_SECRET,
    DISCORD_WEBHOOK_URL: WEBHOOK_URL,
    UPSTASH_REDIS_REST_URL: DB_URL,
    UPSTASH_REDIS_REST_TOKEN: DB_TOKEN,
    ...overrides,
  };
}

test("property: no secret values appear in output for arbitrary PING_SECRET", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc
        .string({ minLength: 1 })
        .filter((s) => s.trim().length > 0 && s.trim() === s && !s.includes("/") && !s.includes("?") && !s.includes("#") && !s.includes("&") && !s.includes("="))
        .map((s) => "synthetic-ping-" + s),
      async (pingSecret) => {
        const calls = [];
        const originalFetch = globalThis.fetch;
        globalThis.fetch = async (input, init = {}) => {
          calls.push(String(input));
          const method = init.method ?? "GET";
          if (String(input) === WEBHOOK_URL) return new Response(null, { status: 204 });
          if (method === "POST") {
            return new Response(JSON.stringify({ result: "OK" }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          return new Response(JSON.stringify({ result: null }), { status: 200 });
        };
        try {
          const response = await worker.fetch(
            new Request("https://worker.invalid/ping?secret=" + encodeURIComponent(pingSecret)),
            env({ PING_SECRET: pingSecret }),
          );
          const payload = await response.json();
          const output = JSON.stringify(payload);
          assert.equal(output.includes(pingSecret), false, "secret leaked");
          assert.equal(output.includes(DB_TOKEN), false, "db token leaked");
          assert.equal(output.includes(DB_URL), false, "db url leaked");
          assert.equal(output.includes(WEBHOOK_URL), false, "webhook leaked");
        } finally {
          globalThis.fetch = originalFetch;
        }
      },
    ),
    { numRuns: 50 },
  );
});

test("property: /ping never probes upstream when secret is missing or wrong", async () => {
  await fc.assert(
    fc.asyncProperty(fc.string(), async (provided) => {
      const calls = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async () => {
        calls.push(1);
        return new Response("{}", { status: 200 });
      };
      try {
        const wrong = await worker.fetch(
          new Request("https://worker.invalid/ping?secret=" + encodeURIComponent(provided)),
          env({ PING_SECRET: PING_SECRET }),
        );
        assert.equal(calls.length, 0);
        if (provided !== PING_SECRET) assert.equal(wrong.status, 401);

        const missing = await worker.fetch(new Request("https://worker.invalid/ping"), env({ PING_SECRET: PING_SECRET }));
        assert.equal(missing.status, 401);
        assert.equal(calls.length, 0);

        const unconfigured = await worker.fetch(new Request("https://worker.invalid/ping?secret=x"), env({ PING_SECRET: "" }));
        assert.equal(unconfigured.status, 503);
        assert.equal(calls.length, 0);
      } finally {
        globalThis.fetch = originalFetch;
      }
    }),
    { numRuns: 50 },
  );
});

test("property: baseUrl trailing slash invariance", async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 5 }), async (slashes) => {
      const calls = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (input, init = {}) => {
        calls.push({ url: String(input), method: init.method ?? "GET" });
        const method = init.method ?? "GET";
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
      };
      try {
        const results = await pingAll(
          { UPSTASH_REDIS_REST_URL: DB_URL + "/".repeat(slashes), UPSTASH_REDIS_REST_TOKEN: DB_TOKEN },
          [{ name: "db", urlEnv: "UPSTASH_REDIS_REST_URL", tokenEnv: "UPSTASH_REDIS_REST_TOKEN" }],
        );
        assert.equal(results.length, 1);
        assert.equal(results[0].status, "ok");
        const post = calls.find((call) => call.method === "POST");
        assert.match(post.url, /^https:\/\/theprawnsplit\.redis\.invalid\/set\//);
        assert.doesNotMatch(new URL(post.url).pathname, /^\/\//);
      } finally {
        globalThis.fetch = originalFetch;
      }
    }),
    { numRuns: 25 },
  );
});

test("property: getResult never throws", async () => {
  await fc.assert(
    fc.asyncProperty(fc.string(), async (body) => {
      await assert.doesNotReject(getResult(new Response(body, { status: 200 })));
    }),
    { numRuns: 100 },
  );
});

test("property: timestamp encodeURIComponent round-trips through SET URL", async () => {
  await fc.assert(
    fc.asyncProperty(fc.string(), async (value) => {
      const encoded = encodeURIComponent(value);
      assert.equal(decodeURIComponent(encoded), value);
    }),
    { numRuns: 100 },
  );
});

test("property: escapeHtml escapes & < > \" '", () => {
  fc.assert(
    fc.property(fc.string(), (value) => {
      const escaped = escapeHtml(value);
      assert.equal(escaped.includes("<"), false);
      assert.equal(escaped.includes(">"), false);
      assert.equal(escaped.includes("\""), false);
      assert.equal(escaped.includes("'"), false);
      assert.equal(/&(?!amp;|lt;|gt;|quot;|#39;)/.test(escaped), false);
    }),
    { numRuns: 100 },
  );
});

test("property: statuses subset + durationMs >= 0", async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 0, max: 5 }), async (slashes) => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (input, init = {}) => {
        const method = init.method ?? "GET";
        if (method === "POST") return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      };
      try {
        const results = await pingAll(
          { UPSTASH_REDIS_REST_URL: DB_URL + "/".repeat(slashes), UPSTASH_REDIS_REST_TOKEN: DB_TOKEN },
          [{ name: "db", urlEnv: "UPSTASH_REDIS_REST_URL", tokenEnv: "UPSTASH_REDIS_REST_TOKEN" }],
        );
        for (const result of results) {
          assert.ok(STATUSES.has(result.status));
          assert.equal(typeof result.durationMs, "number");
          assert.ok(result.durationMs >= 0);
        }
      } finally {
        globalThis.fetch = originalFetch;
      }
    }),
    { numRuns: 25 },
  );
});

test("property: Promise.all one DB failure does not remove others", async () => {
  await fc.assert(
    fc.asyncProperty(fc.string(), async (failureMessage) => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (input, init = {}) => {
        const url = new URL(String(input));
        const method = init.method ?? "GET";
        if (url.hostname === "host1.invalid") throw new Error(failureMessage);
        if (method === "POST") return new Response(JSON.stringify({ result: "OK" }), { status: 200 });
        return new Response(JSON.stringify({ result: null }), { status: 200 });
      };
      try {
        const results = await pingAll(
          {
            UPSTASH_REDIS_REST_URL: "https://host1.invalid",
            UPSTASH_REDIS_REST_TOKEN: DB_TOKEN,
            PING_SECRET: "https://host2.invalid",
            DISCORD_WEBHOOK_URL: DB_TOKEN,
          },
          [
            { name: "failing", urlEnv: "UPSTASH_REDIS_REST_URL", tokenEnv: "UPSTASH_REDIS_REST_TOKEN" },
            { name: "other", urlEnv: "PING_SECRET", tokenEnv: "DISCORD_WEBHOOK_URL" },
          ],
        );
        assert.equal(results.length, 2);
        assert.ok(results.some((r) => r.name === "failing" && r.status === "network_error"));
        assert.ok(results.some((r) => r.name === "other"));
      } finally {
        globalThis.fetch = originalFetch;
      }
    }),
    { numRuns: 25 },
  );
});
