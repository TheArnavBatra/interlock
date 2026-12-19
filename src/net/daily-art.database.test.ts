import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { editionStart } from '../lib/daily';

/**
 * Daily artwork (migration 0016) in an in-memory Postgres: planning, job
 * reservation, the call cap, locking at midnight, and keeping future pictures
 * from players. The server is the service role; players are 'authenticated'.
 */
const DIR = 'supabase/migrations';
let db: PGlite;
const TESS = '11111111-1111-4111-8111-111111111111';

beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync('supabase/test/supabase-stub.sql', 'utf8'));
  for (const f of readdirSync(DIR).filter((f: string) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
  await db.exec(`insert into auth.users values ('${TESS}', 'tess@x')`);
}, 60_000);

type Row = Record<string, any>;
async function asRole(role: 'authenticated' | 'service_role' | 'anon', uid: string | null, sql: string, params: unknown[] = []): Promise<Row[]> {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? '']);
  await db.exec(`set role ${role}`);
  try { return (await db.query<Row>(sql, params)).rows; } finally { await db.exec('reset role'); }
}
const player = (sql: string, params: unknown[] = []) => asRole('authenticated', TESS, sql, params);
const server = (sql: string, params: unknown[] = []) => asRole('service_role', null, sql, params);
const admin = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
const fails = async (p: Promise<unknown>, msg: string | RegExp) => { await expect(p).rejects.toThrow(msg); };

const setClock = (iso: string) => admin(`select set_config('interlock.test_now', $1, false)`, [iso]);
/** Noon UTC on the day edition `e` is out. */
const onDay = (e: number, hour = 12, min = 0) => setClock(new Date(editionStart(e).getTime() + hour * 3_600_000 + min * 60_000).toISOString());

const plan = (edition: number) => ({ edition, theme: { place: 'bakery' }, prompt: `prompt ${edition}`, title: `Title ${edition}`, clue: `Clue ${edition}.`, seed: edition * 7 });
const planWindow = async (from: number, to: number) =>
  (await server(`select plan_daily_puzzles($1::jsonb) as n`, [JSON.stringify(Array.from({ length: to - from + 1 }, (_, i) => plan(from + i)))]))[0].n as number;
const reserve = async (owner = 'run-a', maxAttempts = 4, cap = 12) =>
  (await server(`select * from reserve_daily_job($1, $2, $3, 300)`, [owner, maxAttempts, cap]))[0] as Row | undefined;
const complete = (e: number, owner = 'run-a', path = `${e}/a.jpg`) =>
  server(`select complete_daily_job($1, $2, $3, 'ab12', 1200, 800, 'flux') as ok`, [e, owner, path]).then((r) => r[0].ok as boolean);
const failJob = (e: number, owner: string, refund: boolean) =>
  server(`select fail_daily_job($1, $2, 'boom', $3) as ok`, [e, owner, refund]).then((r) => r[0].ok as boolean);
const row = async (e: number) => (await admin(`select * from daily_puzzles where edition = $1`, [e]))[0];

// Each test works in its own stretch of editions, far apart.
let base = 100;
beforeEach(async () => {
  base += 40;
  await onDay(base);
});

describe('planning', () => {
  it('plans only tomorrow to a week ahead, once', async () => {
    expect(await planWindow(base - 2, base + 10)).toBe(7);
    const rows = await admin(`select edition from daily_puzzles where edition between $1 and $2 order by edition`, [base - 2, base + 10]);
    expect(rows.map((r) => r.edition)).toEqual([1, 2, 3, 4, 5, 6, 7].map((d) => base + d));
    expect(await planWindow(base + 1, base + 7)).toBe(0); // already planned: nothing changes
  });

  it('plans editions 1–7 before launch', async () => {
    await setClock('2026-11-20T12:00:00Z');
    const [w] = await server(`select * from daily_art_window()`);
    expect([w.first_edition, w.last_edition]).toEqual([1, 7]);
  });
});

describe('job reservation', () => {
  it('hands out each edition once, in order, and skips taken jobs', async () => {
    await planWindow(base + 1, base + 7);
    const a = await reserve('run-a');
    const b = await reserve('run-b');
    expect(a!.edition).toBe(base + 1);
    expect(b!.edition).toBe(base + 2);
    expect(a!.status).toBe('generating');
    expect(a!.attempts).toBe(1);
  });

  it('two runs at once never take the same edition', async () => {
    await planWindow(base + 1, base + 7);
    const got = await Promise.all(['a', 'b', 'c', 'd'].map((o) => reserve(o)));
    const editions = got.map((r) => r!.edition);
    expect(new Set(editions).size).toBe(4);
  });

  it("a crashed run's job comes back after its lease, and only then", async () => {
    await planWindow(base + 1, base + 1);
    expect((await reserve('dies'))!.edition).toBe(base + 1);
    expect(await reserve('next')).toBeUndefined();
    await onDay(base, 12, 6); // 6 minutes later: the 5-minute lease is over
    const again = await reserve('next');
    expect(again!.edition).toBe(base + 1);
    expect(again!.attempts).toBe(2);
    expect(await complete(base + 1, 'dies')).toBe(false); // the old run can't finish it any more
    expect(await complete(base + 1, 'next')).toBe(true);
  });

  it('stops after the daily call cap, counted across runs, and starts again the next day', async () => {
    await planWindow(base + 1, base + 7);
    for (let i = 0; i < 3; i++) {
      const r = await reserve(`run-${i}`, 4, 3);
      await failJob(r!.edition, `run-${i}`, true);
    }
    expect(await reserve('run-x', 4, 3)).toBeUndefined();
    await onDay(base + 1);
    expect(await reserve('run-y', 4, 3)).toBeDefined();
  });

  it('gives up on an edition after its attempts; outages give the attempt back', async () => {
    await planWindow(base + 1, base + 1);
    for (let i = 0; i < 2; i++) {
      await reserve('r', 2);
      expect(await failJob(base + 1, 'r', true)).toBe(true); // outage: refunded
    }
    expect((await row(base + 1)).attempts).toBe(0);
    for (let i = 0; i < 2; i++) {
      await reserve('r', 2);
      await failJob(base + 1, 'r', false); // bad picture: counts
    }
    expect(await reserve('r', 2)).toBeUndefined();
    expect((await row(base + 1)).status).toBe('failed');
  });

  it('marks a job that died on its last attempt as failed', async () => {
    await planWindow(base + 1, base + 1);
    await reserve('r', 1);
    await onDay(base, 12, 10);
    expect(await reserve('r2', 1)).toBeUndefined();
    expect((await row(base + 1)).status).toBe('failed');
  });

  it('logs every reservation and outcome', async () => {
    await planWindow(base + 1, base + 2);
    await reserve('a');
    await complete(base + 1, 'a');
    await reserve('b');
    await failJob(base + 2, 'b', false);
    const log = await admin(`select edition, event from daily_art_log where edition between $1 and $2 order by id`, [base + 1, base + 2]);
    expect(log).toEqual([
      { edition: base + 1, event: 'reserved' }, { edition: base + 1, event: 'ready' },
      { edition: base + 2, event: 'reserved' }, { edition: base + 2, event: 'rejected' },
    ]);
  });
});

describe('locked at midnight', () => {
  it('a picture finishing after its edition is out is not used', async () => {
    await planWindow(base + 1, base + 1);
    await reserve('late');
    await onDay(base + 1, 0, 1);
    expect(await complete(base + 1, 'late')).toBe(false);
    const [p] = await player(`select * from daily_puzzle($1)`, [base + 1]);
    expect(p.kind).toBe('drawn');
  });

  it('an edition that is out can never change or be deleted, even by the server', async () => {
    await planWindow(base + 1, base + 1);
    await reserve('a');
    await complete(base + 1, 'a');
    await onDay(base + 1);
    await fails(server(`update daily_puzzles set clue = 'x' where edition = $1`, [base + 1]), 'daily_published');
    await fails(server(`delete from daily_puzzles where edition = $1`, [base + 1]), 'daily_published');
    await fails(server(`select redo_daily_puzzle($1, '{}'::jsonb, 'p', 't', 'c', 1)`, [base + 1]), 'daily_published');
    await fails(server(`select set_daily_art($1, 'x.jpg', 'ff', 10, 10, '', '')`, [base + 1]), 'daily_published');
    await fails(server(`insert into daily_puzzles (edition, theme, prompt, title, clue, seed) values ($1, '{}', 'p', 't', 'c', 1)`, [base - 5]), 'daily_published');
  });

  it('an edition with no ready picture stays drawn for everyone, forever', async () => {
    await planWindow(base + 1, base + 1); // planned, never made
    await onDay(base + 1);
    expect((await player(`select kind from daily_puzzle($1)`, [base + 1]))[0].kind).toBe('drawn');
    expect(await reserve('r')).toBeUndefined(); // can't be made now
    await onDay(base + 3);
    expect((await player(`select kind from daily_puzzle($1)`, [base + 1]))[0].kind).toBe('drawn');
  });
});

describe('preview and replace', () => {
  it('redoes an edition not out yet with a new plan, and returns the old file', async () => {
    await planWindow(base + 1, base + 1);
    await reserve('a');
    await complete(base + 1, 'a', `${base + 1}/old.jpg`);
    const [{ old }] = await server(`select redo_daily_puzzle($1, '{"place":"railway"}', 'new prompt', 'New', 'New clue.', 99) as old`, [base + 1]);
    expect(old).toBe(`${base + 1}/old.jpg`);
    const r = await row(base + 1);
    expect([r.status, r.prompt, r.attempts, r.art_path]).toEqual(['pending', 'new prompt', 0, null]);
  });

  it('uses your own picture for an edition not out yet', async () => {
    await planWindow(base + 1, base + 1);
    await server(`select set_daily_art($1, $2, 'cd34', 1500, 1000, 'Our garden', '')`, [base + 1, `${base + 1}/mine.jpg`]);
    const r = await row(base + 1);
    expect([r.status, r.source, r.title, r.clue]).toEqual(['ready', 'upload', 'Our garden', `Clue ${base + 1}.`]);
  });
});

describe('what players can see', () => {
  it("today's and past editions only, and never prompts or plans", async () => {
    await planWindow(base + 1, base + 2);
    await reserve('a');
    await complete(base + 1, 'a');
    await fails(player(`select * from daily_puzzle($1)`, [base + 1]), 'daily_not_out');
    await fails(player(`select * from daily_puzzles`), /permission denied/);
    await fails(player(`select * from daily_art_log`), /permission denied/);
    await fails(asRole('anon', null, `select * from daily_puzzle($1)`, [base]), /permission denied|not_signed_in/);
    await onDay(base + 1);
    const [p] = await player(`select * from daily_puzzle($1)`, [base + 1]);
    expect(p).toEqual({ edition: base + 1, kind: 'art', title: `Title ${base + 1}`, clue: `Clue ${base + 1}.`, art_path: `${base + 1}/a.jpg`, width: 1200, height: 800 });
    expect(Object.keys(p)).not.toContain('prompt');
  });

  it('the bucket serves a picture only once its edition is out', async () => {
    await planWindow(base + 1, base + 2);
    for (const [e, o] of [[base + 1, 'a'], [base + 2, 'b']] as const) {
      await reserve(o);
      await complete(e, o, `${e}/pic.jpg`);
      await admin(`insert into storage.objects (bucket_id, name) values ('daily-art', $1)`, [`${e}/pic.jpg`]);
    }
    await admin(`insert into storage.objects (bucket_id, name) values ('daily-art', $1)`, [`${base + 3}/stray.jpg`]);
    const seen = async (e: number) =>
      (await player(`select name from storage.objects where bucket_id = 'daily-art' and name like $1`, [`${e}/%`])).map((r) => r.name);
    expect([...await seen(base + 1), ...await seen(base + 2), ...await seen(base + 3)]).toEqual([]);
    await onDay(base + 1);
    expect(await seen(base + 1)).toEqual([`${base + 1}/pic.jpg`]);
    expect([...await seen(base + 2), ...await seen(base + 3)]).toEqual([]);
  });

  it('players and anonymous visitors cannot plan, reserve, finish or replace jobs', async () => {
    for (const sql of [
      `select plan_daily_puzzles('[]'::jsonb)`,
      `select * from reserve_daily_job('me')`,
      `select complete_daily_job(1, 'me', 'x', 'y', 1, 1, 'm')`,
      `select fail_daily_job(1, 'me', 'x')`,
      `select redo_daily_puzzle(1, '{}', 'p', 't', 'c', 1)`,
      `select set_daily_art(1, 'x', 'y', 1, 1, 't', 'c')`,
    ]) {
      await fails(player(sql), /permission denied/);
      await fails(asRole('anon', null, sql), /permission denied/);
    }
  });
});

describe('the Daily still plays the same with stored art', () => {
  it('Solo start and credit are unchanged for an edition with a stored picture', async () => {
    await onDay(base - 1);
    await planWindow(base, base);
    await reserve('a');
    await complete(base, 'a');
    await onDay(base);
    const [room] = await player(`select * from start_daily(false, 'Tess')`);
    for (let i = 0; i < 24; i++) {
      await admin(`insert into pieces (room_id, idx, x, y, group_id, placed, placed_by, placed_at) values ($1, $2, 0.5, 0.5, $2, true, $3, now())`, [room.room_id ?? room.id, i, TESS]);
    }
    await player(`select finish_room($1, 0, 0)`, [room.room_id ?? room.id]);
    const res = await player(`select edition, mode, placed from daily_results where edition = $1`, [base]);
    expect(res).toEqual([{ edition: base, mode: 'solo', placed: 24 }]);
  });
});
