import { check } from "k6";
import http from "k6/http";

// Run only against local `wrangler dev` + local stub Upstash. Never point at production.
const base = __ENV.K6_BASE_URL || "http://127.0.0.1:8787";
const pingSecret = __ENV.K6_PING_SECRET || "";

export const options = {
  vus: 5,
  duration: "30s",
  thresholds: {
    checks: ["rate==1"],
    "http_req_duration{name:health}": ["p(95)<100"],
    "http_req_duration{name:root}": ["p(95)<100"],
    "http_req_duration{name:ping}": ["p(95)<1000"],
  },
};

export default function () {
  const health = http.get(`${base}/health`, { tags: { name: "health" } });
  check(health, { "GET /health 200 ok": (r) => r.status === 200 && r.body === "ok" });

  const root = http.get(`${base}/`, { tags: { name: "root" } });
  check(root, { "GET / 200 html": (r) => r.status === 200 && String(r.body).includes("<h1>upstashalive</h1>") });

  if (pingSecret) {
    const ping = http.get(`${base}/ping?secret=${encodeURIComponent(pingSecret)}`, { tags: { name: "ping" } });
    check(ping, { "GET /ping 200 json": (r) => r.status === 200 && String(r.body).includes('"results"') });
  }
}
