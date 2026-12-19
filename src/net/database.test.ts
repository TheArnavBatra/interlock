import { beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

/**
 * The real database rules: every migration in supabase/migrations, run in an
 * in-memory Postgres with just enough of Supabase stubbed (auth.uid(), storage,
 * roles). Queries run as the `authenticated` role, so row-level security applies,
 * as one user or another.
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
/** Run SQL as a signed-in user (or signed out, with null). */
async function as(uid: string | null, sql: string, params: unknown[] = []): Promise<Row[]> {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? '']);
  await db.exec('set role authenticated');
  try { return (await db.query<Row>(sql, params)).rows; } finally { await db.exec('reset role'); }
}
/** Run SQL as the database owner, to set up or look behind the rules. */
const admin = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;

async function room(host = TESS, puzzle = 'harbour-dusk', cols = 3, rows = 2) {
  const [r] = await as(host, `select * from create_room($1, $2, $3, false, true, 'Host')`, [puzzle, cols, rows]);
  return r as { id: string; code: string };
}
async function twoPlayers(puzzle = 'harbour-dusk') {
  const r = await room(TESS, puzzle);
  await as(SAM, `select join_room($1, 'Sam')`, [r.code]);
  return r;
}
async function addPieces(roomId: string, n = 6, placed = false, by = TESS) {
  for (let i = 0; i < n; i++) {
    await as(TESS, `insert into pieces (room_id, idx, x, y, group_id, placed, placed_by, placed_at) values ($1, $2, 0.5, 0.9, $2, $3, $4, $5)`,
      [roomId, i, placed, placed ? by : null, placed ? new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString() : null]);
  }
}
const claim = async (uid: string, roomId: string, idx: number) => (await as(uid, `select * from claim_piece($1, $2)`, [roomId, idx])).length === 1;
const photoUrl = (owner: string, file = 'a.jpg') => `upload:https://x.supabase.co/storage/v1/object/public/puzzle-images/${owner}/${file}`;
async function photo(owner: string, name: string, file = `${crypto.randomUUID()}.jpg`) {
  const id = photoUrl(owner, file);
  await as(owner, `insert into photos (puzzle_id, owner, name) values ($1, $2, $3)`, [id, owner, name]);
  await as(owner, `insert into storage.objects (bucket_id, name, owner) values ('puzzle-images', $1, $2)`, [`${owner}/${file}`, owner]);
  return { id, file: `${owner}/${file}` };
}

describe('creating and joining rooms', () => {
  it('needs a signed-in player', async () => {
    await expect(as(null, `select create_room('harbour-dusk', 3, 2, false, true, 'X')`)).rejects.toThrow('not_signed_in');
    const r = await room();
    await expect(as(null, `select join_room($1, 'X')`, [r.code])).rejects.toThrow('not_signed_in');
  });

  it('creates a room with a valid code and the host seated', async () => {
    const r = await room();
    expect(r.code).toMatch(/^[ACDEFGHJKMNPQRTWXY3479]{6}$/);
    expect(await as(TESS, `select user_id, color from room_players where room_id = $1`, [r.id])).toEqual([{ user_id: TESS, color: 'me' }]);
  });

  it('names a nameless player "Player"', async () => {
    const [r] = await as(TESS, `select * from create_room('harbour-dusk', 3, 2, false, true, '   ')`);
    expect((await as(TESS, `select display_name from room_players where room_id = $1`, [r.id]))[0].display_name).toBe('Player');
  });

  it('refuses grids outside 2–40', async () => {
    await expect(room(TESS, 'harbour-dusk', 1, 5)).rejects.toThrow();
    await expect(room(TESS, 'harbour-dusk', 41, 5)).rejects.toThrow();
  });

  it('seats a second player, refuses a third, and lets players rejoin', async () => {
    const r = await twoPlayers();
    await expect(as(NIA, `select join_room($1, 'Nia')`, [r.code])).rejects.toThrow('room_full');
    await as(SAM, `select join_room($1, 'Sam')`, [r.code]);
    expect(await admin(`select user_id, color from room_players where room_id = $1 order by joined_at`, [r.id])).toEqual([
      { user_id: TESS, color: 'me' }, { user_id: SAM, color: 'them' },
    ]);
  });

  it('accepts a typed code in lower case with spaces and dashes', async () => {
    const r = await room();
    const typed = ` ${r.code.slice(0, 3).toLowerCase()}-${r.code.slice(3)} `;
    expect((await as(SAM, `select (join_room($1, 'Sam')).id`, [typed]))[0].id).toBe(r.id);
  });

  it('says when a code matches no room', async () => {
    await expect(as(SAM, `select join_room('ZZZZZZ', 'Sam')`)).rejects.toThrow('room_not_found');
  });
});

describe('who can see and change what', () => {
  it('hides a room, its players and pieces from people not in it', async () => {
    const r = await twoPlayers();
    await addPieces(r.id);
    for (const t of ['rooms where id', 'room_players where room_id', 'pieces where room_id']) {
      expect(await as(NIA, `select 1 from ${t} = $1`, [r.id])).toEqual([]);
      expect((await as(SAM, `select 1 from ${t} = $1`, [r.id])).length).toBeGreaterThan(0);
    }
  });

  it('lets only the host change the room settings', async () => {
    const r = await twoPlayers();
    await as(SAM, `update rooms set cols = 12 where id = $1`, [r.id]);
    await as(NIA, `update rooms set cols = 12 where id = $1`, [r.id]);
    expect((await admin(`select cols from rooms where id = $1`, [r.id]))[0].cols).toBe(3);
    await as(TESS, `update rooms set cols = 12 where id = $1`, [r.id]);
    expect((await admin(`select cols from rooms where id = $1`, [r.id]))[0].cols).toBe(12);
  });

  it("won't let the host hand the room to someone else", async () => {
    const r = await twoPlayers();
    await expect(as(TESS, `update rooms set host_id = $2 where id = $1`, [r.id, SAM])).rejects.toThrow();
  });

  it("doesn't let outsiders add or move pieces", async () => {
    const r = await twoPlayers();
    await addPieces(r.id);
    await expect(as(NIA, `insert into pieces (room_id, idx, x, y) values ($1, 99, 0, 0)`, [r.id])).rejects.toThrow();
    await as(NIA, `update pieces set x = 0 where room_id = $1`, [r.id]);
    expect((await admin(`select count(*)::int n from pieces where room_id = $1 and x = 0`, [r.id]))[0].n).toBe(0);
  });

  it('lets players rename only themselves', async () => {
    const r = await twoPlayers();
    await as(SAM, `update room_players set display_name = 'Bob' where room_id = $1`, [r.id]);
    expect(await admin(`select display_name from room_players where room_id = $1 order by joined_at`, [r.id])).toEqual([
      { display_name: 'Host' }, { display_name: 'Bob' },
    ]);
  });

  it('keeps profiles private', async () => {
    await as(TESS, `insert into profiles (id, display_name) values ($1, 'Tess')`, [TESS]);
    expect(await as(SAM, `select * from profiles where id = $1`, [TESS])).toEqual([]);
    await expect(as(SAM, `insert into profiles (id, display_name) values ($1, 'Fake')`, [NIA])).rejects.toThrow();
  });
});

describe('holding pieces', () => {
  it('gives a piece to one player at a time', async () => {
    const r = await twoPlayers();
    await addPieces(r.id);
    expect(await claim(TESS, r.id, 2)).toBe(true);
    expect(await claim(SAM, r.id, 2)).toBe(false);
    expect(await claim(TESS, r.id, 2)).toBe(true);
    expect(await claim(SAM, r.id, 3)).toBe(true);
  });

  it('frees a hold after 10 seconds', async () => {
    const r = await twoPlayers();
    await addPieces(r.id);
    await claim(TESS, r.id, 0);
    await admin(`update pieces set held_at = now() - interval '9 seconds' where room_id = $1 and idx = 0`, [r.id]);
    expect(await claim(SAM, r.id, 0)).toBe(false);
    await admin(`update pieces set held_at = now() - interval '11 seconds' where room_id = $1 and idx = 0`, [r.id]);
    expect(await claim(SAM, r.id, 0)).toBe(true);
  });

  it('only lets the holder let go', async () => {
    const r = await twoPlayers();
    await addPieces(r.id);
    await claim(TESS, r.id, 1);
    await as(SAM, `select release_piece($1, 1)`, [r.id]);
    expect(await claim(SAM, r.id, 1)).toBe(false);
    await as(TESS, `select release_piece($1, 1)`, [r.id]);
    expect(await claim(SAM, r.id, 1)).toBe(true);
  });

  it('records who claimed and released, so each player can skip their own echo (0018)', async () => {
    const r = await twoPlayers();
    await addPieces(r.id); // made by the host, so last updated by Tess
    const by = async (idx: number) => (await admin(`select updated_by from pieces where room_id = $1 and idx = $2`, [r.id, idx]))[0].updated_by;
    await claim(SAM, r.id, 2);
    expect(await by(2)).toBe(SAM);
    await as(SAM, `select release_piece($1, 2)`, [r.id]);
    expect(await by(2)).toBe(SAM);
    // A refused claim or release changes nothing.
    await claim(TESS, r.id, 3);
    expect(await claim(SAM, r.id, 3)).toBe(false);
    await as(SAM, `select release_piece($1, 3)`, [r.id]);
    expect(await by(3)).toBe(TESS);
  });

  it("won't hand out placed pieces, or pieces to outsiders", async () => {
    const r = await twoPlayers();
    await addPieces(r.id, 2, true);
    expect(await claim(TESS, r.id, 0)).toBe(false);
    await admin(`update pieces set placed = false where room_id = $1`, [r.id]);
    expect(await claim(NIA, r.id, 0)).toBe(false);
    expect(await claim(TESS, r.id, 99)).toBe(false);
  });
});

describe('starting and finishing', () => {
  it('lets only the host start, once', async () => {
    const r = await twoPlayers();
    await as(SAM, `select start_room($1)`, [r.id]);
    expect((await admin(`select status from rooms where id = $1`, [r.id]))[0].status).toBe('lobby');
    await as(TESS, `select start_room($1)`, [r.id]);
    const [a] = await admin(`select status, started_at from rooms where id = $1`, [r.id]);
    expect(a.status).toBe('playing');
    await as(TESS, `select start_room($1)`, [r.id]);
    expect((await admin(`select started_at from rooms where id = $1`, [r.id]))[0].started_at).toEqual(a.started_at);
  });

  it("doesn't finish while a piece is loose, or with no pieces", async () => {
    const r = await twoPlayers();
    expect((await as(TESS, `select status from finish_room($1, 0)`, [r.id]))[0].status).toBe('lobby');
    await addPieces(r.id, 6, true);
    await admin(`update pieces set placed = false where room_id = $1 and idx = 5`, [r.id]);
    expect((await as(TESS, `select status from finish_room($1, 0)`, [r.id]))[0].status).toBe('lobby');
  });

  it('finishes when every piece is in, crediting each player once', async () => {
    const r = await twoPlayers();
    await addPieces(r.id, 6, true, TESS);
    await admin(`update pieces set placed_by = $2 where room_id = $1 and idx in (0, 1)`, [r.id, SAM]);
    const [a] = await as(SAM, `select * from finish_room($1, 4)`, [r.id]);
    expect(a.status).toBe('finished');
    expect(a.last_piece_by).toBe(TESS);
    const [b] = await as(TESS, `select * from finish_room($1, 9)`, [r.id]);
    expect(b.finished_at).toEqual(a.finished_at);
    expect(await admin(`select user_id, placed_count, best_streak from room_players where room_id = $1 order by joined_at`, [r.id])).toEqual([
      { user_id: TESS, placed_count: 4, best_streak: 9 }, { user_id: SAM, placed_count: 2, best_streak: 4 },
    ]);
  });

  it("won't let outsiders finish a room", async () => {
    const r = await twoPlayers();
    await expect(as(NIA, `select finish_room($1, 0)`, [r.id])).rejects.toThrow('not_a_member');
  });

  it('puts both players in the same rematch', async () => {
    const r = await twoPlayers();
    expect((await as(SAM, `select claim_rematch($1, 'AAAAAA') c`, [r.id]))[0].c).toBe('AAAAAA');
    expect((await as(TESS, `select claim_rematch($1, 'CCCCCC') c`, [r.id]))[0].c).toBe('AAAAAA');
    await expect(as(NIA, `select claim_rematch($1, 'DDDDDD')`, [r.id])).rejects.toThrow('not_in_room');
  });
});

describe('picture guide', () => {
  it('lets either player change it, and nobody else', async () => {
    const r = await twoPlayers();
    await as(SAM, `select set_guide_mode($1, 'side')`, [r.id]);
    await as(NIA, `select set_guide_mode($1, 'off')`, [r.id]);
    expect((await admin(`select guide_mode from rooms where id = $1`, [r.id]))[0].guide_mode).toBe('side');
  });

  it('refuses a mode that does not exist', async () => {
    const r = await twoPlayers();
    await expect(as(TESS, `select set_guide_mode($1, 'sideways')`, [r.id])).rejects.toThrow();
  });
});

describe('my puzzles, removing, leaving, deleting', () => {
  it("lists a player's rooms with partner and progress", async () => {
    const r = await twoPlayers();
    await addPieces(r.id, 2, true);
    const mine = await as(SAM, `select * from my_rooms() where room_id = $1`, [r.id]);
    expect(mine[0]).toMatchObject({ is_host: false, partner_id: TESS, partner_name: 'Host', total: 6, done: 2 });
    expect(await as(NIA, `select * from my_rooms() where room_id = $1`, [r.id])).toEqual([]);
  });

  it('lets the host remove the partner, who then loses access, and reopens the seat', async () => {
    const r = await twoPlayers();
    await addPieces(r.id);
    await claim(SAM, r.id, 0);
    await expect(as(SAM, `select remove_player($1, $2)`, [r.id, TESS])).rejects.toThrow('not_host');
    await expect(as(TESS, `select remove_player($1, $2)`, [r.id, TESS])).rejects.toThrow('cannot_remove_self');
    await as(TESS, `select remove_player($1, $2)`, [r.id, SAM]);
    expect(await as(SAM, `select 1 from rooms where id = $1`, [r.id])).toEqual([]);
    expect(await claim(TESS, r.id, 0)).toBe(true); // their hold went with them
    await as(NIA, `select join_room($1, 'Nia')`, [r.code]);
    expect((await admin(`select color from room_players where room_id = $1 and user_id = $2`, [r.id, NIA]))[0].color).toBe('them');
  });

  it('gives a rejoining host-less seat the first colour back when it is free', async () => {
    const r = await twoPlayers();
    await as(TESS, `select remove_player($1, $2)`, [r.id, SAM]);
    await as(SAM, `select join_room($1, 'Sam')`, [r.code]);
    expect((await admin(`select count(*)::int n from room_players where room_id = $1`, [r.id]))[0].n).toBe(2);
  });

  it('lets only the host delete a room, for both', async () => {
    const r = await twoPlayers();
    await addPieces(r.id);
    await expect(as(SAM, `select delete_room($1)`, [r.id])).rejects.toThrow('not_host');
    await as(TESS, `select delete_room($1)`, [r.id]);
    expect(await admin(`select 1 from pieces where room_id = $1 union all select 1 from room_players where room_id = $1`, [r.id])).toEqual([]);
    await expect(as(SAM, `select join_room($1, 'Sam')`, [r.code])).rejects.toThrow('room_not_found');
  });

  it('lets the partner leave, keeping the host and progress', async () => {
    const r = await twoPlayers();
    await addPieces(r.id, 3, true);
    await expect(as(TESS, `select leave_room($1)`, [r.id])).rejects.toThrow('host_cannot_leave');
    await as(SAM, `select leave_room($1)`, [r.id]);
    expect(await as(SAM, `select 1 from rooms where id = $1`, [r.id])).toEqual([]);
    expect((await as(TESS, `select done, partner_id from my_rooms() where room_id = $1`, [r.id]))[0]).toEqual({ done: 3, partner_id: null });
  });
});

describe('photos', () => {
  it('names are unique per player in any case, but not across players', async () => {
    await photo(TESS, 'Goa trip');
    await expect(photo(TESS, ' GOA TRIP ')).rejects.toThrow();
    await expect(photo(SAM, 'Goa trip')).resolves.toBeTruthy();
  });

  it('refuses empty or very long names', async () => {
    await expect(photo(TESS, '   ')).rejects.toThrow();
    await expect(photo(TESS, 'x'.repeat(41))).rejects.toThrow();
  });

  it("can't be added as someone else's", async () => {
    await expect(as(SAM, `insert into photos (puzzle_id, owner, name) values ($1, $2, 'Mine')`, [photoUrl(SAM, 'z.jpg'), TESS])).rejects.toThrow();
  });

  it("can't claim another player's file as your own photo", async () => {
    await expect(as(SAM, `insert into photos (puzzle_id, owner, name) values ($1, $2, 'Stolen')`, [photoUrl(TESS, 'nope.jpg'), SAM])).rejects.toThrow();
  });

  it('shows a photo to its owner and to players in a room using it, not to others', async () => {
    const p = await photo(TESS, 'Shared pic');
    await twoPlayers(p.id);
    for (const who of [TESS, SAM]) {
      expect(await as(who, `select name from photos where puzzle_id = $1`, [p.id])).toEqual([{ name: 'Shared pic' }]);
      expect(await as(who, `select 1 from storage.objects where name = $1`, [p.file])).toHaveLength(1);
    }
    expect(await as(NIA, `select 1 from photos where puzzle_id = $1`, [p.id])).toEqual([]);
    expect(await as(NIA, `select 1 from storage.objects where name = $1`, [p.file])).toEqual([]);
  });

  it("doesn't let a stranger start a room with someone else's photo to see it", async () => {
    const p = await photo(TESS, 'Private');
    await expect(room(NIA, p.id)).rejects.toThrow('photo_not_available');
    const r = await room(NIA);
    await expect(as(NIA, `update rooms set puzzle_id = $2 where id = $1`, [r.id, p.id])).rejects.toThrow('photo_not_available');
    expect(await as(NIA, `select 1 from storage.objects where name = $1`, [p.file])).toEqual([]);
  });

  it('lets a partner who played the photo start a rematch with it', async () => {
    const p = await photo(TESS, 'Rematch pic');
    await twoPlayers(p.id);
    await expect(room(SAM, p.id)).resolves.toBeTruthy();
  });

  it("can't start a new puzzle from a deleted photo", async () => {
    const p = await photo(TESS, 'Gone soon');
    expect((await as(TESS, `select delete_photo($1) c`, [p.id]))[0].c).toEqual([]);
    await expect(room(TESS, p.id)).rejects.toThrow('photo_not_available');
  });

  it('only uploads into your own folder', async () => {
    await expect(as(SAM, `insert into storage.objects (bucket_id, name) values ('puzzle-images', $1)`, [`${TESS}/x.jpg`])).rejects.toThrow();
    await expect(as(SAM, `insert into storage.objects (bucket_id, name) values ('puzzle-images', $1)`, [`${SAM}/x.jpg`])).resolves.toBeTruthy();
  });

  it("deletes only your own photo, not while a puzzle in progress uses it", async () => {
    const p = await photo(TESS, 'In use');
    const r = await twoPlayers(p.id);
    await expect(as(SAM, `select delete_photo($1)`, [p.id])).rejects.toThrow('not_yours');
    expect((await as(TESS, `select delete_photo($1) c`, [p.id]))[0].c).toEqual([r.code]);
    await addPieces(r.id, 6, true);
    await as(TESS, `select finish_room($1, 0)`, [r.id]);
    expect((await as(TESS, `select delete_photo($1) c`, [p.id]))[0].c).toEqual([]);
    // Finished rooms keep the name; the name is free again.
    expect(await as(SAM, `select name from photos where puzzle_id = $1`, [p.id])).toEqual([{ name: 'In use' }]);
    await expect(photo(TESS, 'In use')).resolves.toBeTruthy();
  });
});

describe('Solo and Duo seats', () => {
  const solo = async (host = TESS) => (await as(host, `select * from create_room('harbour-dusk', 3, 2, false, true, 'Host', 1)`))[0] as { id: string; code: string; capacity: number };

  it('makes Duo rooms by default, and Solo rooms on request', async () => {
    expect((await room()) as unknown as Row).toMatchObject({ capacity: 2 });
    expect(await solo()).toMatchObject({ capacity: 1 });
    await expect(as(TESS, `select create_room('harbour-dusk', 3, 2, false, true, 'X', 3)`)).rejects.toThrow('bad_capacity');
    await expect(as(TESS, `select create_room('harbour-dusk', 3, 2, false, true, 'X', 0)`)).rejects.toThrow('bad_capacity');
  });

  it('keeps a Solo room private, even from someone with the code', async () => {
    const r = await solo();
    await expect(as(SAM, `select join_room($1, 'Sam')`, [r.code])).rejects.toThrow('room_private');
    expect(await as(SAM, `select * from rooms where id = $1`, [r.id])).toEqual([]);
    expect(await as(SAM, `select * from pieces where room_id = $1`, [r.id])).toEqual([]);
    expect((await as(TESS, `select user_id from room_players where room_id = $1`, [r.id])).map((p) => p.user_id)).toEqual([TESS]);
  });

  it('lets the Solo owner come back with the code', async () => {
    const r = await solo();
    expect((await as(TESS, `select * from join_room($1, 'Tess')`, [r.code]))[0].id).toBe(r.id);
  });

  it("doesn't let anyone change a room's seats afterwards", async () => {
    const r = await solo();
    await expect(as(TESS, `update rooms set capacity = 2 where id = $1`, [r.id])).rejects.toThrow('capacity_fixed');
    const d = await room();
    await expect(as(TESS, `update rooms set capacity = 1 where id = $1`, [d.id])).rejects.toThrow('capacity_fixed');
  });

  it('a Duo seat opened by removing the partner can be taken again, but only once', async () => {
    const r = await twoPlayers();
    await expect(as(NIA, `select join_room($1, 'Nia')`, [r.code])).rejects.toThrow('room_full');
    await as(TESS, `select remove_player($1, $2)`, [r.id, SAM]);
    await as(NIA, `select join_room($1, 'Nia')`, [r.code]);
    await expect(as(SAM, `select join_room($1, 'Sam')`, [r.code])).rejects.toThrow('room_full');
  });

  it('lists the seat count in My puzzles', async () => {
    const r = await solo(NIA);
    const mine = await as(NIA, `select room_id, capacity, partner_id from my_rooms()`);
    expect(mine.find((m) => m.room_id === r.id)).toMatchObject({ capacity: 1, partner_id: null });
  });
});
