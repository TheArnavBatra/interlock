import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { editionStart } from '../../src/lib/daily';
import { GenError } from './cloudflare';
import { sceneJpeg } from './fixtures';
import { runDailyArt, seedFor, type DailyDb, type RunDeps } from './run';
import { freshDb, memStorage as bucket, type Row } from './testing/pg';

/**
 * The Daily art job against the real migrations (PGlite) with a fake picture
 * maker and an in-memory bucket. No test calls Cloudflare.
 */
let q: (sql: string, params?: unknown[]) => Promise<Row[]>;
let setClock: (at: Date) => Promise<unknown>;
let noonOf: (e: number) => Date;
let asPlayer: (sql: string, params?: unknown[]) => Promise<Row[]>;
let pgDb: DailyDb;
beforeAll(async () => {
  ({ q, setClock, noonOf, asPlayer, jobDb: pgDb } = await freshDb());
}, 60_000);

let files: Map<string, Uint8Array>;
const memStorage = (failing = false) => bucket(files, failing);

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
    const [p] = await asPlayer(`select kind from daily_puzzle($1)`, [base + 2]);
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
    expect((await asPlayer(`select kind from daily_puzzle($1)`, [base + 7]))[0].kind).toBe('drawn');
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
