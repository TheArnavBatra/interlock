import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { editionStart } from '../../src/lib/daily';
import { GenError } from './cloudflare';
import { sceneJpeg } from './fixtures';
import { runDailyArt, seedFor, type ArtStorage, type DailyDb, type RunDeps } from './run';

/**
 * The Daily art job against the real migrations (PGlite) with a fake picture
 * maker and an in-memory bucket. No test calls Cloudflare.
 */
let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync('supabase/test/supabase-stub.sql', 'utf8'));
  for (const f of readdirSync('supabase/migrations').filter((f: string) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'));
}, 60_000);

type Row = Record<string, any>;
const q = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
const setClock = (at: Date) => q(`select set_config('interlock.test_now', $1, false)`, [at.toISOString()]);
const noonOf = (e: number) => new Date(editionStart(e).getTime() + 12 * 3_600_000);

/** The job's database, through the same SQL functions the server calls. */
const pgDb: DailyDb = {
  async window() { const [w] = await q(`select * from daily_art_window()`); return { first: w.first_edition, last: w.last_edition }; },
  async plan(rows) {
    const [r] = await q(`select plan_daily_puzzles($1::jsonb) as n`, [JSON.stringify(rows.map(({ edition, theme, prompt, title, clue, seed }) => ({ edition, theme, prompt, title, clue, seed })))]);
    return r.n;
  },
  async reserve(owner, l) {
    const [j] = await q(`select * from reserve_daily_job($1, $2, $3, $4)`, [owner, l.maxAttempts, l.dailyCap, l.leaseSeconds]);
    return j ? { edition: j.edition, prompt: j.prompt, seed: j.seed, attempts: j.attempts } : null;
  },
  async complete(edition, owner, a) {
    const [r] = await q(`select complete_daily_job($1, $2, $3, $4, $5, $6, $7) as ok`, [edition, owner, a.path, a.hash, a.width, a.height, a.model]);
    return r.ok;
  },
  async fail(edition, owner, error, refund) {
    const [r] = await q(`select fail_daily_job($1, $2, $3, $4) as ok`, [edition, owner, error, refund]);
    return r.ok;
  },
  async recentHashes(limit) {
    return (await q(`select art_hash from daily_puzzles where status = 'ready' order by edition desc limit $1`, [limit])).map((r) => r.art_hash);
  },
};

let files: Map<string, Uint8Array>;
const memStorage = (failing = false): ArtStorage => ({
  async upload(path, bytes) {
    if (failing) throw new Error('bucket unavailable');
    if (files.has(path)) throw new Error('The resource already exists');
    files.set(path, bytes);
  },
  async remove(path) { files.delete(path); },
});

/** A picture maker that draws a different test scene for every seed. */
const drawn = () => vi.fn(async (_prompt: string, seed: number) => sceneJpeg(seed % 100000));

let base = 300;
const window = () => ({ first: base + 1, last: base + 7 });
const rowsIn = async (w = window()) => q(`select edition, status, attempts, art_path, last_error from daily_puzzles where edition between $1 and $2 order by edition`, [w.first, w.last]);
const run = (over: Partial<RunDeps> = {}) =>
  runDailyArt({ db: pgDb, storage: memStorage(), generate: drawn(), model: 'test-model', owner: `run-${Math.random()}`, ...over });

beforeEach(async () => {
  base += 30;
  files = new Map();
  await setClock(noonOf(base));
});

describe('the daily art job', () => {
  it('fills the seven-day buffer three pictures per run, then makes no more calls', async () => {
    const generate = drawn();
    const reports = [];
    for (let i = 0; i < 4; i++) reports.push(await run({ generate }));
    expect(reports.map((r) => r.made.length)).toEqual([3, 3, 1, 0]);
    expect(reports[0].planned).toBe(7);
    expect(reports[3].calls).toBe(0);
    expect(generate).toHaveBeenCalledTimes(7);
    const rows = await rowsIn();
    expect(rows.every((r) => r.status === 'ready')).toBe(true);
    expect(rows.map((r) => r.edition)).toEqual([1, 2, 3, 4, 5, 6, 7].map((d) => base + d));
    expect(new Set(rows.map((r) => r.art_path)).size).toBe(7);
    for (const r of rows) expect(files.has(r.art_path)).toBe(true);
  });

  it('keeps the buffer topped up a day at a time', async () => {
    for (let i = 0; i < 3; i++) await run({ limits: { perRun: 7 } });
    await setClock(noonOf(base + 1));
    const r = await run();
    expect(r.planned).toBe(1);
    expect(r.made).toEqual([base + 8]);
  });

  it('sends each try a different seed', async () => {
    expect(seedFor({ edition: 1, prompt: '', seed: 100, attempts: 1 })).toBe(100);
    expect(seedFor({ edition: 1, prompt: '', seed: 100, attempts: 2 })).toBe(8019);
  });

  it('a rate limit stops the run and does not use up the attempt', async () => {
    const generate = vi.fn().mockRejectedValue(new GenError('rate_limited', 'Rate limited'));
    const r = await run({ generate });
    expect(r).toMatchObject({ made: [], calls: 1, stopped: 'rate_limited' });
    const [first] = await rowsIn();
    expect([first.status, first.attempts]).toEqual(['pending', 0]);
  });

  it('a timeout or Cloudflare error stops the run until tomorrow', async () => {
    for (const kind of ['timeout', 'server', 'auth'] as const) {
      const r = await run({ generate: vi.fn().mockRejectedValue(new GenError(kind, kind)) });
      expect(r.stopped).toBe(kind);
      expect(r.calls).toBe(1);
    }
    expect((await rowsIn())[0].attempts).toBe(0);
  });

  it('an invalid picture counts as an attempt and the next try gets a new seed', async () => {
    const generate = vi.fn()
      .mockResolvedValueOnce(new Uint8Array([1, 2, 3])) // not a JPEG
      .mockImplementation(async (_p: string, seed: number) => sceneJpeg(seed % 100000));
    const r = await run({ generate });
    expect(r.rejected).toEqual([{ edition: base + 1, reason: 'not_jpeg' }]);
    expect(r.made).toEqual([base + 1, base + 2]);
    expect(generate.mock.calls[0][1]).not.toBe(generate.mock.calls[1][1]);
    expect((await rowsIn())[0].attempts).toBe(2);
  });

  it('rejects duplicates, and an edition that never gets a good picture stays drawn', async () => {
    const same = sceneJpeg(4242);
    const r = await run({ generate: vi.fn().mockResolvedValue(same), limits: { perRun: 6, maxAttempts: 3 } });
    expect(r.made).toEqual([base + 1]);
    expect(r.rejected.map((x) => x.reason)).toEqual(['duplicate', 'duplicate', 'duplicate', 'duplicate', 'duplicate']);
    const rows = await rowsIn();
    expect(rows[1]).toMatchObject({ status: 'failed', attempts: 3 });
    expect(rows[1].last_error).toMatch(/recent picture/);
    // When its day comes, players get the procedural picture.
    await setClock(noonOf(base + 2));
    await q(`select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false)`);
    const [p] = await q(`select kind from daily_puzzle($1)`, [base + 2]);
    expect(p.kind).toBe('drawn');
  });

  it('a storage failure leaves the edition for the next run and saves nothing', async () => {
    const r = await run({ storage: memStorage(true) });
    expect(r.stopped).toBe('storage');
    const [first] = await rowsIn();
    expect([first.status, first.attempts, first.art_path]).toEqual(['pending', 0, null]);
    expect(files.size).toBe(0);
  });

  it('two runs at the same time never make the same edition', async () => {
    const slow = vi.fn(async (_p: string, seed: number) => { await new Promise((r) => setTimeout(r, 20)); return sceneJpeg(seed % 100000); });
    const [a, b] = await Promise.all([run({ generate: slow, owner: 'a' }), run({ generate: slow, owner: 'b' })]);
    const made = [...a.made, ...b.made];
    expect(made.length).toBe(6);
    expect(new Set(made).size).toBe(6);
    expect(slow).toHaveBeenCalledTimes(6);
    expect(files.size).toBe(6);
  });

  it('a picture that finishes after its edition comes out is thrown away', async () => {
    await run({ limits: { perRun: 6 } }); // #1–#6 ready, #7 left
    await setClock(new Date(editionStart(base + 7).getTime() - 30_000)); // 23:59:30 the day before #7
    const late = vi.fn(async (_p: string, seed: number) => {
      await setClock(new Date(editionStart(base + 7).getTime() + 30_000)); // it's 00:00:30 when the picture arrives
      return sceneJpeg(seed % 100000);
    });
    const r = await run({ generate: late, limits: { perRun: 1 } });
    expect(r.rejected).toEqual([{ edition: base + 7, reason: 'too_late' }]);
    expect([...files.keys()].some((k) => k.startsWith(`${base + 7}/`))).toBe(false);
    await q(`select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false)`);
    expect((await q(`select kind from daily_puzzle($1)`, [base + 7]))[0].kind).toBe('drawn');
  });

  it('stops at the daily call cap, even across runs', async () => {
    const generate = vi.fn().mockResolvedValue(new Uint8Array([0])); // always rejected
    const limits = { perRun: 3, dailyCap: 5, maxAttempts: 9 };
    const a = await run({ generate, limits });
    const b = await run({ generate, limits });
    const c = await run({ generate, limits });
    expect([a.calls, b.calls, c.calls]).toEqual([3, 2, 0]);
    expect(generate).toHaveBeenCalledTimes(5);
  });

  it('stops starting pictures when its time is nearly up', async () => {
    let now = 0;
    const generate = vi.fn(async (_p: string, seed: number) => { now += 150_000; return sceneJpeg(seed % 100000); });
    const r = await run({ generate, clock: () => now });
    expect(r.calls).toBe(2);
    expect(r.stopped).toBe('time');
  });

  it('never touches an edition once it is out', async () => {
    for (let i = 0; i < 3; i++) await run({ limits: { perRun: 7 } });
    const before = await q(`select * from daily_puzzles where edition = $1`, [base + 2]);
    await setClock(noonOf(base + 3));
    for (let i = 0; i < 3; i++) await run({ limits: { perRun: 7 } });
    expect(await q(`select * from daily_puzzles where edition = $1`, [base + 2])).toEqual(before);
  });
});
