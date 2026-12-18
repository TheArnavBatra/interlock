import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

/**
 * Upgrading a database that already has games: run the migrations that were live
 * before this change (0001–0013), add a game in progress the old way, then run the
 * new ones and check the old game still works.
 */
const DIR = 'supabase/migrations';
const LIVE = '0013';
const TESS = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';
const NIA = '33333333-3333-4333-8333-333333333333';

async function as(db: PGlite, uid: string, sql: string, params: unknown[] = []) {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid]);
  await db.exec('set role authenticated');
  try { return (await db.query<Record<string, any>>(sql, params)).rows; } finally { await db.exec('reset role'); }
}

describe('upgrading from the live database', () => {
  it('keeps old two-player games, their codes, settings and pieces', async () => {
    const db = new PGlite();
    await db.exec(readFileSync('supabase/test/supabase-stub.sql', 'utf8'));
    const files = readdirSync(DIR).filter((f: string) => f.endsWith('.sql')).sort();
    for (const f of files.filter((f: string) => f.slice(0, 4) <= LIVE)) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
    await db.exec(`insert into auth.users values ('${TESS}', 'tess@x'), ('${SAM}', 'sam@x'), ('${NIA}', 'nia@x')`);

    const [old] = await as(db, TESS, `select * from create_room('lemon-grove', 3, 2, true, false, 'Tess')`);
    await as(db, SAM, `select join_room($1, 'Sam')`, [old.code]);
    await as(db, TESS, `select start_room($1)`, [old.id]);
    for (let i = 0; i < 6; i++) await as(db, TESS, `insert into pieces (room_id, idx, x, y, group_id, placed) values ($1, $2, 0.5, 0.9, $2, $3)`, [old.id, i, i < 2]);

    for (const f of files.filter((f: string) => f.slice(0, 4) > LIVE)) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));

    const [after] = await as(db, TESS, `select * from rooms where id = $1`, [old.id]);
    expect(after).toMatchObject({ code: old.code, puzzle_id: 'lemon-grove', cols: 3, rows: 2, rotation: true, edges_first: false, seed: old.seed, status: 'playing', capacity: 2 });
    expect((await as(db, SAM, `select count(*)::int as n from pieces where room_id = $1 and placed`, [old.id]))[0].n).toBe(2);
    expect((await as(db, SAM, `select * from join_room($1, 'Sam')`, [old.code]))[0].id).toBe(old.id);
    await expect(as(db, NIA, `select join_room($1, 'Nia')`, [old.code])).rejects.toThrow('room_full');
    expect((await as(db, TESS, `select capacity, partner_name, daily_edition from my_rooms() where room_id = $1`, [old.id]))[0])
      .toEqual({ capacity: 2, partner_name: 'Sam', daily_edition: null });
    // The old game still saves its settings and finishes as before (0015 guards rooms and replaced finish_room).
    await as(db, TESS, `update rooms set edges_first = true where id = $1`, [old.id]);
    await as(db, TESS, `update pieces set placed = true, placed_by = $2 where room_id = $1`, [old.id, SAM]);
    const [done] = await as(db, SAM, `select * from finish_room($1, 2)`, [old.id]);
    expect(done.status).toBe('finished');
    expect((await as(db, SAM, `select count(*)::int as n from daily_results`))[0].n).toBe(0);
  }, 60_000);
});
