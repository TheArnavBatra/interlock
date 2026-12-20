import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { dailyRoomSeed, editionAt, editionStart } from '../lib/daily';

/**
 * The Daily's database rules (migration 0015) in an in-memory Postgres, as different
 * players, with the server clock moved through interlock.test_now.
 *
 * Not covered here: real concurrency. PGlite has one connection, so "two starts at
 * once" and "both players finish at once" run one after the other; the row locks
 * that order them in Postgres are checked on staging (docs/daily-and-modes-plan.md).
 */
const DIR = 'supabase/migrations';
let db: PGlite;

const TESS = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';
const NIA = '33333333-3333-4333-8333-333333333333';

beforeAll(async () => {
  db = new PGlite();
  await db.exec(readFileSync('supabase/test/supabase-stub.sql', 'utf8'));
  for (const f of readdirSync(DIR).filter((f: string) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
  await db.exec(`insert into auth.users values ('${TESS}', 'tess@x'), ('${SAM}', 'sam@x'), ('${NIA}', 'nia@x')`);
}, 60_000);

type Row = Record<string, any>;
async function as(uid: string | null, sql: string, params: unknown[] = []): Promise<Row[]> {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? '']);
  await db.exec('set role authenticated');
  try { return (await db.query<Row>(sql, params)).rows; } finally { await db.exec('reset role'); }
}
const admin = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;

/** Move the server clock. Each test gets its own day, so results don't collide. */
const setClock = (iso: string) => admin(`select set_config('interlock.test_now', $1, false)`, [iso]);
let day = 30;
const nextDay = async (hour = 12) => {
  day += 2;
  const at = new Date(editionStart(day).getTime() + hour * 3_600_000);
  await setClock(at.toISOString());
  return { edition: day, at };
};

const startDaily = async (uid: string, together = false, name = 'P') =>
  (await as(uid, `select * from start_daily($1, $2)`, [together, name]))[0];

/** Lay out all 24 pieces; `placedBy[i]` placed piece i (null: still loose). */
async function pieces(roomId: string, placedBy: (string | null)[]) {
  for (let i = 0; i < placedBy.length; i++) {
    const by = placedBy[i];
    await admin(
      `insert into pieces (room_id, idx, x, y, group_id, placed, placed_by, placed_at) values ($1, $2, 0.5, 0.5, $2, $3, $4, $5)
       on conflict (room_id, idx) do update set placed = excluded.placed, placed_by = excluded.placed_by, placed_at = excluded.placed_at`,
      [roomId, i, by != null, by, by ? new Date().toISOString() : null],
    );
  }
}
const all = (uid: string, n = 24) => Array<string | null>(n).fill(uid);
const results = (uid: string, edition?: number) =>
  as(uid, `select * from daily_results where ${edition ? 'edition = $1' : 'true'} order by edition`, edition ? [edition] : []);

beforeEach(() => setClock(''));

describe('the Daily clock', () => {
  it('matches the app: edition numbers, leap days and the room seed', async () => {
    for (const iso of ['2026-12-01T00:00:00Z', '2026-12-01T23:59:59.999Z', '2027-03-14T09:30:00Z', '2028-02-29T12:00:00Z', '2031-07-04T05:00:00Z']) {
      const [{ e }] = await admin(`select daily_edition($1::timestamptz) as e`, [iso]);
      expect(e).toBe(editionAt(new Date(iso)));
    }
    for (const e of [1, 2, 7, 42, 365, 3000, 99999]) {
      expect((await admin(`select daily_room_seed($1) as s`, [e]))[0].s).toBe(dailyRoomSeed(e));
    }
  });

  it("tells the app today's edition and the next reset by the server's clock", async () => {
    await setClock('2027-01-05T23:15:00Z');
    const [t] = await as(TESS, `select * from daily_today()`);
    expect(t.edition).toBe(editionAt(new Date('2027-01-05T23:15:00Z')));
    expect(new Date(t.reset_at).toISOString()).toBe('2027-01-06T00:00:00.000Z');
  });
});

describe('starting the Daily', () => {
  it('makes a fixed 6 × 4 room for the edition, private by default', async () => {
    const { edition } = await nextDay();
    const r = await startDaily(TESS);
    expect(r).toMatchObject({
      puzzle_id: `daily:${edition}`, cols: 6, rows: 4, rotation: false, capacity: 1,
      daily_edition: edition, seed: dailyRoomSeed(edition), guide_mode: 'off', status: 'lobby',
    });
    await expect(as(SAM, `select join_room($1, 'Sam')`, [r.code])).rejects.toThrow('room_private');
  });

  it('gives everyone the same picture, cut and start', async () => {
    await nextDay();
    const a = await startDaily(TESS), b = await startDaily(SAM, true);
    expect(a.id).not.toBe(b.id);
    expect([a.puzzle_id, a.seed, a.cols, a.rows]).toEqual([b.puzzle_id, b.seed, b.cols, b.rows]);
  });

  it('resumes the room you started today instead of making another', async () => {
    await nextDay(1);
    const first = await startDaily(TESS, true);
    expect(first.capacity).toBe(2);
    expect((await startDaily(TESS, true)).id).toBe(first.id);
    expect((await startDaily(TESS, false)).id).toBe(first.id); // the first choice stands
    await nextDay(1);
    expect((await startDaily(TESS)).id).not.toBe(first.id); // a new day, a new room
  });

  it('starts afresh if you deleted today\'s room', async () => {
    await nextDay();
    const first = await startDaily(TESS);
    await as(TESS, `select delete_room($1)`, [first.id]);
    const again = await startDaily(TESS);
    expect(again.id).not.toBe(first.id);
  });

  it('needs a signed-in player', async () => {
    await nextDay();
    await expect(as(null, `select start_daily(false, 'X')`)).rejects.toThrow('not_signed_in');
  });

  it('keeps the attempts table away from players', async () => {
    await expect(as(TESS, `select * from daily_attempts`)).rejects.toThrow();
  });
});

describe('earning the Daily', () => {
  it('credits a solo finish once, with time and hints', async () => {
    const { edition, at } = await nextDay(9);
    const r = await startDaily(TESS);
    await admin(`update rooms set started_at = $2 where id = $1`, [r.id, new Date(at.getTime() - 95_000).toISOString()]);
    await pieces(r.id, all(TESS));
    const [done] = await as(TESS, `select * from finish_room($1, 3, 2)`, [r.id]);
    expect(done.status).toBe('finished');
    const [res] = await results(TESS, edition);
    expect(res).toMatchObject({ edition, room_id: r.id, mode: 'solo', placed: 24, seconds: 95, hints: 2 });
    // Finishing again (a retry, a reload) doesn't add or lose anything.
    await as(TESS, `select finish_room($1, 0, 0)`, [r.id]);
    expect(await results(TESS, edition)).toHaveLength(1);
    expect((await results(TESS, edition))[0].hints).toBe(2);
  });

  it('credits both players of a Daily done together', async () => {
    const { edition } = await nextDay();
    const r = await startDaily(TESS, true, 'Tess');
    await as(SAM, `select join_room($1, 'Sam')`, [r.code]);
    await pieces(r.id, [...all(TESS, 14), ...all(SAM, 10)]);
    await as(SAM, `select finish_room($1, 0, 1)`, [r.id]);
    await as(TESS, `select finish_room($1, 0, 0)`, [r.id]);
    expect((await results(TESS, edition))[0]).toMatchObject({ mode: 'together', placed: 14, hints: 0 });
    expect((await results(SAM, edition))[0]).toMatchObject({ mode: 'together', placed: 10, hints: 1 });
  });

  it("lets you help a friend after your own, without a second credit, and doesn't block theirs", async () => {
    const { edition } = await nextDay();
    const mine = await startDaily(SAM);
    await pieces(mine.id, all(SAM));
    await as(SAM, `select finish_room($1)`, [mine.id]);
    const friend = await startDaily(NIA, true, 'Nia');
    await as(SAM, `select join_room($1, 'Sam')`, [friend.code]);
    await pieces(friend.id, [...all(NIA, 4), ...all(SAM, 20)]);
    await as(NIA, `select finish_room($1)`, [friend.id]);
    const [samRes] = await results(SAM, edition);
    expect(samRes).toMatchObject({ room_id: mine.id, mode: 'solo', placed: 24 }); // his first result stands
    expect((await results(NIA, edition))[0]).toMatchObject({ room_id: friend.id, mode: 'together', placed: 4 });
  });

  it('gives nothing to a member who placed no pieces', async () => {
    const { edition } = await nextDay();
    const r = await startDaily(TESS, true);
    await as(NIA, `select join_room($1, 'Nia')`, [r.code]);
    await pieces(r.id, all(TESS));
    await as(NIA, `select finish_room($1)`, [r.id]);
    expect(await results(NIA, edition)).toEqual([]);
    expect((await results(TESS, edition))[0].mode).toBe('solo');
  });

  it('counts a finish after midnight as practice', async () => {
    const { edition } = await nextDay(23);
    const r = await startDaily(TESS);
    await pieces(r.id, all(TESS));
    await setClock(editionStart(edition + 1).toISOString());
    const [done] = await as(TESS, `select * from finish_room($1)`, [r.id]);
    expect(done.status).toBe('finished');
    expect(await results(TESS, edition)).toEqual([]);
  });

  it('needs every one of the 24 pieces placed', async () => {
    const { edition } = await nextDay();
    const r = await startDaily(TESS);
    await pieces(r.id, [...all(TESS, 23), null]);
    expect((await as(TESS, `select * from finish_room($1)`, [r.id]))[0].status).toBe('lobby');
    expect(await results(TESS, edition)).toEqual([]);
  });

  it("doesn't credit a regular game, even with a Daily picture", async () => {
    const { edition } = await nextDay();
    const [r] = await as(TESS, `select * from create_room($1, 6, 4, false, true, 'Tess')`, [`daily:${edition - 1}`]);
    await pieces(r.id, all(TESS));
    expect((await as(TESS, `select * from finish_room($1)`, [r.id]))[0].status).toBe('finished');
    expect(await results(TESS, edition - 1)).toEqual([]);
    expect(await results(TESS, edition)).toEqual([]);
  });

  it('keeps results when the room is deleted', async () => {
    const { edition } = await nextDay();
    const r = await startDaily(TESS);
    await pieces(r.id, all(TESS));
    await as(TESS, `select finish_room($1)`, [r.id]);
    await as(TESS, `select delete_room($1)`, [r.id]);
    expect((await results(TESS, edition))[0]).toMatchObject({ room_id: null, placed: 24 });
  });
});

describe('what players cannot change', () => {
  it('cannot write or read anyone else\'s results', async () => {
    const { edition } = await nextDay();
    await expect(as(TESS, `insert into daily_results (user_id, edition, mode, placed, seconds, finished_at) values ($1, $2, 'solo', 24, 1, now())`, [TESS, edition]))
      .rejects.toThrow();
    const r = await startDaily(SAM);
    await pieces(r.id, all(SAM));
    await as(SAM, `select finish_room($1)`, [r.id]);
    expect(await as(TESS, `select * from daily_results where user_id = $1`, [SAM])).toEqual([]);
    await expect(as(SAM, `update daily_results set seconds = 1 where user_id = $1`, [SAM])).rejects.toThrow();
    await expect(as(SAM, `delete from daily_results where user_id = $1`, [SAM])).rejects.toThrow();
  });

  it("cannot change a Daily room's picture, grid, seed or edition", async () => {
    const { edition } = await nextDay();
    const r = await startDaily(TESS, true);
    for (const set of [`puzzle_id = 'harbour-dusk'`, `puzzle_id = 'daily:${edition + 1}'`, 'cols = 8', 'rotation = true', 'seed = 7', `daily_edition = ${edition - 1}`]) {
      await expect(as(TESS, `update rooms set ${set} where id = $1`, [r.id])).rejects.toThrow(/daily_fixed|rooms_daily_shape/);
    }
    // Saving the same settings (the Lobby does on Start) is fine.
    await as(TESS, `update rooms set cols = 6, rows = 4, rotation = false, edges_first = true where id = $1`, [r.id]);
  });

  it('cannot turn a regular room into a Daily one, or make one directly', async () => {
    const { edition } = await nextDay();
    const [r] = await as(TESS, `select * from create_room('harbour-dusk', 6, 4, false, true, 'Tess')`);
    await expect(as(TESS, `update rooms set daily_edition = $2 where id = $1`, [r.id, edition])).rejects.toThrow('daily_fixed');
    await expect(as(TESS, `insert into rooms (code, puzzle_id, cols, rows, seed, host_id, daily_edition) values ('AAAAAA', $1, 6, 4, 1, $2, $3)`,
      [`daily:${edition}`, TESS, edition])).rejects.toThrow();
  });

  it('cannot finish or start a room by writing its status', async () => {
    await nextDay();
    const [r] = await as(TESS, `select * from create_room('harbour-dusk', 3, 2, false, true, 'Tess')`);
    for (const set of [`status = 'finished'`, `status = 'playing'`, 'finished_at = now()', `last_piece_by = '${TESS}'`, 'started_at = now()']) {
      await expect(as(TESS, `update rooms set ${set} where id = $1`, [r.id])).rejects.toThrow('not_allowed');
    }
    await as(TESS, `select start_room($1)`, [r.id]);
    expect((await admin(`select status from rooms where id = $1`, [r.id]))[0].status).toBe('playing');
  });

  it("cannot open a Daily picture before its day", async () => {
    const { edition } = await nextDay();
    await expect(as(TESS, `select create_room($1, 6, 4, false, true, 'T')`, [`daily:${edition + 1}`])).rejects.toThrow('daily_not_out');
    await expect(as(TESS, `select create_room('daily:0', 6, 4, false, true, 'T')`)).rejects.toThrow('daily_not_out');
    const [r] = await as(TESS, `select * from create_room('harbour-dusk', 6, 4, false, true, 'T')`);
    await expect(as(TESS, `update rooms set puzzle_id = $2 where id = $1`, [r.id, `daily:${edition + 3}`])).rejects.toThrow('daily_not_out');
    await as(TESS, `update rooms set puzzle_id = $2 where id = $1`, [r.id, `daily:${edition}`]); // today's is out
  });
});

describe('my puzzles and metrics', () => {
  it('marks Daily rooms in My puzzles', async () => {
    const { edition } = await nextDay();
    const r = await startDaily(NIA);
    const row = (await as(NIA, `select * from my_rooms()`)).find((x) => x.room_id === r.id);
    expect(row).toMatchObject({ daily_edition: edition, capacity: 1, total: 24 });
  });

  it('gives the numbers we need from results alone', async () => {
    const [m] = await admin(`
      select count(distinct user_id)::int as players,
             count(*)::int as solves,
             count(*) filter (where mode = 'together')::int as together,
             count(*) filter (where hints > 0)::int as with_hints,
             percentile_cont(0.5) within group (order by seconds) as median_seconds
      from daily_results`);
    expect(m.solves).toBeGreaterThan(0);
    expect(m.players).toBeGreaterThan(0);
    expect(m.together).toBeGreaterThan(0);
  });
});

describe('a Daily locks when its day ends (0020)', () => {
  const move = (uid: string, roomId: string, idx: number) =>
    as(uid, `update pieces set x = 0.1, updated_by = auth.uid() where room_id = $1 and idx = $2 returning idx`, [roomId, idx]);

  it('can be played all day, then not after midnight: no moves, claims or new pieces', async () => {
    const { edition, at } = await nextDay(9);
    const r = await startDaily(TESS);
    await pieces(r.id, Array(24).fill(null));
    expect(await move(TESS, r.id, 3)).toHaveLength(1);
    expect(await as(TESS, `select * from claim_piece($1, 4)`, [r.id])).toHaveLength(1);

    await setClock(new Date(editionStart(edition + 1).getTime() + 60_000).toISOString());
    await expect(move(TESS, r.id, 3)).rejects.toThrow(/daily_over/);
    await expect(as(TESS, `select * from claim_piece($1, 5)`, [r.id])).rejects.toThrow(/daily_over/);
    await expect(as(TESS, `insert into pieces (room_id, idx, x, y, group_id) values ($1, 30, 0, 0, 30)`, [r.id])).rejects.toThrow(/daily_over/);
    expect(await admin(`select daily_over($1) as o`, [r.id])).toEqual([{ o: true }]);
    void at;
  });

  it("a together lobby from yesterday can't be started today", async () => {
    const { edition } = await nextDay(20);
    const r = await startDaily(TESS, true);
    await setClock(new Date(editionStart(edition + 1).getTime() + 1000).toISOString());
    await expect(as(TESS, `select * from start_room($1)`, [r.id])).rejects.toThrow(/daily_over/);
  });

  it("keeps finished Dailies, results and deleting; ordinary rooms are never locked", async () => {
    const { edition } = await nextDay(10);
    const r = await startDaily(SAM);
    await pieces(r.id, all(SAM));
    await as(SAM, `select * from finish_room($1)`, [r.id]);
    await setClock(new Date(editionStart(edition + 2).getTime()).toISOString());
    expect(await results(SAM, edition)).toHaveLength(1);
    const [lib] = await admin(`insert into rooms (code, puzzle_id, cols, rows, seed, host_id) values ('ACDEFG', 'harbour', 6, 4, 7, $1) returning id`, [SAM]);
    await admin(`insert into room_players (room_id, user_id, display_name, color) values ($1, $2, 'Sam', 'me')`, [lib.id, SAM]);
    await pieces(lib.id, Array(24).fill(null));
    expect(await move(SAM, lib.id, 1)).toHaveLength(1);
    const open = await startDaily(SAM);
    await setClock(new Date(editionStart(edition + 3).getTime()).toISOString());
    await as(SAM, `select delete_room($1)`, [open.id]);
    expect(await admin(`select 1 from rooms where id = $1`, [open.id])).toHaveLength(0);
  });
});
