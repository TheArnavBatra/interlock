import type { PieceRecord } from '../engine/store';
import { generateCode, normalizeCode } from '../lib/code';
import { LOCAL_UPLOAD } from '../engine/art';
import type { Backend, MyRoom, PlayerRow, Presence, RecentRoom, RoomChannel, RoomEvent, RoomInfo } from './types';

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
type StoredPhoto = { puzzleId: string; owner: string; name: string; at: number; deleted?: boolean };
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
  for (const r of Object.values(all)) r.capacity = r.capacity === 1 ? 1 : 2;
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

function myId(): string {
  let id = sessionStorage.getItem('interlock:local:uid');
  if (!id) {
    id = crypto.randomUUID();
    sessionStorage.setItem('interlock:local:uid', id);
  }
  return id;
}

const raw: Backend = {
  mode: 'local',

  async userId() { return myId(); },

  async createRoom(opts, name) {
    const uid = myId();
    const room: StoredRoom = {
      id: crypto.randomUUID(),
      code: generateCode(),
      puzzleId: opts.puzzleId,
      count: opts.cols * opts.rows,
      cols: opts.cols,
      rows: opts.rows,
      rotation: opts.rotation,
      edgesFirst: opts.edgesFirst,
      guide: 'board',
      seed: Math.floor(Math.random() * 2 ** 31),
      hostId: uid,
      status: 'lobby',
      startedAt: null,
      finishedAt: null,
      lastPieceBy: null,
      rematchCode: null,
      capacity: opts.capacity === 1 ? 1 : 2,
      players: [{ userId: uid, name, color: 'me', placedCount: 0, bestStreak: 0 }],
    };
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
    const all = read<PieceRecord[]>(piecesKey(roomId), []);
    for (const rec of records) all[rec.idx] = rec;
    write(piecesKey(roomId), all);
    post(roomId, { kind: 'pieces', from: myId(), records });
  },

  async claim(roomId, idx) {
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

  async finish(roomId, bestStreak) {
    const r = rooms()[roomId];
    const pieces = read<PieceRecord[]>(piecesKey(roomId), []);
    const me = r.players.find((p) => p.userId === myId());
    if (me) me.bestStreak = Math.max(me.bestStreak, bestStreak);
    if (pieces.length && pieces.every((p) => p.placed)) {
      for (const p of r.players) p.placedCount = pieces.filter((q) => q.placedBy === p.userId).length;
      r.status = 'finished';
      r.finishedAt ??= new Date().toISOString();
      r.lastPieceBy ??= [...pieces].sort((a, b) => (b.placedAt ?? 0) - (a.placedAt ?? 0))[0]?.placedBy ?? null;
    }
    saveStored(r);
    post(r.id, { kind: 'players', players: r.players });
    post(r.id, { kind: 'room', room: strip(r) });
    return strip(r);
  },

  async recentRoom(): Promise<RecentRoom | null> {
    const all = Object.values(rooms());
    for (const code of read<string[]>(MINE, [])) {
      const r = all.find((x) => x.code === code);
      if (!r || r.status === 'finished') continue;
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
      .map(({ puzzleId, name }) => ({ puzzleId, name }));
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
  'claim', 'release', 'finish', 'removePlayer', 'deleteRoom', 'leaveRoom', 'uploadPhoto', 'deletePhoto',
] as const;

export const localBackend: Backend = {
  ...raw,
  ...Object.fromEntries(WRITES.map((k) => [k, (...args: unknown[]) => locked(() => (raw[k] as Fn)(...args))])),
};
