import type { Art } from './art';
import { cutPuzzle } from './cut';
import { boardSize, makeLayout, pile } from './layout';
import { PuzzleStore } from './store';

interface RoomShape { cols: number; rows: number; seed: number; rotation: boolean; edgesFirst: boolean }

/** Same art + same room → the same cut and table on every device. */
export function buildPuzzle(art: Art, room: RoomShape) {
  const size = boardSize(art.width / art.height);
  const cut = cutPuzzle(size.w, size.h, room.cols, room.rows, room.seed);
  return { cut, layout: makeLayout(cut) };
}

/** Where every piece starts: in a heap below the board, after the picture breaks. */
export function freshRecords(art: Art, room: RoomShape) {
  const { cut, layout } = buildPuzzle(art, room);
  return PuzzleStore.fresh(layout, pile(cut, layout, { seed: room.seed, rotate: room.rotation }));
}
