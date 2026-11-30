#!/usr/bin/env node
import { spawn } from "node:child_process";

const PROVIDED_BASE = process.argv[2] ?? process.env.SMOKE_BASE_URL;
const HOST = "127.0.0.1";
const PORT = 8787;

async function waitForServer(baseUrl, child) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child?.exitCode !== null && child?.exitCode !== undefined) throw new Error("wrangler dev exited early");
    try {
      const res = await fetch(baseUrl + "/health", { signal: AbortSignal.timeout(1_000) });
      if (res.status === 200) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("server did not become ready");
}

async function smoke(baseUrl) {
  const health = await fetch(baseUrl + "/health", { signal: AbortSignal.timeout(5_000) });
  if (health.status !== 200 || (await health.text()) !== "ok") throw new Error("GET /health failed");
  if (health.headers.get("Cache-Control") !== "no-store") throw new Error("GET /health missing Cache-Control: no-store");

  const root = await fetch(baseUrl + "/", { signal: AbortSignal.timeout(5_000) });
  const html = await root.text();
  if (root.status !== 200) throw new Error("GET / failed");
  if (!root.headers.get("Content-Type")?.startsWith("text/html")) throw new Error("GET / missing text/html");
  if (!html.includes("<h1>upstashalive</h1>") || !html.includes("theprawnsplit")) throw new Error("GET / missing expected content");
  // No /ping smoke: it would write to real Upstash. No external requests are triggered by /health or /.
}

if (PROVIDED_BASE) {
  await smoke(PROVIDED_BASE.replace(/\/+$/, ""));
  console.log("smoke ok", PROVIDED_BASE);
} else {
  const baseUrl = `http://${HOST}:${PORT}`;
  const child = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--ip", HOST], {
    cwd: process.cwd(),
    stdio: "pipe",
    env: { ...process.env, CI: "1" },
    detached: process.platform !== "win32",
  });
  child.stdout.on("data", () => {});
  child.stderr.on("data", () => {});
  try {
    await waitForServer(baseUrl, child);
    await smoke(baseUrl);
    console.log("smoke ok", baseUrl);
  } finally {
    child.stdout.destroy();
    child.stderr.destroy();
    if (child.pid) {
      try {
        if (process.platform === "win32") child.kill("SIGTERM");
        else process.kill(-child.pid, "SIGTERM");
      } catch {}
    }
    child.kill("SIGTERM");
    await new Promise((resolve) => {
      child.once("exit", resolve);
      setTimeout(resolve, 5_000);
    });
  }
}
