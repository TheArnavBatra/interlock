import type { PieceRecord } from '../engine/store';
import { generateCode, normalizeCode } from '../lib/code';
import { LOCAL_UPLOAD } from '../engine/art';
import type { Backend, Capacity, DailyResult, MyRoom, PlayerRow, Presence, RecentRoom, RoomChannel, RoomEvent, RoomInfo } from './types';
import { DAILY_GRID, dailyId, dailyRoomSeed, editionAt, editionEnd, editionOfId } from '../lib/daily';
import { localImagine } from './local-imagine';

/**
 * Local mode: no server. Rooms and pieces live in localStorage, and tabs of this
 * browser talk over BroadcastChannel. Each tab is its own player.
 */

type StoredRoom = RoomInfo & { players: PlayerRow[] };
type Msg =
  | { kind: 'event'; from: string; ev: RoomEvent }
  | { kind: 'presence'; p: Presence; leaving?: boolean }
  | { kind: 'hello' }
  | { kind: 'pieces'; from: string; records: PieceRecord[] }
  | { kind: 'room'; room: RoomInfo }
  | { kind: 'players'; players: PlayerRow[] };

const ROOMS = 'interlock:local:rooms';
const MINE = 'interlock:local:mine';
const PHOTOS = 'interlock:local:photos';
/** Daily results and each player's Daily room per edition (mirrors daily_results and daily_attempts). */
const DAILY = 'interlock:local:daily';
const ATTEMPTS = 'interlock:local:daily-attempts';
/** Stored Daily pictures, for tests: in real use they come from the server. */
export const DAILY_ART = 'interlock:local:daily-art';
type StoredResult = DailyResult & { userId: string };
type StoredPhoto = { puzzleId: string; owner: string; name: string; at: number; deleted?: boolean; source?: 'upload' | 'imagined' };
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const piecesKey = (id: string) => `interlock:local:pieces:${id}`;
const heldKey = (id: string) => `interlock:local:held:${id}`;
const channelName = (id: string) => `interlock:${id}`;

const read = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; }
};
const write = (key: string, v: unknown) => localStorage.setItem(key, JSON.stringify(v));

/** Rooms saved before Solo existed have no seat count: they are Duo. */
const rooms = () => {
  const all = read<Record<string, StoredRoom>>(ROOMS, {});
  for (const r of Object.values(all)) {
    r.capacity = r.capacity === 1 ? 1 : 2;
    r.dailyEdition ??= null;
  }
  return all;
};
const saveStored = (r: StoredRoom) => { const all = rooms(); all[r.id] = r; write(ROOMS, all); };
const strip = ({ players: _p, ...room }: StoredRoom): RoomInfo => room;

function post(id: string, msg: Msg) {
  const ch = new BroadcastChannel(channelName(id));
  ch.postMessage(msg);
  ch.close();
}

function remember(code: string) {
  write(MINE, [code, ...read<string[]>(MINE, []).filter((c) => c !== code)].slice(0, 20));
}

/**
 * Tabs share localStorage, and a change reads, edits and writes it back. Two
 * players acting at the same moment could each write over the other's change (a
 * lost piece, two rematch rooms), so changes take turns across tabs.
 */
function locked<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? (locks.request('interlock:local', fn) as Promise<T>) : fn();
}

/** A Daily room whose day is over is locked, as in the database (0020). */
function dailyOver(roomId: string): boolean {
  const e = rooms()[roomId]?.dailyEdition;
  return !!e && e < editionAt(new Date());
}

/** A practice room may use an earlier Daily picture, never one that isn't out yet. */
function checkDailyPicture(puzzleId: string) {
  const e = editionOfId(puzzleId);
  if (puzzleId.startsWith('daily:') && (!e || e > editionAt(new Date()))) throw new Error('daily_not_out');
}

function newRoom(o: {
  puzzleId: string; cols: number; rows: number; rotation: boolean; edgesFirst: boolean; capacity: Capacity;
  name: string; seed?: number; dailyEdition?: number | null;
}): StoredRoom {
  const uid = myId();
  return {
    id: crypto.randomUUID(),
    code: generateCode(),
    puzzleId: o.puzzleId,
    count: o.cols * o.rows,
    cols: o.cols,
    rows: o.rows,
    rotation: o.rotation,
    edgesFirst: o.edgesFirst,
    guide: o.dailyEdition ? 'off' : 'board',
    seed: o.seed ?? Math.floor(Math.random() * 2 ** 31),
    hostId: uid,
    status: 'lobby',
    startedAt: null,
    finishedAt: null,
    lastPieceBy: null,
    rematchCode: null,
    capacity: o.capacity === 1 ? 1 : 2,
    dailyEdition: o.dailyEdition ?? null,
    players: [{ userId: uid, name: o.name, color: 'me', placedCount: 0, bestStreak: 0 }],
  };
}

function myId(): string {
  let id = sessionStorage.getItem('interlock:local:uid');
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem('interlock:local:uid', id);
  }
  return id;
}

/** Mirrors finish_room's Daily credit (migration 0015). */
function creditDaily(r: StoredRoom, pieces: PieceRecord[], hints: number) {
  const e = r.dailyEdition;
  if (!e || !r.finishedAt || editionAt(new Date(r.finishedAt)) !== e) return;
  if (pieces.length !== 24 || pieces.some((p, i) => !p || p.idx !== i || !p.placed)) return;
  const all = read<StoredResult[]>(DAILY, []);
  const placers = new Set(pieces.map((p) => p.placedBy).filter(Boolean));
  const seconds = Math.max(0, Math.round((Date.parse(r.finishedAt) - Date.parse(r.startedAt ?? r.finishedAt)) / 1000));
  for (const p of r.players) {
    if (p.placedCount < 1) continue;
    const mine = p.userId === myId() ? Math.min(Math.max(Math.round(hints) || 0, 0), 999) : 0;
    const had = all.find((d) => d.userId === p.userId && d.edition === e);
    if (had) {
      if (had.roomId === r.id) had.hints = Math.max(had.hints, mine);
      continue;
    }
    all.push({
      userId: p.userId, edition: e, roomId: r.id, mode: placers.size > 1 ? 'together' : 'solo',
      placed: p.placedCount, seconds, hints: mine, finishedAt: r.finishedAt,
    });
  }
  write(DAILY, all);
}

const imagineLocal = localImagine({ myId: () => myId(), read, write, photosKey: PHOTOS, uploadKey: LOCAL_UPLOAD });

const raw: Backend = {
  ...imagineLocal,
  mode: 'local',

  async userId() { return myId(); },

  async createRoom(opts, name) {
    checkDailyPicture(opts.puzzleId);
    const room = newRoom({ ...opts, name });
    saveStored(room);
    remember(room.code);
    return strip(room);
  },

  async joinRoom(code, name) {
    const c = normalizeCode(code);
    const room = Object.values(rooms()).find((r) => r.code === c);
    if (!room) throw new Error('room_not_found');
    const uid = myId();
    if (!room.players.some((p) => p.userId === uid)) {
      if (room.capacity === 1) throw new Error('room_private');
      if (room.players.length >= room.capacity) throw new Error('room_full');
      room.players.push({ userId: uid, name, color: 'them', placedCount: 0, bestStreak: 0 });
      saveStored(room);
      post(room.id, { kind: 'players', players: room.players });
    }
    remember(room.code);
    return strip(room);
  },

  async updateRoom(room, patch) {
    const r = rooms()[room.id];
    if (!r || r.hostId !== myId()) return;
    if (r.dailyEdition && (['puzzleId', 'cols', 'rows', 'rotation'] as const).some((k) => patch[k] != null && patch[k] !== r[k])) {
      throw new Error('daily_fixed');
    }
    if (patch.puzzleId != null && patch.puzzleId !== r.puzzleId) checkDailyPicture(patch.puzzleId);
    Object.assign(r, patch);
    r.count = r.cols * r.rows;
    saveStored(r);
    post(r.id, { kind: 'room', room: strip(r) });
  },

  async claimRematch(roomId, code) {
    const r = rooms()[roomId];
    if (!r) throw new Error('room_not_found');
    r.rematchCode ??= code;
    saveStored(r);
    post(r.id, { kind: 'room', room: strip(r) });
    return r.rematchCode;
  },

  async setGuide(room, mode) {
    const r = rooms()[room.id];
    if (!r) return;
    r.guide = mode;
    saveStored(r);
    post(r.id, { kind: 'room', room: strip(r) });
  },

  async startRoom(room, pieces) {
    const r = rooms()[room.id];
    if (!r) return;
    if (dailyOver(r.id)) throw new Error('daily_over');
    if (!localStorage.getItem(piecesKey(r.id))) write(piecesKey(r.id), pieces);
    if (r.status === 'lobby') {
      r.status = 'playing';
      r.startedAt = new Date().toISOString();
      saveStored(r);
    }
    post(r.id, { kind: 'room', room: strip(r) });
  },

  async players(roomId) { return rooms()[roomId]?.players ?? []; },

  async rename(roomId, name) {
    const r = rooms()[roomId];
    const me = r?.players.find((p) => p.userId === myId());
    if (!r || !me) return;
    me.name = name;
    saveStored(r);
    post(r.id, { kind: 'players', players: r.players });
  },

  async loadPieces(roomId) { return read<PieceRecord[]>(piecesKey(roomId), []); },

  async savePieces(roomId, records) {
    if (dailyOver(roomId)) throw new Error('daily_over');
    const all = read<PieceRecord[]>(piecesKey(roomId), []);
    for (const rec of records) all[rec.idx] = rec;
    write(piecesKey(roomId), all);
    post(roomId, { kind: 'pieces', from: myId(), records });
  },

  async claim(roomId, idx) {
    if (dailyOver(roomId)) throw new Error('daily_over');
    const held = read<Record<number, { by: string; at: number }>>(heldKey(roomId), {});
    const h = held[idx];
    if (h && h.by !== myId() && Date.now() - h.at < 10_000) return false;
    held[idx] = { by: myId(), at: Date.now() };
    write(heldKey(roomId), held);
    return true;
  },

  async release(roomId, idx) {
    const held = read<Record<number, { by: string; at: number }>>(heldKey(roomId), {});
    if (held[idx]?.by === myId()) { delete held[idx]; write(heldKey(roomId), held); }
  },

  async finish(roomId, bestStreak, hints = 0) {
    const r = rooms()[roomId];
    const pieces = read<PieceRecord[]>(piecesKey(roomId), []);
    const me = r.players.find((p) => p.userId === myId());
    if (me) me.bestStreak = Math.max(me.bestStreak, bestStreak);
    if (pieces.length && pieces.every((p) => p.placed)) {
      for (const p of r.players) p.placedCount = pieces.filter((q) => q.placedBy === p.userId).length;
      r.status = 'finished';
      r.finishedAt ??= new Date().toISOString();
      r.lastPieceBy ??= [...pieces].sort((a, b) => (b.placedAt ?? 0) - (a.placedAt ?? 0))[0]?.placedBy ?? null;
      creditDaily(r, pieces, hints);
    }
    saveStored(r);
    post(r.id, { kind: 'players', players: r.players });
    post(r.id, { kind: 'room', room: strip(r) });
    return strip(r);
  },

  async dailyToday() {
    const now = new Date();
    const edition = editionAt(now);
    return { edition, serverNow: now.getTime(), resetAt: editionEnd(edition).getTime() };
  },

  async startDaily(together, name) {
    const uid = myId();
    const edition = editionAt(new Date());
    if (edition < 1) throw new Error('daily_not_out');
    const attempts = read<Record<string, string>>(ATTEMPTS, {});
    const key = `${uid}:${edition}`;
    const existing = attempts[key] ? rooms()[attempts[key]] : undefined;
    if (existing) {
      remember(existing.code);
      return strip(existing);
    }
    const room = newRoom({
      puzzleId: dailyId(edition), ...DAILY_GRID, rotation: false, edgesFirst: true,
      capacity: together ? 2 : 1, name, seed: dailyRoomSeed(edition), dailyEdition: edition,
    });
    saveStored(room);
    write(ATTEMPTS, { ...attempts, [key]: room.id });
    remember(room.code);
    return strip(room);
  },

  async myDaily() {
    const me = myId();
    return read<StoredResult[]>(DAILY, [])
      .filter((d) => d.userId === me)
      .map(({ userId: _u, ...d }) => d)
      .sort((a, b) => a.edition - b.edition);
  },

  // Local mode draws every Daily, unless a test has stored a picture for an edition
  // (localStorage 'interlock:local:daily-art': { [edition]: { title, clue, url } }).
  async dailyPuzzle(edition) {
    if (!Number.isInteger(edition) || edition < 1 || edition > editionAt(new Date())) throw new Error('daily_not_out');
    const art = read<Record<string, { title: string; clue: string; url: string }>>(DAILY_ART, {})[edition];
    return art
      ? { edition, kind: 'art' as const, title: art.title, clue: art.clue, artPath: `local:${edition}` }
      : { edition, kind: 'drawn' as const, title: null, clue: null, artPath: null };
  },

  async dailyArtUrl(artPath) {
    const art = read<Record<string, { url: string }>>(DAILY_ART, {})[artPath.slice('local:'.length)];
    if (!art) throw new Error('art_failed');
    return art.url;
  },

  async recentRoom(): Promise<RecentRoom | null> {
    const all = Object.values(rooms());
    for (const code of read<string[]>(MINE, [])) {
      const r = all.find((x) => x.code === code);
      if (!r || r.status === 'finished' || r.dailyEdition) continue; // the Daily has its own card
      const pieces = read<PieceRecord[]>(piecesKey(r.id), []);
      return {
        code: r.code,
        puzzleId: r.puzzleId,
        done: pieces.filter((p) => p.placed).length,
        total: r.count,
        partnerName: r.players.find((p) => p.userId !== myId())?.name ?? null,
      };
    }
    return null;
  },

  async myRooms(): Promise<MyRoom[]> {
    const all = Object.values(rooms());
    const me = myId();
    return read<string[]>(MINE, []).flatMap((code) => {
      const r = all.find((x) => x.code === code);
      if (!r || !r.players.some((p) => p.userId === me)) return [];
      const pieces = read<PieceRecord[]>(piecesKey(r.id), []);
      const times = [r.startedAt, r.finishedAt, ...pieces.map((p) => (p.placedAt ? new Date(p.placedAt).toISOString() : null))]
        .filter((t): t is string => !!t);
      const partner = r.players.find((p) => p.userId !== me) ?? null;
      return [{
        roomId: r.id,
        code: r.code,
        puzzleId: r.puzzleId,
        status: r.status,
        done: pieces.filter((p) => p.placed).length,
        total: r.count,
        isHost: r.hostId === me,
        partnerId: partner?.userId ?? null,
        partnerName: partner?.name ?? null,
        lastPlayed: times.sort().pop() ?? new Date().toISOString(),
        finishedAt: r.finishedAt,
        capacity: r.capacity,
        dailyEdition: r.dailyEdition,
      }];
    });
  },

  async removePlayer(roomId, userId) {
    const r = rooms()[roomId];
    if (!r || r.hostId !== myId()) throw new Error('not_host');
    r.players = r.players.filter((p) => p.userId !== userId);
    saveStored(r);
    write(heldKey(roomId), Object.fromEntries(
      Object.entries(read<Record<string, { by: string; at: number }>>(heldKey(roomId), {})).filter(([, h]) => h.by !== userId),
    ));
    post(roomId, { kind: 'players', players: r.players });
  },

  async deleteRoom(roomId) {
    const all = rooms();
    if (all[roomId]?.hostId !== myId()) throw new Error('not_host');
    delete all[roomId];
    write(ROOMS, all);
    localStorage.removeItem(piecesKey(roomId));
    localStorage.removeItem(heldKey(roomId));
    // Daily results outlive the room (on delete set null).
    write(DAILY, read<StoredResult[]>(DAILY, []).map((d) => (d.roomId === roomId ? { ...d, roomId: null } : d)));
  },

  async leaveRoom(roomId) {
    const r = rooms()[roomId];
    if (!r) return;
    if (r.hostId === myId()) throw new Error('host_cannot_leave');
    r.players = r.players.filter((p) => p.userId !== myId());
    saveStored(r);
    post(roomId, { kind: 'players', players: r.players });
  },

  async notify(roomId, ev) {
    post(roomId, { kind: 'event', from: myId(), ev });
  },

  async uploadPhoto(photo, name) {
    const photos = read<StoredPhoto[]>(PHOTOS, []);
    if (photos.some((p) => p.owner === myId() && !p.deleted && sameName(p.name, name))) throw new Error('name_taken');
    const url = await new Promise<string>((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result as string);
      fr.onerror = () => rej(new Error('read_failed'));
      fr.readAsDataURL(photo);
    });
    const id = crypto.randomUUID().slice(0, 8);
    try {
      localStorage.setItem(LOCAL_UPLOAD + id, url);
    } catch {
      throw new Error('too_big'); // localStorage is small; Supabase mode has no such limit
    }
    const puzzleId = `upload:local:${id}`;
    write(PHOTOS, [{ puzzleId, owner: myId(), name: name.trim(), at: Date.now() }, ...photos]);
    return puzzleId;
  },

  async myPhotos() {
    return read<StoredPhoto[]>(PHOTOS, [])
      .filter((p) => p.owner === myId() && !p.deleted)
      .map(({ puzzleId, name, source }) => ({ puzzleId, name, source: source ?? 'upload' }));
  },

  async deletePhoto(puzzleId) {
    const photos = read<StoredPhoto[]>(PHOTOS, []);
    if (!photos.some((p) => p.puzzleId === puzzleId && p.owner === myId())) throw new Error('not_yours');
    const blocking = Object.values(rooms())
      .filter((r) => r.puzzleId === puzzleId && r.status !== 'finished')
      .map((r) => r.code);
    if (blocking.length) return blocking;
    write(PHOTOS, photos.map((p) => (p.puzzleId === puzzleId ? { ...p, deleted: true } : p)));
    localStorage.removeItem(LOCAL_UPLOAD + puzzleId.slice('upload:local:'.length));
    return [];
  },

  async photoNames(puzzleIds) {
    return Object.fromEntries(
      read<StoredPhoto[]>(PHOTOS, []).filter((p) => puzzleIds.includes(p.puzzleId)).map((p) => [p.puzzleId, p.name]),
    );
  },

  connect(room, me, h): RoomChannel {
    const ch = new BroadcastChannel(channelName(room.id));
    const seen = new Map<string, { p: Presence; at: number }>();
    let self: Presence = { userId: me.userId, name: me.name, ready: true };

    const emitPresence = () => h.onPresence([self, ...[...seen.values()].map((s) => s.p)]);
    const announce = () => ch.postMessage({ kind: 'presence', p: self } satisfies Msg);

    ch.onmessage = (e: MessageEvent<Msg>) => {
      const m = e.data;
      switch (m.kind) {
        case 'event': if (m.from !== me.userId) h.onEvent(m.ev, m.from); break;
        case 'hello': announce(); break;
        case 'presence':
          if (m.p.userId === me.userId) break;
          if (m.leaving) seen.delete(m.p.userId); else seen.set(m.p.userId, { p: m.p, at: Date.now() });
          emitPresence();
          break;
        case 'pieces': if (m.from !== me.userId) h.onPieces(m.records); break;
        case 'room': h.onRoom(m.room); break;
        case 'players': h.onPlayers(m.players); break;
      }
    };

    const beat = window.setInterval(() => {
      announce();
      const now = Date.now();
      let changed = false;
      for (const [id, s] of seen) if (now - s.at > 5000) { seen.delete(id); changed = true; }
      if (changed) emitPresence();
    }, 1500);
    const leave = () => ch.postMessage({ kind: 'presence', p: self, leaving: true } satisfies Msg);
    window.addEventListener('pagehide', leave);

    announce();
    ch.postMessage({ kind: 'hello' } satisfies Msg);
    emitPresence();

    return {
      send: (ev) => ch.postMessage({ kind: 'event', from: me.userId, ev } satisfies Msg),
      setReady: (ready) => { self = { ...self, ready }; announce(); emitPresence(); },
      close: () => {
        window.clearInterval(beat);
        window.removeEventListener('pagehide', leave);
        leave();
        ch.close();
      },
    };
  },
};

type Fn = (...args: unknown[]) => Promise<unknown>;
const WRITES = [
  'createRoom', 'joinRoom', 'updateRoom', 'claimRematch', 'setGuide', 'startRoom', 'rename', 'savePieces',
  'claim', 'release', 'finish', 'removePlayer', 'deleteRoom', 'leaveRoom', 'uploadPhoto', 'deletePhoto', 'startDaily',
  'imagineSave', 'imagineDiscard',
] as const;

export const localBackend: Backend = {
  ...raw,
  ...Object.fromEntries(WRITES.map((k) => [k, (...args: unknown[]) => locked(() => (raw[k] as Fn)(...args))])),
};
