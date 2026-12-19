import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { handleCron } from '../../api/cron/daily-art';
import type { RunDeps } from './run';

const SECRET = 'a-long-random-cron-secret-123';
const env = { CRON_SECRET: SECRET, CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 't', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' };
const req = (auth?: string, method = 'GET') =>
  new Request('https://interlock.vercel.app/api/cron/daily-art', { method, headers: auth ? { Authorization: auth } : {} });

/** A job whose every part would fail loudly if it were reached. */
const trap = () => {
  const deps = vi.fn((): RunDeps => { throw new Error('the job must not run'); });
  return deps;
};

describe('the cron endpoint', () => {
  it('refuses requests without the secret, with a wrong one, or not from GET, and runs nothing', async () => {
    for (const [r, status] of [
      [req(), 401], [req('Bearer wrong'), 401], [req(`Bearer ${SECRET}x`), 401], [req(SECRET), 401],
      [req(`bearer ${SECRET}`), 401], [req(`Bearer ${SECRET}`, 'POST'), 405],
    ] as const) {
      const deps = trap();
      const res = await handleCron(r, env, deps);
      expect(res.status).toBe(status);
      expect(deps).not.toHaveBeenCalled();
    }
  });

  it('never runs when CRON_SECRET is unset or too short, whatever the request says', async () => {
    for (const secret of [undefined, '', 'short']) {
      const deps = trap();
      const res = await handleCron(req(`Bearer ${secret}`), { ...env, CRON_SECRET: secret }, deps);
      expect(res.status).toBe(503);
      expect(deps).not.toHaveBeenCalled();
    }
  });

  it('names missing settings without showing any values', async () => {
    const res = await handleCron(req(`Bearer ${SECRET}`), { CRON_SECRET: SECRET, CLOUDFLARE_API_TOKEN: 'tok-value' });
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body.missing).toEqual(['CLOUDFLARE_ACCOUNT_ID', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY']);
    expect(JSON.stringify(body)).not.toContain('tok-value');
  });

  it('runs the job with the right secret and reports what it did', async () => {
    const deps = vi.fn((): RunDeps => ({
      db: {
        window: async () => ({ first: 5, last: 11 }), plan: async () => 7, reserve: async () => null,
        complete: async () => true, fail: async () => true, recentHashes: async () => [],
      },
      storage: { upload: async () => {}, remove: async () => {} },
      generate: vi.fn(), model: 'm', owner: 'o',
    }));
    const tidy = vi.fn(async () => 3);
    const res = await handleCron(req(`Bearer ${SECRET}`), env, deps, tidy);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ planned: 7, made: [], rejected: [], calls: 0, stopped: null, imagineCleaned: 3 });
  });

  it("still reports the Daily if tidying Imagine's previews fails", async () => {
    const deps = vi.fn((): RunDeps => ({
      db: {
        window: async () => ({ first: 5, last: 11 }), plan: async () => 0, reserve: async () => null,
        complete: async () => true, fail: async () => true, recentHashes: async () => [],
      },
      storage: { upload: async () => {}, remove: async () => {} },
      generate: vi.fn(), model: 'm', owner: 'o',
    }));
    const res = await handleCron(req(`Bearer ${SECRET}`), env, deps, async () => { throw new Error('db down'); });
    expect(res.status).toBe(200);
    expect((await res.json()).imagineCleaned).toBeNull();
  });

  it('reports a database outage as a failed run', async () => {
    const deps = (): RunDeps => ({
      db: { window: async () => { throw new Error('connect ECONNREFUSED'); } } as unknown as RunDeps['db'],
      storage: { upload: async () => {}, remove: async () => {} }, generate: vi.fn(), model: 'm', owner: 'o',
    });
    const res = await handleCron(req(`Bearer ${SECRET}`), env, deps);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('run_failed');
  });
});

describe('vercel.json', () => {
  const cfg = JSON.parse(readFileSync('vercel.json', 'utf8'));
  it('runs the job once a day (Vercel Hobby allows no more), at a time far from midnight UTC', () => {
    expect(cfg.crons).toEqual([{ path: '/api/cron/daily-art', schedule: '0 12 * * *' }]);
    expect(existsSync('api/cron/daily-art.ts')).toBe(true);
    expect(cfg.functions['api/cron/daily-art.ts'].maxDuration).toBeLessThanOrEqual(300);
  });
  it('sends app routes to the app but leaves /api alone', () => {
    const re = new RegExp(`^${cfg.rewrites[0].source.replace('/(', '/(')}$`);
    expect(re.test('/r/ABC123')).toBe(true);
    expect(re.test('/daily')).toBe(true);
    expect(re.test('/api/cron/daily-art')).toBe(false);
  });
  it('has nothing but the two endpoints in api/ (every file there becomes a public endpoint)', () => {
    expect(readdirSync('api', { recursive: true }).filter((f) => String(f).endsWith('.ts')).map(String).sort()).toEqual(['cron/daily-art.ts', 'imagine.ts']);
    expect(cfg.functions['api/imagine.ts'].maxDuration).toBeLessThanOrEqual(300);
  });
});
