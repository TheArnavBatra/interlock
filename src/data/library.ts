import { PHOTO_GROUPS, type ColorGroup } from '../engine/filters';
import { isUpload } from '../engine/art';
import { editionOfId } from '../lib/daily';

/** The built-in puzzle library and piece-count options. */
export interface Puzzle {
  id: string;        // gallery picture id
  title: string;
  style: string;
  /** Simpler pictures, listed under Quick and started at 48 pieces from there. */
  quick?: boolean;
  /** "Show pieces" groups after All and Edges. */
  groups: ColorGroup[];
  /** Set on the stand-in for an id this version doesn't know. */
  missing?: boolean;
  /** A Daily edition: its title is "Daily #42" so it doesn't give the picture away. */
  edition?: number;
}

export const PUZZLES: Puzzle[] = [
  { id: 'harbour-dusk', title: 'Harbour at dusk', style: 'Watercolor', groups: [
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
  { id: 'night-garden', title: 'Night garden', style: 'Illustration', quick: true, groups: [
    { name: 'Flowers', rule: { by: 'light', min: 0.3 } },
    { name: 'Night sky', rule: { by: 'light', max: 0.3 } },
  ] },
  { id: 'city-lights', title: 'City lights', style: 'Night scene', groups: [
    { name: 'Sky', rule: { by: 'area', from: 0, to: 0.3 } },
    { name: 'Buildings', rule: { by: 'area', from: 0.6, to: 1 } },
  ] },
  { id: 'paper-quilt', title: 'Paper quilt', style: 'Pattern', quick: true, groups: [
    { name: 'Warm', rule: { by: 'hue', from: 0, to: 60 } },
    { name: 'Teal', rule: { by: 'hue', from: 150, to: 200 } },
  ] },
  { id: 'lemon-grove', title: 'Lemon grove', style: 'Illustration', quick: true, groups: [
    { name: 'Lemons', rule: { by: 'hue', from: 40, to: 70, minSat: 0.3 } },
    { name: 'Leaves', rule: { by: 'hue', from: 90, to: 160 } },
  ] },
  { id: 'tide-pools', title: 'Tide pools', style: 'Watercolor', groups: [
    { name: 'Pools', rule: { by: 'hue', from: 150, to: 200, minSat: 0.2 } },
    { name: 'Rocks', rule: { by: 'hue', from: 10, to: 50 } },
  ] },
];

/**
 * Today's puzzle: the library takes turns, one a day, changing at midnight UTC so
 * partners in different time zones see the same one.
 */
export function dailyPuzzle(now = new Date()): Puzzle {
  const day = Math.floor(now.getTime() / 86_400_000);
  return PUZZLES[day % PUZZLES.length];
}

/** Names of uploaded photos seen so far (see usePuzzle in net/photos.ts). */
const photoTitles = new Map<string, string>();
export const setPhotoTitle = (id: string, title: string) => { photoTitles.set(id, title); };
export const hasPhotoTitle = (id: string) => photoTitles.has(id);

/**
 * The puzzle for an id. An id this version doesn't know (a newer app's picture, a
 * damaged record) gets a stand-in that says so, never another puzzle's picture.
 */
export function puzzleById(id: string | null | undefined): Puzzle {
  if (id && isUpload(id)) return { id, title: photoTitles.get(id) ?? 'Your photo', style: 'Photo', groups: PHOTO_GROUPS };
  const edition = id ? editionOfId(id) : null;
  if (edition) return { id: id!, title: `Daily #${edition}`, style: 'Daily', groups: PHOTO_GROUPS, edition };
  return PUZZLES.find((p) => p.id === id) ?? { id: id ?? '', title: 'Puzzle not available', style: 'Unavailable', groups: [], missing: true };
}

/** Piece counts and their grids/estimates (spec §3.2). */
export const PIECE_OPTIONS = [
  { count: 48, cols: 8, rows: 6, estimate: 'About 10 minutes' },
  { count: 120, cols: 12, rows: 10, estimate: 'About 25 minutes' },
  { count: 300, cols: 20, rows: 15, estimate: 'About an hour' },
  { count: 500, cols: 25, rows: 20, estimate: 'A long evening' },
] as const;

export type PieceCount = (typeof PIECE_OPTIONS)[number]['count'];

export function pieceOption(count: number) {
  return PIECE_OPTIONS.find((o) => o.count === count) ?? PIECE_OPTIONS[1];
}
