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
}

export const PUZZLES: Puzzle[] = [
  { id: 'harbour-dusk', title: 'Harbour at dusk', style: 'Watercolor', daily: true },
  { id: 'sunset-ridge', title: 'Sunset ridge', style: 'Gradient', quick: true },
  { id: 'stained-glass', title: 'Stained glass', style: 'Mosaic' },
  { id: 'night-garden', title: 'Night garden', style: 'Illustration', under20: true },
  { id: 'city-lights', title: 'City lights', style: 'Night scene' },
  { id: 'paper-quilt', title: 'Paper quilt', style: 'Pattern', quick: true, under20: true },
  { id: 'lemon-grove', title: 'Lemon grove', style: 'Illustration', under20: true },
  { id: 'tide-pools', title: 'Tide pools', style: 'Watercolor' },
];

export const DAILY = PUZZLES.find((p) => p.daily)!;

export function puzzleById(id: string | null | undefined): Puzzle {
  return PUZZLES.find((p) => p.id === id) ?? DAILY;
}

export const ME = { name: 'You' };
export const PARTNER = { name: 'Sam' };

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
