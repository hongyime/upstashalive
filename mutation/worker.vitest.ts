import { afterEach, describe, expect, it, vi } from 'vitest';
import { discoverAccounts, escapeHtml, getResult, pingAll, restUrlFromEndpoint } from '../src/index.ts';

const MGMT = 'https://api.upstash.com/v2/redis/databases';
const STATIC_URL = 'https://static.redis.invalid';
const STATIC_TOKEN = 'synthetic-main-token';

interface Call {
  url: string;
  method: string;
  headers: Headers;
}

function installFetch(options: { management?: unknown[]; setStatus?: number } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const call: Call = {
        url: String(input),
        method: init.method ?? 'GET',
        headers: new Headers(init.headers),
      };
      calls.push(call);
      if (call.url === MGMT) return Response.json(options.management ?? []);
      if (call.method === 'POST') {
        return options.setStatus && options.setStatus !== 200
          ? new Response('boom', { status: options.setStatus })
          : Response.json({ result: 'OK' });
      }
      const post = calls.find(
        (c) => c.method === 'POST' && new URL(c.url).origin === new URL(call.url).origin,
      );
      const value = post
        ? decodeURIComponent(new URL(post.url).pathname.split('/')[3])
        : null;
      return Response.json({ result: value });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const staticEnv = {
  UPSTASH_REDIS_REST_URL: STATIC_URL,
  UPSTASH_REDIS_REST_TOKEN: STATIC_TOKEN,
};

describe('ping path', () => {
  it('ok when SET and GET read-back match', async () => {
    installFetch();
    const results = await pingAll(staticEnv);
    expect(results.map((r) => [r.name, r.status])).toEqual([['theprawnsplit', 'ok']]);
  });

  it('write_fail when SET returns non-200', async () => {
    installFetch({ setStatus: 503 });
    const [result] = await pingAll(staticEnv);
    expect(result.status).toBe('write_fail');
    expect(result.writeStatus).toBe(503);
  });

  it('skipped_no_config without credentials and no upstream calls', async () => {
    const calls = installFetch();
    const results = await pingAll({});
    expect(results.map((r) => [r.name, r.status])).toEqual([
      ['theprawnsplit', 'skipped_no_config'],
    ]);
    expect(calls).toHaveLength(0);
  });
});

describe('account discovery', () => {
  it('pings active databases only and reports tokenless ones as skipped', async () => {
    const calls = installFetch({
      management: [
        { database_name: 'disc1', state: 'active', endpoint: 'disc-one', rest_token: 'tok1' },
        { database_name: 'disc2', state: 'suspended', endpoint: 'disc-two', rest_token: 'tok2' },
        { database_name: 'disc3', state: 'active', endpoint: 'disc-three' },
      ],
    });
    const results = await pingAll({
      ...staticEnv,
      UPSTASH_ACCOUNT_MAIN_EMAIL: 'acct@example.com',
      UPSTASH_ACCOUNT_MAIN_API_KEY: 'acct-key',
    });
    expect(results.map((r) => [r.name, r.status])).toEqual([
      ['theprawnsplit', 'ok'],
      ['main/disc1', 'ok'],
      ['main/disc3', 'skipped_no_config'],
    ]);
    expect(calls.some((c) => c.url.includes('disc-two'))).toBe(false);
  });
});

describe('helpers', () => {
  it('restUrlFromEndpoint normalises slug, host, and full URL', () => {
    expect(restUrlFromEndpoint('disc-one')).toBe('https://disc-one.upstash.io');
    expect(restUrlFromEndpoint('us1-disc-one.upstash.io')).toBe(
      'https://us1-disc-one.upstash.io',
    );
    expect(restUrlFromEndpoint('https://us1-disc-one.upstash.io/')).toBe(
      'https://us1-disc-one.upstash.io',
    );
  });

  it('discoverAccounts scans paired and partial env vars', () => {
    expect(
      discoverAccounts({
        UPSTASH_ACCOUNT_MAIN_EMAIL: 'a@example.com',
        UPSTASH_ACCOUNT_MAIN_API_KEY: 'k1',
        UPSTASH_ACCOUNT_BACKUP_API_KEY: 'k2',
      }),
    ).toEqual([
      {
        label: 'backup',
        emailEnv: 'UPSTASH_ACCOUNT_BACKUP_EMAIL',
        apiKeyEnv: 'UPSTASH_ACCOUNT_BACKUP_API_KEY',
      },
      {
        label: 'main',
        emailEnv: 'UPSTASH_ACCOUNT_MAIN_EMAIL',
        apiKeyEnv: 'UPSTASH_ACCOUNT_MAIN_API_KEY',
      },
    ]);
  });

  it('escapeHtml escapes markup characters', () => {
    expect(escapeHtml('<a href="x">&\'')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  });

  it('getResult extracts result and tolerates invalid JSON', async () => {
    expect(await getResult(Response.json({ result: 'OK' }))).toBe('OK');
    expect(await getResult(new Response('not json'))).toBeUndefined();
  });
});
