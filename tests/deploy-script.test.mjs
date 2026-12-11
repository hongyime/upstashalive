import assert from "node:assert/strict";
import { execFile as execFileCallback } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);
const root = fileURLToPath(new URL("..", import.meta.url));
const linuxOnly = { skip: process.platform !== "linux" };

async function runDeploy(envVars) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "upstashalive-deploy-"));
  const bin = path.join(directory, "bin");
  const log = path.join(directory, "npx.log");
  const script = path.join(directory, "deploy-worker.sh");
  try {
    await mkdir(bin);
    await copyFile(path.join(root, "deploy-worker.sh"), script);
    await writeFile(
      path.join(bin, "npx"),
      '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$NPX_LOG"\ncase "$*" in *"secret put"*) cat >/dev/null ;; esac\n',
    );
    await Promise.all([
      chmod(script, 0o755),
      chmod(path.join(bin, "npx"), 0o755),
    ]);

    let code = 0;
    let stdout = "";
    let stderr = "";
    try {
      ({ stdout, stderr } = await execFile("bash", [script], {
        cwd: directory,
        input: "",
        timeout: 30_000,
        env: {
          PATH: `${bin}:/usr/bin:/bin`,
          NPX_LOG: log,
          HOME: directory,
          ...envVars,
        },
      }));
    } catch (error) {
      code = error.code ?? 1;
      stdout = error.stdout ?? "";
      stderr = error.stderr ?? "";
    }

    const logText = await readFile(log, "utf8").catch((error) =>
      error.code === "ENOENT" ? "" : Promise.reject(error),
    );
    return {
      code,
      stdout,
      stderr,
      calls: logText.split("\n").filter(Boolean),
      output: stdout + stderr + logText,
    };
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
}

function assertNoSentinels(result, sentinels) {
  for (const sentinel of sentinels) {
    assert.equal(result.output.includes(sentinel), false, `secret value leaked: ${sentinel}`);
  }
}

function secretPutNames(calls) {
  return calls
    .filter((call) => call.startsWith("wrangler secret put "))
    .map((call) => call.slice("wrangler secret put ".length))
    .sort();
}

const MINIMAL_ENV = {
  UPSTASH_REDIS_REST_URL: "sentinel-main-url",
  UPSTASH_REDIS_REST_TOKEN: "sentinel-main-token",
  PING_SECRET: "sentinel-ping",
};
const MINIMAL_PUTS = [
  "PING_SECRET",
  "UPSTASH_REDIS_REST_TOKEN",
  "UPSTASH_REDIS_REST_URL",
];

test("deploy script refuses to run when a required secret is missing", linuxOnly, async () => {
  const sentinels = ["sentinel-main-url", "sentinel-main-token"];
  const result = await runDeploy({
    UPSTASH_REDIS_REST_URL: sentinels[0],
    UPSTASH_REDIS_REST_TOKEN: sentinels[1],
  });
  assert.notEqual(result.code, 0);
  assert.match(result.stderr, /Missing required environment variables: PING_SECRET/);
  assert.deepEqual(result.calls, []);
  assertNoSentinels(result, sentinels);
});

test("deploy script uploads exactly the minimal secret set", linuxOnly, async () => {
  const result = await runDeploy(MINIMAL_ENV);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.calls.slice(0, 2), ["wrangler login", "wrangler deploy"]);
  assert.deepEqual(secretPutNames(result.calls), MINIMAL_PUTS);
  assertNoSentinels(result, Object.values(MINIMAL_ENV));
});

test("deploy script discovers suffixed and account pairs, ignores near-miss names", linuxOnly, async () => {
  const envVars = {
    ...MINIMAL_ENV,
    UPSTASH_REDIS_REST_URL_SGCONNECTSPHERE: "sentinel-sg-url",
    UPSTASH_REDIS_REST_TOKEN_SGCONNECTSPHERE: "sentinel-sg-token",
    UPSTASH_ACCOUNT_MAIN_EMAIL: "sentinel-main-email",
    UPSTASH_ACCOUNT_MAIN_API_KEY: "sentinel-main-key",
    UPSTASH_ACCOUNT_SECOND_EMAIL: "sentinel-second-email",
    UPSTASH_ACCOUNT_SECOND_API_KEY: "sentinel-second-key",
    DISCORD_WEBHOOK_URL: "sentinel-discord",
    UPSTASH_REDIS_REST_URLX: "sentinel-near-urlx",
    UPSTASH_ACCOUNT_MAIN_EMAILS: "sentinel-near-emails",
    UPSTASH_REDIS_TOKEN_FOO: "sentinel-near-tokenfoo",
  };
  const result = await runDeploy(envVars);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.calls.slice(0, 2), ["wrangler login", "wrangler deploy"]);
  assert.deepEqual(secretPutNames(result.calls), [
    "DISCORD_WEBHOOK_URL",
    "PING_SECRET",
    "UPSTASH_ACCOUNT_MAIN_API_KEY",
    "UPSTASH_ACCOUNT_MAIN_EMAIL",
    "UPSTASH_ACCOUNT_SECOND_API_KEY",
    "UPSTASH_ACCOUNT_SECOND_EMAIL",
    "UPSTASH_REDIS_REST_TOKEN",
    "UPSTASH_REDIS_REST_TOKEN_SGCONNECTSPHERE",
    "UPSTASH_REDIS_REST_URL",
    "UPSTASH_REDIS_REST_URL_SGCONNECTSPHERE",
  ]);
  assertNoSentinels(result, Object.values(envVars));
});

test("deploy script omits Discord when its value is empty", linuxOnly, async () => {
  const result = await runDeploy({ ...MINIMAL_ENV, DISCORD_WEBHOOK_URL: "" });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(secretPutNames(result.calls), MINIMAL_PUTS);
  assertNoSentinels(result, Object.values(MINIMAL_ENV));
});
