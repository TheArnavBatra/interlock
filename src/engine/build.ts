import type { Art } from './art';
import { cutPuzzle } from './cut';
import { boardSize, makeLayout, pile, spread } from './layout';
import { PuzzleStore } from './store';
import { mulberry32 } from '../lib/rng';

interface RoomShape { cols: number; rows: number; seed: number; rotation: boolean; edgesFirst: boolean; dailyEdition?: number | null }

/** Same art + same room → the same cut and table on every device. */
export function buildPuzzle(art: Art, room: RoomShape) {
  const size = boardSize(art.width / art.height);
  const cut = cutPuzzle(size.w, size.h, room.cols, room.rows, room.seed);
  return { cut, layout: makeLayout(cut) };
}

/**
 * Where every piece starts: in a heap below the board, after the picture breaks.
 * A Daily starts already spread around the board (no picture shown first), the
 * same for everyone since the seed comes from the edition.
 */
export function freshRecords(art: Art, room: RoomShape) {
  const { cut, layout } = buildPuzzle(art, room);
  if (room.dailyEdition) {
    const ids = cut.pieces.map((p) => p.idx);
    const spots = spread(cut, layout, ids, room.edgesFirst, mulberry32(room.seed));
    return PuzzleStore.fresh(layout, spots.sort((a, b) => a.idx - b.idx).map((s) => ({ ...s, rot: 0 })));
  }
  return PuzzleStore.fresh(layout, pile(cut, layout, { seed: room.seed, rotate: room.rotation }));
}

/** Columns and rows turned to match the picture: more columns for wide, more rows for tall. */
export function orientGrid(cols: number, rows: number, aspect: number) {
  const wide = Math.max(cols, rows), narrow = Math.min(cols, rows);
  return aspect < 1 ? { cols: narrow, rows: wide } : { cols: wide, rows: narrow };
}
