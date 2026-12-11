import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { createClient } from "redis";
import { GenericContainer } from "testcontainers";
import { pingAll } from "../src/index.ts";

const PING_KEY = "upstashalive:ping";

// Real-Redis integration (the Testcontainers analogue of supabasealive's
// Postgres container test): a genuine Redis engine behind a minimal
// Upstash-REST-shaped HTTP adapter, driven through the Worker's real
// pingAll path. Skips when Docker is unavailable.
test(
  "integration: pingAll against a real Redis container via REST adapter",
  { timeout: 300_000 },
  async (t) => {
    let container;
    try {
      container = await new GenericContainer("redis:7-alpine")
        .withExposedPorts(6379)
        .start();
    } catch {
      t.skip("Docker unavailable");
      return;
    }

    const mappedPort = container.getMappedPort(6379);
    const client = createClient({ url: `redis://127.0.0.1:${mappedPort}` });
    await client.connect();

    // Minimal Upstash REST subset: POST /set/<key>/<value>/EX/<ttl>, GET /get/<key>
    const adapter = createServer(async (req, res) => {
      const parts = new URL(req.url, "http://localhost").pathname
        .split("/")
        .filter(Boolean)
        .map(decodeURIComponent);
      let result = null;
      if (req.method === "POST" && parts[0] === "set") {
        const ttl = parts[3] === "EX" ? Number(parts[4]) : undefined;
        result = await client.set(parts[1], parts[2], ttl ? { EX: ttl } : undefined);
      } else if (req.method === "GET" && parts[0] === "get") {
        result = await client.get(parts[1]);
      } else {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ result }));
    });
    await new Promise((resolve) => adapter.listen(0, "127.0.0.1", resolve));
    const adapterPort = adapter.address().port;

    try {
      const results = await pingAll(
        {
          UPSTASH_REDIS_REST_URL: `http://127.0.0.1:${adapterPort}`,
          UPSTASH_REDIS_REST_TOKEN: "testcontainer-token",
        },
        [
          {
            name: "redis-integration",
            urlEnv: "UPSTASH_REDIS_REST_URL",
            tokenEnv: "UPSTASH_REDIS_REST_TOKEN",
          },
        ],
      );

      assert.deepEqual(
        results.map((r) => [r.name, r.status, r.writeStatus, r.readStatus]),
        [["redis-integration", "ok", 200, 200]],
      );

      const stored = await client.get(PING_KEY);
      assert.match(stored, /^\d{4}-\d{2}-\d{2}T.*Z$/);
      const ttl = await client.ttl(PING_KEY);
      assert.ok(ttl > 0 && ttl <= 604800, `unexpected ttl ${ttl}`);
    } finally {
      await client.del(PING_KEY).catch(() => {});
      await client.quit().catch(() => {});
      await new Promise((resolve) => adapter.close(resolve));
      await container.stop();
    }
  },
);
