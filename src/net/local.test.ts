// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { localBackend as b } from './local';
import type { PieceRecord } from '../engine/store';
import type { RoomEvent, RoomHandlers, RoomInfo } from './types';

/**
 * Two players on one local backend. Each tab is a player, picked by the id in
 * sessionStorage, so `as('tess', …)` acts as Tess.
 */
const TESS = 'tess-id', SAM = 'sam-id', NIA = 'nia-id';
const as = <T,>(who: string, fn: () => Promise<T>) => { sessionStorage.setItem('interlock:local:uid', who); return fn(); };

const opts = { puzzleId: 'harbour-dusk', cols: 3, rows: 2, rotation: false, edgesFirst: true, capacity: 2 as const };
const pieces = (n = 6, placed = false, by: string | null = null): PieceRecord[] =>
  Array.from({ length: n }, (_, idx) => ({ idx, x: 0.1, y: 0.9, rot: 0, group: idx, placed, placedBy: placed ? by : null, placedAt: placed ? 1000 + idx : null }));

async function twoPlayerRoom(start = true) {
  const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
  await as(SAM, () => b.joinRoom(room.code, 'Sam'));
  if (start) await as(TESS, () => b.startRoom(room, pieces()));
  return room;
}

const blob = () => new Blob([new Uint8Array([255, 216, 255, 224])], { type: 'image/jpeg' });
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.useRealTimers(); });

describe('rooms', () => {
  it('creates a room in the lobby with the host as the first player', async () => {
    const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
    expect(room).toMatchObject({ status: 'lobby', hostId: TESS, count: 6, guide: 'board', rematchCode: null, startedAt: null });
    expect(room.code).toMatch(/^[A-Z0-9]{6}$/);
    expect(await b.players(room.id)).toEqual([{ userId: TESS, name: 'Tess', color: 'me', placedCount: 0, bestStreak: 0 }]);
  });

  it('gives every room its own code and seed', async () => {
    const rooms = await Promise.all(Array.from({ length: 20 }, () => as(TESS, () => b.createRoom(opts, 'Tess'))));
    expect(new Set(rooms.map((r) => r.code)).size).toBe(20);
    expect(new Set(rooms.map((r) => r.seed)).size).toBeGreaterThan(15);
  });

  it('lets a second player join as the other colour', async () => {
    const room = await twoPlayerRoom(false);
    const ps = await b.players(room.id);
    expect(ps.map((p) => [p.userId, p.color])).toEqual([[TESS, 'me'], [SAM, 'them']]);
  });

  it('accepts a code typed in lower case or with spaces and dashes', async () => {
    const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
    const typed = ` ${room.code.slice(0, 3).toLowerCase()}-${room.code.slice(3)} `;
    await expect(as(SAM, () => b.joinRoom(typed, 'Sam'))).resolves.toMatchObject({ id: room.id });
  });

  it('lets a player rejoin their own room without taking a second seat', async () => {
    const room = await twoPlayerRoom(false);
    await as(SAM, () => b.joinRoom(room.code, 'Sam'));
    await as(TESS, () => b.joinRoom(room.code, 'Tess'));
    expect(await b.players(room.id)).toHaveLength(2);
  });

  it('turns away a third player', async () => {
    const room = await twoPlayerRoom(false);
    await expect(as(NIA, () => b.joinRoom(room.code, 'Nia'))).rejects.toThrow('room_full');
  });

  it("says when a room doesn't exist", async () => {
    await expect(as(SAM, () => b.joinRoom('ZZZZZZ', 'Sam'))).rejects.toThrow('room_not_found');
    await expect(as(SAM, () => b.joinRoom('', 'Sam'))).rejects.toThrow('room_not_found');
  });

  it('lets only the host change the puzzle and recounts the pieces', async () => {
    const room = await twoPlayerRoom(false);
    await as(SAM, () => b.updateRoom(room, { cols: 12, rows: 10 }));
    expect((await as(TESS, () => b.joinRoom(room.code, 'Tess'))).count).toBe(6);
    await as(TESS, () => b.updateRoom(room, { cols: 12, rows: 10, puzzleId: 'night-garden', rotation: true }));
    expect(await as(TESS, () => b.joinRoom(room.code, 'Tess'))).toMatchObject({ count: 120, puzzleId: 'night-garden', rotation: true });
  });

  it('lets either player move the picture guide', async () => {
    const room = await twoPlayerRoom(false);
    await as(SAM, () => b.setGuide(room, 'side'));
    expect((await as(TESS, () => b.joinRoom(room.code, 'Tess'))).guide).toBe('side');
    await as(TESS, () => b.setGuide(room, 'off'));
    expect((await as(SAM, () => b.joinRoom(room.code, 'Sam'))).guide).toBe('off');
  });

  it('starts once: a second start keeps the pieces and the start time', async () => {
    const room = await twoPlayerRoom();
    const first = await as(TESS, () => b.joinRoom(room.code, 'Tess'));
    expect(first.status).toBe('playing');
    expect(first.startedAt).not.toBeNull();
    await as(TESS, () => b.startRoom(room, pieces(6, true, TESS)));
    expect((await b.loadPieces(room.id)).every((p) => !p.placed)).toBe(true);
    expect((await as(TESS, () => b.joinRoom(room.code, 'Tess'))).startedAt).toBe(first.startedAt);
  });

  it('renames a player in their rooms', async () => {
    const room = await twoPlayerRoom(false);
    await as(SAM, () => b.rename(room.id, 'Samuel'));
    expect((await b.players(room.id))[1].name).toBe('Samuel');
  });

  it("doesn't fail on a room that's gone", async () => {
    const ghost = { id: 'nope', code: 'ZZZZZZ' } as RoomInfo;
    await expect(b.updateRoom(ghost, { cols: 2 })).resolves.toBeUndefined();
    await expect(b.setGuide(ghost, 'off')).resolves.toBeUndefined();
    await expect(b.startRoom(ghost, [])).resolves.toBeUndefined();
    await expect(b.rename('nope', 'X')).resolves.toBeUndefined();
    expect(await b.players('nope')).toEqual([]);
    expect(await b.loadPieces('nope')).toEqual([]);
  });

  it('survives damaged saved data', async () => {
    localStorage.setItem('interlock:local:rooms', '{not json');
    localStorage.setItem('interlock:local:mine', 'null');
    expect(await as(TESS, () => b.myRooms())).toEqual([]);
    expect(await as(TESS, () => b.recentRoom())).toBeNull();
    await expect(as(TESS, () => b.createRoom(opts, 'Tess'))).resolves.toBeTruthy();
  });
});

describe('pieces', () => {
  it('saves only the pieces that changed', async () => {
    const room = await twoPlayerRoom();
    await as(SAM, () => b.savePieces(room.id, [{ ...pieces()[2], x: 0.5, placed: true, placedBy: SAM }]));
    const saved = await b.loadPieces(room.id);
    expect(saved).toHaveLength(6);
    expect(saved[2]).toMatchObject({ x: 0.5, placed: true, placedBy: SAM });
    expect(saved[3].x).toBe(0.1);
  });

  it("refuses a piece the partner is holding, and gives it back after they let go", async () => {
    const room = await twoPlayerRoom();
    expect(await as(TESS, () => b.claim(room.id, 4))).toBe(true);
    expect(await as(SAM, () => b.claim(room.id, 4))).toBe(false);
    expect(await as(TESS, () => b.claim(room.id, 4))).toBe(true); // her own again
    await as(SAM, () => b.release(room.id, 4)); // not his to let go
    expect(await as(SAM, () => b.claim(room.id, 4))).toBe(false);
    await as(TESS, () => b.release(room.id, 4));
    expect(await as(SAM, () => b.claim(room.id, 4))).toBe(true);
  });

  it('frees a hold after 10 seconds of silence', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const room = await twoPlayerRoom();
    await as(TESS, () => b.claim(room.id, 1));
    vi.advanceTimersByTime(9_000);
    expect(await as(SAM, () => b.claim(room.id, 1))).toBe(false);
    vi.advanceTimersByTime(2_000);
    expect(await as(SAM, () => b.claim(room.id, 1))).toBe(true);
  });

  it('holds pieces one by one', async () => {
    const room = await twoPlayerRoom();
    await as(TESS, () => b.claim(room.id, 1));
    expect(await as(SAM, () => b.claim(room.id, 2))).toBe(true);
  });
});

describe('finishing', () => {
  it("doesn't finish while a piece is still loose", async () => {
    const room = await twoPlayerRoom();
    await as(TESS, () => b.savePieces(room.id, pieces(5, true, TESS)));
    expect((await as(TESS, () => b.finish(room.id, 3))).status).toBe('playing');
  });

  it("doesn't finish a room with no pieces", async () => {
    const room = await twoPlayerRoom(false);
    expect((await as(TESS, () => b.finish(room.id, 0))).status).toBe('lobby');
  });

  it('finishes once every piece is placed, crediting each player', async () => {
    const room = await twoPlayerRoom();
    const all = pieces(6, true, TESS).map((p, i) => (i % 3 === 0 ? { ...p, placedBy: SAM } : p));
    await as(TESS, () => b.savePieces(room.id, all));
    const done = await as(SAM, () => b.finish(room.id, 4));
    expect(done.status).toBe('finished');
    expect(done.finishedAt).not.toBeNull();
    expect(done.lastPieceBy).toBe(TESS); // piece 5 went in last
    const ps = await b.players(room.id);
    expect(ps.find((p) => p.userId === TESS)?.placedCount).toBe(4);
    expect(ps.find((p) => p.userId === SAM)).toMatchObject({ placedCount: 2, bestStreak: 4 });
  });

  it('keeps the first finish time and the best streak when both finish', async () => {
    const room = await twoPlayerRoom();
    await as(TESS, () => b.savePieces(room.id, pieces(6, true, TESS)));
    const a = await as(TESS, () => b.finish(room.id, 5));
    await tick(5);
    const c = await as(SAM, () => b.finish(room.id, 2));
    await as(TESS, () => b.finish(room.id, 1));
    expect(c.finishedAt).toBe(a.finishedAt);
    expect((await b.players(room.id)).find((p) => p.userId === TESS)?.bestStreak).toBe(5);
  });

  it('rejects finishing a room that is gone', async () => {
    await expect(as(TESS, () => b.finish('nope', 0))).rejects.toThrow();
  });

  it('puts both players in the same rematch, whoever asks first', async () => {
    const room = await twoPlayerRoom();
    const [x, y] = await Promise.all([as(TESS, () => b.claimRematch(room.id, 'AAAAAA')), as(SAM, () => b.claimRematch(room.id, 'CCCCCC'))]);
    expect(x).toBe('AAAAAA');
    expect(y).toBe('AAAAAA');
    await expect(b.claimRematch('nope', 'DDDDDD')).rejects.toThrow('room_not_found');
  });
});

describe('my puzzles', () => {
  it('lists my rooms with progress, partner and role, newest first', async () => {
    const r1 = await twoPlayerRoom();
    const r2 = await as(TESS, () => b.createRoom({ ...opts, puzzleId: 'night-garden' }, 'Tess'));
    await as(TESS, () => b.savePieces(r1.id, [{ ...pieces()[0], placed: true, placedBy: TESS, placedAt: Date.now() }]));
    const mine = await as(TESS, () => b.myRooms());
    expect(mine.map((r) => r.code)).toEqual([r2.code, r1.code]);
    expect(mine[1]).toMatchObject({ isHost: true, partnerId: SAM, partnerName: 'Sam', done: 1, total: 6, status: 'playing' });
    expect(mine[0]).toMatchObject({ partnerId: null, partnerName: null, status: 'lobby' });
    const sams = await as(SAM, () => b.myRooms());
    expect(sams.map((r) => r.code)).toEqual([r1.code]);
    expect(sams[0]).toMatchObject({ isHost: false, partnerName: 'Tess' });
  });

  it('continues the latest unfinished room, skipping finished ones', async () => {
    const r1 = await twoPlayerRoom();
    const r2 = await twoPlayerRoom();
    await as(TESS, () => b.savePieces(r2.id, pieces(6, true, TESS)));
    await as(TESS, () => b.finish(r2.id, 0));
    expect(await as(TESS, () => b.recentRoom())).toMatchObject({ code: r1.code, partnerName: 'Sam', total: 6, done: 0 });
  });

  it('has nothing to continue for a new player', async () => {
    expect(await as(NIA, () => b.recentRoom())).toBeNull();
    expect(await as(NIA, () => b.myRooms())).toEqual([]);
  });
});

describe('removing, leaving and deleting', () => {
  it('lets the host remove the partner, which takes the room off their list', async () => {
    const room = await twoPlayerRoom();
    await as(SAM, () => b.claim(room.id, 3));
    await as(TESS, () => b.removePlayer(room.id, SAM));
    expect((await b.players(room.id)).map((p) => p.userId)).toEqual([TESS]);
    expect(await as(SAM, () => b.myRooms())).toEqual([]);
    // Their hold goes with them.
    expect(await as(TESS, () => b.claim(room.id, 3))).toBe(true);
  });

  it('opens the seat again, to anyone, the removed player too', async () => {
    const room = await twoPlayerRoom();
    await as(TESS, () => b.removePlayer(room.id, SAM));
    await expect(as(SAM, () => b.joinRoom(room.code, 'Sam'))).resolves.toBeTruthy();
    await as(TESS, () => b.removePlayer(room.id, SAM));
    await expect(as(NIA, () => b.joinRoom(room.code, 'Nia'))).resolves.toBeTruthy();
  });

  it("doesn't let the partner remove anyone", async () => {
    const room = await twoPlayerRoom();
    await expect(as(SAM, () => b.removePlayer(room.id, TESS))).rejects.toThrow('not_host');
    expect(await b.players(room.id)).toHaveLength(2);
  });

  it('lets the host delete the room for both', async () => {
    const room = await twoPlayerRoom();
    await expect(as(SAM, () => b.deleteRoom(room.id))).rejects.toThrow('not_host');
    await as(TESS, () => b.deleteRoom(room.id));
    expect(await b.loadPieces(room.id)).toEqual([]);
    expect(await as(SAM, () => b.myRooms())).toEqual([]);
    expect(await as(TESS, () => b.myRooms())).toEqual([]);
    await expect(as(SAM, () => b.joinRoom(room.code, 'Sam'))).rejects.toThrow('room_not_found');
  });

  it('lets the partner leave while the host keeps the room and progress', async () => {
    const room = await twoPlayerRoom();
    await as(TESS, () => b.savePieces(room.id, pieces(2, true, TESS)));
    await expect(as(TESS, () => b.leaveRoom(room.id))).rejects.toThrow('host_cannot_leave');
    await as(SAM, () => b.leaveRoom(room.id));
    expect(await as(SAM, () => b.myRooms())).toEqual([]);
    expect((await as(TESS, () => b.myRooms()))[0]).toMatchObject({ partnerId: null, done: 2 });
  });
});

describe('photos', () => {
  it('saves a named photo and lists it for its owner only', async () => {
    const id = await as(TESS, () => b.uploadPhoto(blob(), '  Beach day '));
    expect(id).toMatch(/^upload:local:/);
    expect(await as(TESS, () => b.myPhotos())).toEqual([{ puzzleId: id, name: 'Beach day', source: 'upload' }]);
    expect(await as(SAM, () => b.myPhotos())).toEqual([]);
    expect(await b.photoNames([id, 'harbour-dusk'])).toEqual({ [id]: 'Beach day' });
  });

  it('refuses a name you already used, in any case, but not one another player used', async () => {
    await as(TESS, () => b.uploadPhoto(blob(), 'Beach day'));
    await expect(as(TESS, () => b.uploadPhoto(blob(), ' BEACH DAY'))).rejects.toThrow('name_taken');
    await expect(as(SAM, () => b.uploadPhoto(blob(), 'Beach day'))).resolves.toBeTruthy();
  });

  it("won't delete a photo a puzzle in progress uses, and says which", async () => {
    const id = await as(TESS, () => b.uploadPhoto(blob(), 'Beach day'));
    const room = await as(TESS, () => b.createRoom({ ...opts, puzzleId: id }, 'Tess'));
    expect(await as(TESS, () => b.deletePhoto(id))).toEqual([room.code]);
    expect(await as(TESS, () => b.myPhotos())).toHaveLength(1);
  });

  it('deletes it once those puzzles are finished, keeping the name for them', async () => {
    const id = await as(TESS, () => b.uploadPhoto(blob(), 'Beach day'));
    const room = await as(TESS, () => b.createRoom({ ...opts, puzzleId: id }, 'Tess'));
    await as(TESS, () => b.startRoom(room, pieces(6, true, TESS)));
    await as(TESS, () => b.finish(room.id, 0));
    expect(await as(TESS, () => b.deletePhoto(id))).toEqual([]);
    expect(await as(TESS, () => b.myPhotos())).toEqual([]);
    expect(localStorage.getItem(`interlock:local:upload:${id.slice('upload:local:'.length)}`)).toBeNull();
    expect(await b.photoNames([id])).toEqual({ [id]: 'Beach day' });
    // The name is free to use again.
    await expect(as(TESS, () => b.uploadPhoto(blob(), 'Beach day'))).resolves.toBeTruthy();
  });

  it("won't delete someone else's photo", async () => {
    const id = await as(TESS, () => b.uploadPhoto(blob(), 'Beach day'));
    await expect(as(SAM, () => b.deletePhoto(id))).rejects.toThrow('not_yours');
    await expect(as(SAM, () => b.deletePhoto('upload:local:nope'))).rejects.toThrow('not_yours');
  });

  it('says when a photo is too big for this browser', async () => {
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('QuotaExceededError'); });
    await expect(as(TESS, () => b.uploadPhoto(blob(), 'Huge'))).rejects.toThrow('too_big');
    setItem.mockRestore();
    expect(await as(TESS, () => b.myPhotos())).toEqual([]);
  });
});

describe('live connection', () => {
  function listen(): RoomHandlers & { events: [RoomEvent, string][]; pieces: PieceRecord[][]; presence: string[][]; rooms: RoomInfo[]; players: number[] } {
    const h = {
      events: [] as [RoomEvent, string][], pieces: [] as PieceRecord[][], presence: [] as string[][], rooms: [] as RoomInfo[], players: [] as number[],
      onEvent: (ev: RoomEvent, from: string) => { h.events.push([ev, from]); },
      onPieces: (r: PieceRecord[]) => { h.pieces.push(r); },
      onPresence: (l: { userId: string }[]) => { h.presence.push(l.map((p) => p.userId)); },
      onRoom: (r: RoomInfo) => { h.rooms.push(r); },
      onPlayers: (p: unknown[]) => { h.players.push(p.length); },
    };
    return h;
  }

  it('sends events to the partner and not back to the sender', async () => {
    const room = await twoPlayerRoom();
    const ht = listen(), hs = listen();
    const ct = b.connect(room, { userId: TESS, name: 'Tess' }, ht);
    const cs = b.connect(room, { userId: SAM, name: 'Sam' }, hs);
    ct.send({ type: 'ping', x: 0.5, y: 0.5 });
    cs.send({ type: 'react', kind: 'heart', x: 0.1, y: 0.2 });
    await tick();
    expect(hs.events).toEqual([[{ type: 'ping', x: 0.5, y: 0.5 }, TESS]]);
    expect(ht.events).toEqual([[{ type: 'react', kind: 'heart', x: 0.1, y: 0.2 }, SAM]]);
    ct.close(); cs.close();
  });

  it('shows who is here, and when they leave', async () => {
    const room = await twoPlayerRoom();
    const ht = listen(), hs = listen();
    const ct = b.connect(room, { userId: TESS, name: 'Tess' }, ht);
    const cs = b.connect(room, { userId: SAM, name: 'Sam' }, hs);
    await tick();
    expect(ht.presence.at(-1)?.sort()).toEqual([SAM, TESS].sort());
    cs.close();
    await tick();
    expect(ht.presence.at(-1)).toEqual([TESS]);
    ct.close();
  });

  it("passes saved pieces, room changes and player changes to the partner's screen", async () => {
    const room = await twoPlayerRoom(false);
    const ht = listen(), hs = listen();
    const ct = b.connect(room, { userId: TESS, name: 'Tess' }, ht);
    const cs = b.connect(room, { userId: SAM, name: 'Sam' }, hs);
    await as(TESS, () => b.updateRoom(room, { cols: 4 }));
    await as(SAM, () => b.setGuide(room, 'side'));
    await as(TESS, () => b.startRoom(room, pieces(8)));
    await as(TESS, () => b.savePieces(room.id, [pieces()[1]]));
    await as(SAM, () => b.rename(room.id, 'Samuel'));
    await tick();
    expect(hs.rooms.map((r) => [r.cols, r.guide, r.status])).toEqual([[4, 'board', 'lobby'], [4, 'side', 'lobby'], [4, 'side', 'playing']]);
    expect(hs.pieces).toHaveLength(1);
    expect(ht.pieces).toHaveLength(0); // not echoed back to Tess
    expect(ht.players).toEqual([2]);
    ct.close(); cs.close();
  });

  it('reaches a player on another screen with notify (remove from My puzzles)', async () => {
    const room = await twoPlayerRoom();
    const hs = listen();
    const cs = b.connect(room, { userId: SAM, name: 'Sam' }, hs);
    await as(TESS, () => b.notify(room.id, { type: 'kick', userId: SAM, by: 'Tess', title: 'Harbour at dusk' }));
    await tick();
    expect(hs.events[0]).toEqual([{ type: 'kick', userId: SAM, by: 'Tess', title: 'Harbour at dusk' }, TESS]);
    cs.close();
  });

  it('drops a partner who goes silent (closed laptop) after a few seconds', async () => {
    const room = await twoPlayerRoom();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const ht = listen();
    const ct = b.connect(room, { userId: TESS, name: 'Tess' }, ht);
    // Sam says hello once, then his tab freezes: no beats, no goodbye.
    const sam = new BroadcastChannel(`interlock:${room.id}`);
    sam.postMessage({ kind: 'presence', p: { userId: SAM, name: 'Sam', ready: true } });
    sam.close();
    await tick();
    expect(ht.presence.at(-1)).toContain(SAM);
    vi.advanceTimersByTime(4_000);
    expect(ht.presence.at(-1)).toContain(SAM);
    vi.advanceTimersByTime(3_000);
    expect(ht.presence.at(-1)).toEqual([TESS]);
    ct.close();
  });

  it('marks a player not ready (on another screen) and back', async () => {
    const room = await twoPlayerRoom();
    const seen: boolean[] = [];
    const ct = b.connect(room, { userId: TESS, name: 'Tess' }, { ...listen(), onPresence: (l) => { const s = l.find((p) => p.userId === SAM); if (s) seen.push(s.ready); } });
    const cs = b.connect(room, { userId: SAM, name: 'Sam' }, listen());
    await tick();
    cs.setReady(false);
    await tick();
    cs.setReady(true);
    await tick();
    expect(seen.slice(-2)).toEqual([false, true]);
    ct.close(); cs.close();
  });
});

describe('Solo and Duo seats', () => {
  const solo = { ...opts, capacity: 1 as const };

  it('makes Solo rooms private: nobody else can join, even with the code', async () => {
    const room = await as(TESS, () => b.createRoom(solo, 'Tess'));
    expect(room.capacity).toBe(1);
    await expect(as(SAM, () => b.joinRoom(room.code, 'Sam'))).rejects.toThrow('room_private');
    expect((await b.players(room.id)).map((p) => p.userId)).toEqual([TESS]);
  });

  it('lets the Solo owner come back, and lists it as Solo', async () => {
    const room = await as(TESS, () => b.createRoom(solo, 'Tess'));
    expect((await as(TESS, () => b.joinRoom(room.code, 'Tess'))).id).toBe(room.id);
    const mine = await as(TESS, () => b.myRooms());
    expect(mine.find((m) => m.roomId === room.id)).toMatchObject({ capacity: 1, partnerName: null });
  });

  it('treats rooms saved before Solo existed as Duo', async () => {
    const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
    const all = JSON.parse(localStorage.getItem('interlock:local:rooms')!);
    delete all[room.id].capacity;
    localStorage.setItem('interlock:local:rooms', JSON.stringify(all));
    const back = await as(SAM, () => b.joinRoom(room.code, 'Sam'));
    expect(back.capacity).toBe(2);
    await expect(as(NIA, () => b.joinRoom(room.code, 'Nia'))).rejects.toThrow('room_full');
  });
});

describe('the Daily (local mode mirrors migration 0015)', () => {
  const at = (iso: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)); };
  const placedBy = (who: (string | null)[]): PieceRecord[] =>
    who.map((by, idx) => ({ idx, x: 0.5, y: 0.5, rot: 0, group: idx, placed: by != null, placedBy: by, placedAt: by ? 1000 + idx : null }));
  const all = (who: string, n = 24) => Array<string | null>(n).fill(who);
  const solve = async (who: string, room: RoomInfo, by: (string | null)[], hints = 0) => {
    await as(who, () => b.startRoom(room, placedBy(by)));
    return as(who, () => b.finish(room.id, 0, hints));
  };

  it("starts today's fixed room, and resumes it on a second start", async () => {
    at('2027-01-10T08:00:00Z');
    const { edition } = await b.dailyToday();
    const room = await as(TESS, () => b.startDaily(false, 'Tess'));
    expect(room).toMatchObject({ puzzleId: `daily:${edition}`, cols: 6, rows: 4, rotation: false, capacity: 1, dailyEdition: edition, guide: 'off' });
    expect((await as(TESS, () => b.startDaily(true, 'Tess'))).id).toBe(room.id);
    expect((await as(SAM, () => b.startDaily(false, 'Sam'))).seed).toBe(room.seed);
    await expect(as(SAM, () => b.joinRoom(room.code, 'Sam'))).rejects.toThrow('room_private');
  });

  it('locks an unfinished Daily when its day ends (as 0020): no start, moves or claims', async () => {
    at('2027-01-20T23:00:00Z');
    const room = await as(TESS, () => b.startDaily(false, 'Tess'));
    await as(TESS, () => b.startRoom(room, placedBy(Array(24).fill(null))));
    await as(TESS, () => b.savePieces(room.id, placedBy([TESS])));
    const lobby = await as(SAM, () => b.startDaily(true, 'Sam'));
    at('2027-01-21T00:00:01Z');
    await expect(as(TESS, () => b.savePieces(room.id, placedBy([TESS, TESS])))).rejects.toThrow('daily_over');
    await expect(as(TESS, () => b.claim(room.id, 3))).rejects.toThrow('daily_over');
    await expect(as(SAM, () => b.startRoom(lobby, placedBy(Array(24).fill(null))))).rejects.toThrow('daily_over');
  });

  it('credits a solo finish once, keeping the hint count', async () => {
    at('2027-01-11T08:00:00Z');
    const room = await as(TESS, () => b.startDaily(false, 'Tess'));
    await solve(TESS, room, all(TESS), 3);
    await as(TESS, () => b.finish(room.id, 0, 0));
    expect(await as(TESS, () => b.myDaily())).toMatchObject([{ edition: room.dailyEdition, mode: 'solo', placed: 24, hints: 3, roomId: room.id }]);
  });

  it('credits both players together, and a helper only once', async () => {
    at('2027-01-12T08:00:00Z');
    const own = await as(SAM, () => b.startDaily(false, 'Sam'));
    await solve(SAM, own, all(SAM));
    const room = await as(TESS, () => b.startDaily(true, 'Tess'));
    await as(SAM, () => b.joinRoom(room.code, 'Sam'));
    await solve(TESS, room, [...all(TESS, 5), ...all(SAM, 19)]);
    expect(await as(TESS, () => b.myDaily())).toMatchObject([{ mode: 'together', placed: 5 }]);
    expect(await as(SAM, () => b.myDaily())).toMatchObject([{ roomId: own.id, mode: 'solo', placed: 24 }]);
  });

  it('counts a finish after midnight as practice', async () => {
    at('2027-01-13T23:59:00Z');
    const room = await as(TESS, () => b.startDaily(false, 'Tess'));
    await as(TESS, () => b.startRoom(room, placedBy(all(TESS))));
    at('2027-01-14T00:00:01Z');
    expect((await as(TESS, () => b.finish(room.id, 0))).status).toBe('finished');
    expect(await as(TESS, () => b.myDaily())).toEqual([]);
  });

  it("doesn't credit an unfinished Daily or a regular game", async () => {
    at('2027-01-15T08:00:00Z');
    const { edition } = await b.dailyToday();
    const room = await as(TESS, () => b.startDaily(false, 'Tess'));
    await solve(TESS, room, [...all(TESS, 23), null]);
    const practice = await as(TESS, () => b.createRoom({ ...opts, puzzleId: `daily:${edition - 1}`, cols: 6, rows: 4 }, 'Tess'));
    await solve(TESS, practice, all(TESS));
    expect(await as(TESS, () => b.myDaily())).toEqual([]);
  });

  it("refuses a Daily picture before its day, and changes to a Daily room's picture", async () => {
    at('2027-01-16T08:00:00Z');
    const { edition } = await b.dailyToday();
    await expect(as(TESS, () => b.createRoom({ ...opts, puzzleId: `daily:${edition + 1}` }, 'Tess'))).rejects.toThrow('daily_not_out');
    const room = await as(TESS, () => b.startDaily(true, 'Tess'));
    await expect(as(TESS, () => b.updateRoom(room, { puzzleId: 'harbour-dusk' }))).rejects.toThrow('daily_fixed');
    await expect(as(TESS, () => b.updateRoom(room, { cols: 8 }))).rejects.toThrow('daily_fixed');
    await as(TESS, () => b.updateRoom(room, { cols: 6, rows: 4, rotation: false, edgesFirst: true })); // the Lobby's Start
  });

  it('keeps results when the room is deleted, and starts a new room after', async () => {
    at('2027-01-17T08:00:00Z');
    const room = await as(TESS, () => b.startDaily(false, 'Tess'));
    await solve(TESS, room, all(TESS));
    await as(TESS, () => b.deleteRoom(room.id));
    expect(await as(TESS, () => b.myDaily())).toMatchObject([{ roomId: null, placed: 24 }]);
    expect((await as(TESS, () => b.startDaily(false, 'Tess'))).id).not.toBe(room.id);
  });

  it('lists Daily rooms with their edition', async () => {
    at('2027-01-18T08:00:00Z');
    const room = await as(NIA, () => b.startDaily(false, 'Nia'));
    expect((await as(NIA, () => b.myRooms()))[0]).toMatchObject({ roomId: room.id, dailyEdition: room.dailyEdition, total: 24 });
  });
});
