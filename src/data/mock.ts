import { PHOTO_GROUPS, type ColorGroup } from '../engine/filters';
import { isUpload } from '../engine/art';

/**
 * Mock data for checklist step 2. Everything here is replaced by Supabase in step 4.
 */
export interface Puzzle {
  id: string;        // gallery picture id
  title: string;
  style: string;
  quick?: boolean;
  under20?: boolean;
  daily?: boolean;
  /** "Show pieces" groups after All and Edges. */
  groups: ColorGroup[];
}

export const PUZZLES: Puzzle[] = [
  { id: 'harbour-dusk', title: 'Harbour at dusk', style: 'Watercolor', daily: true, groups: [
    { name: 'Sky', rule: { by: 'area', from: 0, to: 0.46 } },
    { name: 'Water', rule: { by: 'area', from: 0.56, to: 1 } },
  ] },
  { id: 'sunset-ridge', title: 'Sunset ridge', style: 'Gradient', quick: true, groups: [
    { name: 'Sky', rule: { by: 'area', from: 0, to: 0.45 } },
    { name: 'Hills', rule: { by: 'area', from: 0.6, to: 1 } },
  ] },
  { id: 'stained-glass', title: 'Stained glass', style: 'Mosaic', groups: [
    { name: 'Warm', rule: { by: 'hue', from: 330, to: 70 } },
    { name: 'Cool', rule: { by: 'hue', from: 150, to: 300 } },
  ] },
  { id: 'night-garden', title: 'Night garden', style: 'Illustration', under20: true, groups: [
    { name: 'Flowers', rule: { by: 'light', min: 0.3 } },
    { name: 'Night sky', rule: { by: 'light', max: 0.3 } },
  ] },
  { id: 'city-lights', title: 'City lights', style: 'Night scene', groups: [
    { name: 'Sky', rule: { by: 'area', from: 0, to: 0.3 } },
    { name: 'Buildings', rule: { by: 'area', from: 0.6, to: 1 } },
  ] },
  { id: 'paper-quilt', title: 'Paper quilt', style: 'Pattern', quick: true, under20: true, groups: [
    { name: 'Warm', rule: { by: 'hue', from: 0, to: 60 } },
    { name: 'Teal', rule: { by: 'hue', from: 150, to: 200 } },
  ] },
  { id: 'lemon-grove', title: 'Lemon grove', style: 'Illustration', under20: true, groups: [
    { name: 'Lemons', rule: { by: 'hue', from: 40, to: 70, minSat: 0.3 } },
    { name: 'Leaves', rule: { by: 'hue', from: 90, to: 160 } },
  ] },
  { id: 'tide-pools', title: 'Tide pools', style: 'Watercolor', groups: [
    { name: 'Pools', rule: { by: 'hue', from: 150, to: 200, minSat: 0.2 } },
    { name: 'Rocks', rule: { by: 'hue', from: 10, to: 50 } },
  ] },
];

export const DAILY = PUZZLES.find((p) => p.daily)!;

export function puzzleById(id: string | null | undefined): Puzzle {
  if (id && isUpload(id)) return { id, title: 'Your photo', style: 'Photo', groups: PHOTO_GROUPS };
  return PUZZLES.find((p) => p.id === id) ?? DAILY;
}

export const ME = { id: 'local-me', name: 'You' };
export const PARTNER = { id: 'local-partner', name: 'Sam' };

/** An unfinished room, so Home can show the Continue card. */
export const UNFINISHED = {
  code: 'KQ74HM',
  puzzleId: 'night-garden',
  done: 12,
  total: 24,
  partnerHere: true,
};

/** Piece counts and their grids/estimates (spec §3.2). */
export const PIECE_OPTIONS = [
  { count: 48, cols: 8, rows: 6, estimate: 'About 10 minutes together' },
  { count: 120, cols: 12, rows: 10, estimate: 'About 25 minutes' },
  { count: 300, cols: 20, rows: 15, estimate: 'About an hour' },
  { count: 500, cols: 25, rows: 20, estimate: 'A long evening' },
] as const;

export type PieceCount = (typeof PIECE_OPTIONS)[number]['count'];

export function pieceOption(count: number) {
  return PIECE_OPTIONS.find((o) => o.count === count) ?? PIECE_OPTIONS[1];
}

/** Rooms this browser created or joined, kept locally until Supabase exists. */
export interface MockRoom {
  code: string;
  puzzleId: string;
  host: boolean;
  count: PieceCount;
  rotate: boolean;
  edgesFirst: boolean;
}

const ROOMS_KEY = 'interlock:mock-rooms';

function readRooms(): Record<string, MockRoom> {
  try { return JSON.parse(localStorage.getItem(ROOMS_KEY) ?? '{}'); } catch { return {}; }
}

export function saveRoom(room: MockRoom) {
  const rooms = readRooms();
  rooms[room.code] = room;
  localStorage.setItem(ROOMS_KEY, JSON.stringify(rooms));
}

/** A room you created, or one you're joining as a guest (host's defaults). */
export function loadRoom(code: string): MockRoom {
  return readRooms()[code] ?? {
    code,
    puzzleId: code === UNFINISHED.code ? UNFINISHED.puzzleId : DAILY.id,
    host: false,
    count: 120,
    rotate: false,
    edgesFirst: true,
  };
}
