import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { generateImage, GenError } from './cloudflare';
import { dailyGenerator } from './env';
import { cloudflareReply, sceneJpeg } from './fixtures';
import { freshDb, type Row } from './testing/pg';
import type { Ledger } from './store';
import { noNetwork } from '../imagine/testing/pg';

/**
 * Every physical Cloudflare call the Daily makes (cron, first fill, admin redo,
 * and a retry without the seed) is recorded in the shared ledger before it is
 * sent, so Imagine's budget sees it. Fake Cloudflare replies only.
 */
let q: (sql: string, params?: unknown[]) => Promise<Row[]>;
let setClock: (at: Date) => Promise<unknown>;
let ledger: Ledger;
let trap: ReturnType<typeof noNetwork>;
let day = 0;
beforeAll(async () => {
  ({ q, setClock } = await freshDb());
  ledger = {
    async recordDailyCall(ref) { return (await q(`select ai_record_daily_call($1) as ok`, [ref]))[0].ok; },
    async pause(seconds) { await q(`select ai_pause($1)`, [Math.round(seconds)]); },
  };
}, 60_000);
beforeEach(async () => {
  trap = noNetwork();
  await setClock(new Date(Date.UTC(2027, 6, 1 + day++, 12)));
  await q(`update ai_settings set paused_until = null`);
});
afterEach(() => { expect(trap).not.toHaveBeenCalled(); trap.mockRestore(); });
const today = async () => (await q(`select count(*)::int as n from ai_calls where day = ai_today() and kind = 'daily'`))[0].n;
const make = (f: typeof fetch) => dailyGenerator(ledger, (o) => generateImage({ accountId: 'a', token: 't', fetch: f, ...o }));

it('records one call per picture', async () => {
  await make(vi.fn(async () => cloudflareReply(sceneJpeg(1))) as never)('prompt', 5);
  expect(await today()).toBe(1);
});

it('records the retry without a seed as a second call', async () => {
  const f = vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({ success: false, errors: [{ code: 1, message: 'seed is not allowed' }] }), { status: 400 }))
    .mockResolvedValueOnce(cloudflareReply(sceneJpeg(2)));
  await make(f as never)('prompt', 5);
  expect(f).toHaveBeenCalledTimes(2);
  expect(await today()).toBe(2);
});

it('stops before sending when the shared budget is used up', async () => {
  await q(`insert into ai_calls (day, kind, neurons, ref) values (ai_today(), 'imagine', 8000, 'x')`);
  const f = vi.fn();
  await expect(make(f as never)('prompt', 5)).rejects.toMatchObject({ kind: 'budget' });
  expect(f).not.toHaveBeenCalled();
  expect(new GenError('budget', 'x').outage).toBe(true); // the Daily gives the attempt back and stops
});

it('a 429 pauses every call', async () => {
  const f = vi.fn(async () => new Response('{}', { status: 429, headers: { 'retry-after': '300' } }));
  await expect(make(f as never)('prompt', 5)).rejects.toMatchObject({ kind: 'rate_limited', retryAfter: 300 });
  expect((await q(`select ai_record_daily_call('next') as ok`))[0].ok).toBe(false);
  expect((await q(`select paused_until > daily_now() as p from ai_settings`))[0].p).toBe(true);
});
