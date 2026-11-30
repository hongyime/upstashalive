import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import worker, { pingAll } from "../src/index.ts";

const TEST_URL = process.env.UPSTASH_TEST_REST_URL?.trim();
const TEST_TOKEN = process.env.UPSTASH_TEST_REST_TOKEN?.trim();
const PING_KEY = "upstashalive:ping";
const PING_TTL_SECONDS = 604800;

const integrationTest = TEST_URL && TEST_TOKEN ? test : test.skip;

integrationTest(
  "integration: real Upstash REST SET then GET read-back then DEL cleanup (disposable DB only)",
  async () => {
    // Never run against production. Use a disposable test database and no real secrets in the repo.
    const baseUrl = TEST_URL.replace(/\/+$/, "");
    const headers = { Authorization: "Bearer " + TEST_TOKEN };
    const timestamp = new Date().toISOString();

    const setResp = await fetch(
      `${baseUrl}/set/${PING_KEY}/${encodeURIComponent(timestamp)}/EX/${PING_TTL_SECONDS}`,
      { method: "POST", headers, signal: AbortSignal.timeout(10_000) },
    );
    assert.equal(setResp.ok, true);
    assert.deepEqual(await setResp.json(), { result: "OK" });

    const getResp = await fetch(`${baseUrl}/get/${PING_KEY}`, { headers, signal: AbortSignal.timeout(10_000) });
    assert.equal(getResp.ok, true);
    assert.deepEqual(await getResp.json(), { result: timestamp });

    try {
      const results = await pingAll(
        { UPSTASH_REDIS_REST_URL: baseUrl, UPSTASH_REDIS_REST_TOKEN: TEST_TOKEN },
        [{ name: "integration", urlEnv: "UPSTASH_REDIS_REST_URL", tokenEnv: "UPSTASH_REDIS_REST_TOKEN" }],
      );
      assert.equal(results.length, 1);
      assert.equal(results[0].status, "ok");
      assert.equal(results[0].name, "integration");
      assert.equal(results[0].writeStatus, 200);
      assert.equal(results[0].readStatus, 200);
    } finally {
      await fetch(`${baseUrl}/del/${PING_KEY}`, { method: "POST", headers, signal: AbortSignal.timeout(10_000) });
    }
  },
);

test("integration: separate local Discord HTTP sink receives { content } on failure", async () => {
  const received = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      received.push({
        method: req.method,
        contentType: req.headers["content-type"],
        body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
      });
      res.writeHead(204);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const webhookUrl = `http://127.0.0.1:${address.port}/webhook`;

  try {
    const pending = [];
    await worker.scheduled(
      { cron: "17 8 * * *", scheduledTime: Date.now() },
      {
        PING_SECRET: "synthetic-ping-secret",
        DISCORD_WEBHOOK_URL: webhookUrl,
        UPSTASH_REDIS_REST_URL: "http://127.0.0.1:1",
        UPSTASH_REDIS_REST_TOKEN: "synthetic-token",
      },
      { waitUntil: (promise) => pending.push(promise) },
    );
    await Promise.all(pending);

    assert.equal(received.length, 1);
    assert.equal(received[0].method, "POST");
    assert.match(received[0].contentType, /application\/json/);
    assert.deepEqual(Object.keys(received[0].body), ["content"]);
    assert.match(received[0].body.content, /\*\*upstashalive\*\*/);
    assert.match(received[0].body.content, /network_error/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
