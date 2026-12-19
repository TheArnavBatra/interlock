import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PieceRecord } from '../engine/store';
import type { Backend, GuideMode, PlayerRow, Presence, RoomChannel, RoomEvent, RoomInfo } from './types';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from './mode';
import { setUploadFetcher } from '../engine/art';
import { channelRegistry } from './channels';
import { appliesToBoard } from './echo';
import { fetchWithTimeout, supabaseLimit } from './timeout';
import type { ImagineReply, ImagineStatusReply } from '../lib/imagine';

/** Supabase backend (spec §7): anonymous auth, RLS tables, claim RPC, one realtime channel per room. */

let client: SupabaseClient | null = null;
// A dead connection mustn't leave a move unsaved for minutes (see timeout.ts).
export const sb = () => (client ??= createClient(SUPABASE_URL!, SUPABASE_ANON_KEY!, { global: { fetch: fetchWithTimeout(supabaseLimit) } }));
type Channel = ReturnType<SupabaseClient['channel']>;
let registry: ReturnType<typeof channelRegistry<Channel>> | null = null;
/** Room channels, one per topic at a time (see channels.ts). */
const channels = () => (registry ??= channelRegistry<Channel>(() => ({
  channel: (topic, params) => sb().channel(topic, params),
  removeChannel: (ch) => sb().removeChannel(ch),
})));

let session: Promise<string> | null = null;
function ensureUser(): Promise<string> {
  session ??= (async () => {
    const { data } = await sb().auth.getSession();
    if (data.session) return data.session.user.id;
    const res = await sb().auth.signInAnonymously();
    if (res.error || !res.data.user) {
      session = null;
      throw res.error ?? new Error('sign_in_failed');
    }
    return res.data.user.id;
  })();
  return session;
}

interface RoomRow {
  id: string; code: string; puzzle_id: string; cols: number; rows: number;
  rotation: boolean; edges_first: boolean; picture_guide?: boolean; guide_mode?: GuideMode; seed: number; host_id: string;
  status: RoomInfo['status']; started_at: string | null; finished_at: string | null; last_piece_by: string | null;
  rematch_code?: string | null;
  capacity?: number;
  daily_edition?: number | null;
}
interface PieceRow {
  idx: number; x: number; y: number; rot: number; group_id: number | null;
  placed: boolean; placed_by: string | null; placed_at?: string | null; updated_by?: string | null; held_by?: string | null;
}
interface PlayerDbRow { user_id: string; display_name: string; color: 'me' | 'them'; placed_count: number; best_streak: number }

const toRoom = (r: RoomRow): RoomInfo => ({
  id: r.id, code: r.code, puzzleId: r.puzzle_id, count: r.cols * r.rows, cols: r.cols, rows: r.rows,
  rotation: r.rotation, edgesFirst: r.edges_first, guide: r.guide_mode ?? (r.picture_guide === false ? 'off' : 'board'), seed: r.seed, hostId: r.host_id, status: r.status,
  startedAt: r.started_at, finishedAt: r.finished_at, lastPieceBy: r.last_piece_by, rematchCode: r.rematch_code ?? null,
  capacity: r.capacity === 1 ? 1 : 2,
  dailyEdition: r.daily_edition ?? null,
});
const toRecord = (p: PieceRow): PieceRecord => ({
  idx: p.idx, x: p.x, y: p.y, rot: p.rot, group: p.group_id ?? p.idx, placed: p.placed, placedBy: p.placed_by,
  placedAt: p.placed_at ? Date.parse(p.placed_at) : null,
});
const toPlayer = (p: PlayerDbRow): PlayerRow => ({
  userId: p.user_id, name: p.display_name, color: p.color, placedCount: p.placed_count, bestStreak: p.best_streak,
});

function fail(error: { message: string } | null): never | void {
  if (!error) return;
  for (const code of ['room_not_found', 'room_full', 'room_private', 'not_signed_in', 'photo_not_available', 'daily_fixed', 'daily_not_out']) {
    if (error.message.includes(code)) throw new Error(code);
  }
  throw new Error(error.message);
}

/**
 * Imagine goes through the server (/api/imagine), which verifies the session and
 * holds every key. The reply is JSON whatever the status; a network failure throws.
 */
async function imagineApi(method: 'GET' | 'POST', body?: unknown): Promise<unknown> {
  await ensureUser();
  const token = (await sb().auth.getSession()).data.session?.access_token;
  const res = await fetch('/api/imagine', {
    method,
    headers: { Authorization: `Bearer ${token ?? ''}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  try {
    return await res.json();
  } catch {
    // Not our endpoint (it isn't deployed here): treat Imagine as off.
    if (method === 'GET') return { state: 'off' };
    return { state: 'error', code: 'unavailable', used: false, allowance: null };
  }
}

async function rpcRoom(fn: string, args: Record<string, unknown>): Promise<RoomInfo> {
  await ensureUser();
  const { data, error } = await sb().rpc(fn, args);
  fail(error);
  return toRoom(data as RoomRow);
}

// Photos are private (migration 0011): fetch one as the signed-in player, which the
// storage rules allow for its owner and for players in a room that uses it.
setUploadFetcher(async (stored) => {
  const path = stored.split('/puzzle-images/')[1];
  if (!path) return stored;
  await ensureUser();
  const { data, error } = await sb().storage.from('puzzle-images').download(decodeURIComponent(path));
  // A missing file means the owner deleted the photo; anything else may be the connection.
  if (error && /not.?found/i.test(error.message)) throw new Error('art_gone');
  if (error || !data) throw error ?? new Error('art_failed');
  return URL.createObjectURL(data);
});

export const supabaseBackend: Backend = {
  mode: 'supabase',

  userId: ensureUser,

  createRoom: (o, name) => rpcRoom('create_room', {
    p_puzzle_id: o.puzzleId, p_cols: o.cols, p_rows: o.rows, p_rotation: o.rotation, p_edges_first: o.edgesFirst, p_name: name, p_capacity: o.capacity,
  }),

  joinRoom: (code, name) => rpcRoom('join_room', { p_code: code, p_name: name }),

  async updateRoom(room, patch) {
    const row: Record<string, unknown> = {};
    if (patch.puzzleId != null) row.puzzle_id = patch.puzzleId;
    if (patch.cols != null) row.cols = patch.cols;
    if (patch.rows != null) row.rows = patch.rows;
    if (patch.rotation != null) row.rotation = patch.rotation;
    if (patch.edgesFirst != null) row.edges_first = patch.edgesFirst;
    fail((await sb().from('rooms').update(row).eq('id', room.id)).error);
  },

  async claimRematch(roomId, code) {
    const { data, error } = await sb().rpc('claim_rematch', { p_room: roomId, p_code: code });
    fail(error);
    return data as string;
  },

  async setGuide(room, mode) {
    fail((await sb().rpc('set_guide_mode', { p_room: room.id, p_mode: mode })).error);
  },

  async startRoom(room, pieces) {
    const uid = await ensureUser();
    const rows = pieces.map((p) => ({
      room_id: room.id, idx: p.idx, x: p.x, y: p.y, rot: p.rot, group_id: p.group, placed: p.placed, updated_by: uid,
    }));
    fail((await sb().from('pieces').upsert(rows, { onConflict: 'room_id,idx', ignoreDuplicates: true })).error);
    fail((await sb().rpc('start_room', { p_room: room.id })).error);
  },

  async players(roomId) {
    const { data, error } = await sb().from('room_players').select('*').eq('room_id', roomId).order('joined_at');
    fail(error);
    return (data as PlayerDbRow[]).map(toPlayer);
  },

  async rename(roomId, name) {
    const uid = await ensureUser();
    fail((await sb().from('room_players').update({ display_name: name }).eq('room_id', roomId).eq('user_id', uid)).error);
  },

  async loadPieces(roomId) {
    const { data, error } = await sb().from('pieces').select('*').eq('room_id', roomId).order('idx');
    fail(error);
    return (data as PieceRow[]).map(toRecord);
  },

  async savePieces(roomId, records) {
    if (!records.length) return;
    const uid = await ensureUser();
    const rows = records.map((p) => ({
      room_id: roomId, idx: p.idx, x: p.x, y: p.y, rot: p.rot, group_id: p.group,
      placed: p.placed, placed_by: p.placedBy,
      placed_at: p.placedAt ? new Date(p.placedAt).toISOString() : null, updated_by: uid, updated_at: new Date().toISOString(),
    }));
    fail((await sb().from('pieces').upsert(rows, { onConflict: 'room_id,idx' })).error);
  },

  async claim(roomId, idx) {
    const { data, error } = await sb().rpc('claim_piece', { p_room: roomId, p_idx: idx });
    if (error) throw new Error('claim_failed'); // unresolved: the board asks again, then undoes the move
    return Array.isArray(data) && data.length > 0;
  },

  async release(roomId, idx) {
    await sb().rpc('release_piece', { p_room: roomId, p_idx: idx });
  },

  finish: (roomId, bestStreak, hints = 0) => rpcRoom('finish_room', { p_room: roomId, p_best_streak: bestStreak, p_hints: hints }),

  async dailyToday() {
    await ensureUser();
    const { data, error } = await sb().rpc('daily_today');
    fail(error);
    const row = (data as { edition: number; server_now: string; reset_at: string }[])[0];
    return { edition: row.edition, serverNow: Date.parse(row.server_now), resetAt: Date.parse(row.reset_at) };
  },

  startDaily: (together, name) => rpcRoom('start_daily', { p_together: together, p_name: name }),

  async myDaily() {
    const uid = await ensureUser();
    const { data, error } = await sb().from('daily_results').select('*').eq('user_id', uid).order('edition');
    fail(error);
    return ((data ?? []) as {
      edition: number; room_id: string | null; mode: 'solo' | 'together'; placed: number; seconds: number; hints: number; finished_at: string;
    }[]).map((r) => ({
      edition: r.edition, roomId: r.room_id, mode: r.mode, placed: r.placed, seconds: r.seconds, hints: r.hints, finishedAt: r.finished_at,
    }));
  },

  async dailyPuzzle(edition) {
    await ensureUser();
    const { data, error } = await sb().rpc('daily_puzzle', { p_edition: edition });
    fail(error);
    const r = (data as { edition: number; kind: 'art' | 'drawn'; title: string | null; clue: string | null; art_path: string | null }[])[0];
    return { edition: r.edition, kind: r.kind, title: r.title, clue: r.clue, artPath: r.art_path };
  },

  // Daily pictures are in a private bucket that serves only editions that are out (0016).
  async dailyArtUrl(artPath) {
    await ensureUser();
    const { data, error } = await sb().storage.from('daily-art').download(artPath);
    if (error || !data) throw error ?? new Error('art_failed');
    return URL.createObjectURL(data);
  },

  async recentRoom() {
    const uid = await ensureUser().catch(() => null);
    if (!uid) return null;
    const { data } = await sb()
      .from('room_players')
      .select('joined_at, rooms!inner(id, code, puzzle_id, cols, rows, status)')
      .eq('user_id', uid)
      .neq('rooms.status', 'finished')
      .is('rooms.daily_edition', null) // the Daily has its own card, and its picture is a secret
      .order('joined_at', { ascending: false })
      .limit(1);
    const room = (data?.[0] as unknown as { rooms: RoomRow } | undefined)?.rooms;
    if (!room) return null;
    const [{ count }, partner] = await Promise.all([
      sb().from('pieces').select('idx', { count: 'exact', head: true }).eq('room_id', room.id).eq('placed', true),
      sb().from('room_players').select('display_name').eq('room_id', room.id).neq('user_id', uid).maybeSingle(),
    ]);
    return {
      code: room.code,
      puzzleId: room.puzzle_id,
      done: count ?? 0,
      total: room.cols * room.rows,
      partnerName: (partner.data as { display_name: string } | null)?.display_name ?? null,
    };
  },

  async myRooms() {
    const { data, error } = await sb().rpc('my_rooms');
    fail(error);
    return ((data ?? []) as {
      room_id: string; partner_id: string | null; code: string; puzzle_id: string; status: RoomInfo['status']; total: number; done: number;
      is_host: boolean; partner_name: string | null; last_played: string; finished_at: string | null; capacity?: number; daily_edition?: number | null;
    }[]).map((r) => ({
      roomId: r.room_id,
      partnerId: r.partner_id,
      code: r.code,
      puzzleId: r.puzzle_id,
      status: r.status,
      total: r.total,
      done: r.done,
      isHost: r.is_host,
      partnerName: r.partner_name,
      lastPlayed: r.last_played,
      finishedAt: r.finished_at,
      capacity: r.capacity === 1 ? 1 as const : 2 as const,
      dailyEdition: r.daily_edition ?? null,
    }));
  },

  async removePlayer(roomId, userId) {
    fail((await sb().rpc('remove_player', { p_room: roomId, p_user: userId })).error);
  },

  async deleteRoom(roomId) {
    fail((await sb().rpc('delete_room', { p_room: roomId })).error);
  },

  async leaveRoom(roomId) {
    fail((await sb().rpc('leave_room', { p_room: roomId })).error);
  },

  async notify(roomId, ev) {
    const uid = await ensureUser();
    await channels().sendOnce(`room:${roomId}`, { config: { broadcast: { self: false } } },
      { type: 'broadcast', event: 'ev', payload: { from: uid, ev } });
  },

  async uploadPhoto(photo, name) {
    const uid = await ensureUser();
    const path = `${uid}/${crypto.randomUUID()}.jpg`;
    const bucket = sb().storage.from('puzzle-images');
    const puzzleId = `upload:${bucket.getPublicUrl(path).data.publicUrl}`;
    // Claim the name first, so a taken name leaves no stray file behind.
    const named = await sb().from('photos').insert({ puzzle_id: puzzleId, owner: uid, name: name.trim() });
    if (named.error?.code === '23505') throw new Error('name_taken');
    fail(named.error);
    const up = await bucket.upload(path, photo, { contentType: 'image/jpeg', upsert: false });
    if (up.error) {
      await sb().from('photos').delete().eq('puzzle_id', puzzleId);
      fail(up.error);
    }
    return puzzleId;
  },

  async myPhotos() {
    const uid = await ensureUser();
    const { data, error } = await sb().from('photos').select('puzzle_id, name, source')
      .eq('owner', uid).is('deleted_at', null).order('created_at', { ascending: false });
    fail(error);
    return (data ?? []).map((p) => ({ puzzleId: p.puzzle_id as string, name: p.name as string, source: (p.source ?? 'upload') as 'upload' | 'imagined' }));
  },

  imagineStatus: () => imagineApi('GET') as Promise<ImagineStatusReply>,
  imagine: (req) => imagineApi('POST', { action: 'generate', ...req }) as Promise<ImagineReply>,
  imagineSave: (job, name) => imagineApi('POST', { action: 'save', job, name }) as Promise<ImagineReply>,
  imagineDiscard: (job) => imagineApi('POST', { action: 'discard', job }) as Promise<ImagineReply>,
  async imaginePreviewUrl(path) {
    await ensureUser();
    const { data, error } = await sb().storage.from('imagine-previews').download(path);
    if (error || !data) throw error ?? new Error('art_failed');
    return URL.createObjectURL(data);
  },

  async deletePhoto(puzzleId) {
    const { data, error } = await sb().rpc('delete_photo', { p_puzzle: puzzleId });
    fail(error);
    const blocking = (data ?? []) as string[];
    if (blocking.length) return blocking;
    const path = puzzleId.split('/puzzle-images/')[1];
    if (path) fail((await sb().storage.from('puzzle-images').remove([decodeURIComponent(path)])).error);
    return [];
  },

  async photoNames(puzzleIds) {
    if (!puzzleIds.length) return {};
    const { data, error } = await sb().from('photos').select('puzzle_id, name').in('puzzle_id', puzzleIds);
    fail(error);
    return Object.fromEntries((data ?? []).map((p) => [p.puzzle_id as string, p.name as string]));
  },

  connect(room, me, h): RoomChannel {
    let self: Presence = { userId: me.userId, name: me.name, ready: true };
    const opened = channels().open(`room:${room.id}`, { config: { presence: { key: me.userId }, broadcast: { self: false } } }, (ch) => {
    ch.on('presence', { event: 'sync' }, () => {
      const state = ch.presenceState<Presence>();
      h.onPresence(Object.values(state).map((metas) => metas[0]).filter(Boolean));
    });
    // Someone arriving: their seat is already saved, but the room_players change can
    // reach this channel late (or before it listens), so read the players again.
    ch.on('presence', { event: 'join' }, ({ key }) => {
      if (key !== me.userId) supabaseBackend.players(room.id).then(h.onPlayers).catch(() => {});
    });
    ch.on('broadcast', { event: 'ev' }, ({ payload }) => {
      const { from, ev } = payload as { from: string; ev: RoomEvent };
      if (from !== me.userId) h.onEvent(ev, from);
    });
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'pieces', filter: `room_id=eq.${room.id}` }, (msg) => {
      const row = msg.new as PieceRow;
      if (row && appliesToBoard(row, me.userId)) h.onPieces([toRecord(row)]);
    });
    ch.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'rooms', filter: `id=eq.${room.id}` }, (msg) => {
      h.onRoom(toRoom(msg.new as RoomRow));
    });
    ch.on('postgres_changes', { event: '*', schema: 'public', table: 'room_players', filter: `room_id=eq.${room.id}` }, () => {
      supabaseBackend.players(room.id).then(h.onPlayers).catch(() => {});
    });
    ch.subscribe((status) => {
      if (status !== 'SUBSCRIBED') return;
      ch.track(self);
      // Changes saved between loading the screen and this moment never arrive as
      // events (a partner joining, the host changing a setting), so read them once now.
      supabaseBackend.players(room.id).then(h.onPlayers).catch(() => {});
      sb().from('rooms').select('*').eq('id', room.id).maybeSingle()
        .then(({ data }) => { if (data) h.onRoom(toRoom(data as RoomRow)); }, () => {});
    });
    });

    return {
      send: (ev) => opened.use((ch) => { ch.send({ type: 'broadcast', event: 'ev', payload: { from: me.userId, ev } }); }),
      setReady: (ready) => { self = { ...self, ready }; opened.use((ch) => { ch.track(self); }); },
      close: () => { void opened.close(); },
    };
  },
};
