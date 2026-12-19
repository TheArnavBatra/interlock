import type { ImagineReply, ImagineStatusReply, StyleId } from '../lib/imagine';
import type { PieceRecord } from '../engine/store';
import type { Player } from '../ui/components';

/** Everything the screens need from a backend. Supabase in production, BroadcastChannel locally. */

export type RoomStatus = 'lobby' | 'playing' | 'finished';

export type GuideMode = 'board' | 'side' | 'off';

/** Seats in a room: 1 is a private Solo puzzle, 2 is Duo. Fixed when the room is made. */
export type Capacity = 1 | 2;

export interface RoomInfo {
  id: string;
  code: string;
  puzzleId: string;
  count: number;
  cols: number;
  rows: number;
  rotation: boolean;
  edgesFirst: boolean;
  /** The picture guide, shared by both players: faint on the board, in a card on the side, or off. */
  guide: GuideMode;
  seed: number;
  hostId: string;
  status: RoomStatus;
  startedAt: string | null;
  finishedAt: string | null;
  lastPieceBy: string | null;
  /** Once someone asks for a rematch after finishing: the new room's code, the same for both. */
  rematchCode: string | null;
  /** Seats, not how many are here now. Rooms from before Solo existed are Duo. */
  capacity: Capacity;
  /** A Daily room: the edition it was started for. Its picture and grid can't change. */
  dailyEdition: number | null;
}

/** Today's Daily by the server's clock (times in ms since 1970). */
export interface DailyToday {
  edition: number;
  serverNow: number;
  resetAt: number;
}

/** A Daily result: one per player per edition, earned by finishing that day. */
export interface DailyPuzzle {
  edition: number;
  kind: 'art' | 'drawn';
  title: string | null;
  clue: string | null;
  artPath: string | null;
}

export interface DailyResult {
  edition: number;
  roomId: string | null;
  mode: 'solo' | 'together';
  /** Pieces this player placed. */
  placed: number;
  seconds: number;
  hints: number;
  finishedAt: string;
}

export interface PlayerRow {
  userId: string;
  name: string;
  /** 'me' = first to join (rust), 'them' = second (teal), as stored. Screens flip it per viewer. */
  color: Player;
  placedCount: number;
  bestStreak: number;
}

export interface Presence {
  userId: string;
  name: string;
  ready: boolean;
}

/** Fire-and-forget messages between the two players (spec §7). Coordinates are 0–1 of the table. */
export type RoomEvent =
  | { type: 'cursor'; x: number; y: number }
  | { type: 'drag'; group: number; dx: number; dy: number }
  | { type: 'grab'; group: number }
  | { type: 'release'; group: number }
  | { type: 'drop'; group: number; records: PieceRecord[]; snapped: boolean }
  | { type: 'spread'; records: PieceRecord[] }
  | { type: 'guide'; mode: GuideMode }
  | { type: 'ping'; x: number; y: number }
  | { type: 'react'; kind: 'heart' | 'sparkle' | 'smile'; x: number; y: number }
  | { type: 'start' }
  | { type: 'rematch'; code: string }
  /** The host removed a player. `by` is the host's name, `title` the puzzle's. */
  | { type: 'kick'; userId: string; by: string; title: string }
  /** The host deleted the room. */
  | { type: 'deleted'; by: string; title: string }
  /** The partner left the room by choice. */
  | { type: 'left'; userId: string };

export interface RoomHandlers {
  onPresence(list: Presence[]): void;
  onEvent(ev: RoomEvent, from: string): void;
  /** Saved piece changes from the partner. */
  onPieces(records: PieceRecord[]): void;
  onRoom(room: RoomInfo): void;
  onPlayers(players: PlayerRow[]): void;
}

export interface RoomChannel {
  send(ev: RoomEvent): void;
  setReady(ready: boolean): void;
  close(): void;
}

export interface RecentRoom {
  code: string;
  puzzleId: string;
  done: number;
  total: number;
  partnerName: string | null;
}

/** One row of "My puzzles". */
export interface MyPhoto {
  puzzleId: string;
  name: string;
  /** 'imagined' for a picture saved from Imagine. */
  source?: 'upload' | 'imagined';
}

export interface MyRoom {
  roomId: string;
  code: string;
  puzzleId: string;
  status: RoomStatus;
  done: number;
  total: number;
  isHost: boolean;
  partnerId: string | null;
  partnerName: string | null;
  /** ISO time of the latest activity in the room. */
  lastPlayed: string;
  finishedAt: string | null;
  capacity: Capacity;
  dailyEdition: number | null;
}

export interface Backend {
  mode: 'supabase' | 'local';
  userId(): Promise<string>;
  createRoom(opts: { puzzleId: string; cols: number; rows: number; rotation: boolean; edgesFirst: boolean; capacity: Capacity }, name: string): Promise<RoomInfo>;
  /**
   * Throws Error('room_not_found'), Error('room_full'), or Error('room_private') for
   * someone else's Solo room. Rejoining your own room is fine.
   */
  joinRoom(code: string, name: string): Promise<RoomInfo>;
  updateRoom(room: RoomInfo, patch: Partial<Pick<RoomInfo, 'puzzleId' | 'cols' | 'rows' | 'rotation' | 'edgesFirst'>>): Promise<void>;
  /** Either player: where the picture guide shows for the room. */
  setGuide(room: RoomInfo, mode: GuideMode): Promise<void>;
  /** Host only: lay out the pieces (if not already) and set the room playing. */
  startRoom(room: RoomInfo, pieces: PieceRecord[]): Promise<void>;
  players(roomId: string): Promise<PlayerRow[]>;
  rename(roomId: string, name: string): Promise<void>;
  loadPieces(roomId: string): Promise<PieceRecord[]>;
  savePieces(roomId: string, records: PieceRecord[]): Promise<void>;
  /** False when the partner holds it (spec §7 claim RPC). Rejects if the server couldn't be reached. */
  claim(roomId: string, idx: number): Promise<boolean>;
  release(roomId: string, idx: number): Promise<void>;
  /**
   * Marks the room finished once every piece is placed. In a Daily room finished the
   * same day, every member who placed a piece and has no result for that edition
   * earns one; `hints` is the caller's hint count.
   */
  finish(roomId: string, bestStreak: number, hints?: number): Promise<RoomInfo>;
  /** Today's edition and the next reset, by the server's clock. */
  dailyToday(): Promise<DailyToday>;
  /**
   * Today's Daily room: the one you started today if there is one (whatever
   * `together` says), else a new one, private or with a seat for a friend.
   */
  startDaily(together: boolean, name: string): Promise<RoomInfo>;
  /** Your Daily results, any edition. */
  myDaily(): Promise<DailyResult[]>;
  /**
   * An edition that is out: its stored picture, title and clue ('art'), or 'drawn'
   * (the app draws the procedural picture for that number). Rejects with
   * Error('daily_not_out') for a future edition. Never generates anything.
   */
  dailyPuzzle(edition: number): Promise<DailyPuzzle>;
  /** A loadable address for a stored Daily picture (from dailyPuzzle's artPath). */
  dailyArtUrl(artPath: string): Promise<string>;
  /** Records `code` as this finished room's rematch unless one is set; returns the one that stands. */
  claimRematch(roomId: string, code: string): Promise<string>;
  recentRoom(): Promise<RecentRoom | null>;
  /** Every room you're in, most recently played first. */
  myRooms(): Promise<MyRoom[]>;
  /** Host only: take the partner out of the room. Their seat opens again. */
  removePlayer(roomId: string, userId: string): Promise<void>;
  /** Host only: delete the room for both players. */
  deleteRoom(roomId: string): Promise<void>;
  /** Partner only: leave the room. The host keeps it. */
  leaveRoom(roomId: string): Promise<void>;
  /** Send one event to a room you aren't connected to (My puzzles uses it for 'kick'). */
  notify(roomId: string, ev: RoomEvent): Promise<void>;
  /**
   * Store a (downscaled) photo under a name and return its puzzle id, "upload:<url>".
   * Throws 'name_taken' if you already have a photo with that name.
   */
  uploadPhoto(photo: Blob, name: string): Promise<string>;
  /** Your uploaded photos, newest first (not the deleted ones). */
  myPhotos(): Promise<MyPhoto[]>;
  /**
   * Deletes one of your photos and its file. If puzzles that aren't finished use it,
   * nothing changes and their room codes come back; otherwise the list is empty.
   * Finished puzzles keep the name, without the picture.
   */
  deletePhoto(puzzleId: string): Promise<string[]>;
  /** Names of uploaded photos you can see (yours, or used in your rooms), by puzzle id. */
  photoNames(puzzleIds: string[]): Promise<Record<string, string>>;

  // Imagine (migration 0017, /api/imagine). Local mode uses a stand-in maker.
  /** Your allowance and previews, from the server. Makes nothing. */
  imagineStatus(): Promise<ImagineStatusReply>;
  /** One deliberate Generate. Sending the same key again never makes a second picture. */
  imagine(req: { key: string; prompt: string; style: StyleId }): Promise<ImagineReply>;
  imagineSave(job: string, name: string): Promise<ImagineReply>;
  imagineDiscard(job: string): Promise<ImagineReply>;
  /** A loadable address for one of your previews. */
  imaginePreviewUrl(path: string): Promise<string>;
  connect(room: RoomInfo, me: { userId: string; name: string }, h: RoomHandlers): RoomChannel;
}

/** Piece count shown for a grid. */
export const countFor = (cols: number, rows: number) => cols * rows;
