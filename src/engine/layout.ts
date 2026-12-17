import { mulberry32 } from '../lib/rng';
import type { Cut } from './cut';

/**
 * The shared table: the board in the middle with room for loose pieces on all
 * four sides. The ring around the board grows with the piece count so a spread
 * never has to stack pieces. Positions travel as 0–1 of the table, so every
 * device lines up.
 */
export const BOARD_W = 800;

export interface Layout {
  w: number;
  h: number;
  board: { x: number; y: number; w: number; h: number };
}

export function boardSize(aspect: number): { w: number; h: number } {
  return { w: BOARD_W, h: BOARD_W / aspect };
}

/** Space a piece needs on the table, including its tabs. */
const footprint = (cut: Cut) => ({ w: cut.cw + cut.pad * 2, h: cut.ch + cut.pad * 2 });

export function makeLayout(cut: Cut): Layout {
  const n = cut.pieces.length;
  const bw = cut.boardW, bh = cut.boardH;
  const f = footprint(cut);
  // Ring area ≈ 1.7× what the pieces cover, so a random spread has breathing room.
  const need = n * f.w * f.h * 1.7;
  // (bw + 2m)(bh + 2m) − bw·bh = need  →  4m² + 2m(bw + bh) − need = 0
  const m = Math.max((-(bw + bh) + Math.sqrt((bw + bh) ** 2 + 4 * need)) / 4, f.h * 1.6, 80);
  const margin = Math.ceil(m);
  return {
    w: bw + margin * 2,
    h: bh + margin * 2,
    board: { x: margin, y: margin, w: bw, h: bh },
  };
}

export interface PileOptions {
  seed: number;
  rotate: boolean;
}

/**
 * Where pieces land when the picture breaks: each one drops roughly straight down
 * from its spot in the picture into a heap below the board. Same seed → same heap.
 */
export function pile(cut: Cut, layout: Layout, opts: PileOptions) {
  const rng = mulberry32(opts.seed ^ 0x5bd1e995);
  const { board, w, h } = layout;
  const top = board.y + board.h + cut.pad + 8;
  const floor = h - cut.ch - cut.pad - 6;
  return cut.pieces.map((p) => {
    const x = board.x + p.col * cut.cw + (rng() - 0.5) * cut.cw * 1.6;
    // More pieces near the floor than at the top of the heap.
    const y = floor - (1 - Math.sqrt(rng())) * Math.max(0, floor - top);
    return {
      idx: p.idx,
      x: Math.min(w - cut.cw - cut.pad, Math.max(cut.pad, x)),
      y,
      rot: opts.rotate ? Math.floor(rng() * 4) : 0,
    };
  });
}

/**
 * Random spots all around the board for the given pieces, spaced so they don't
 * pile up. With `edgesFirst`, edge pieces take the spots nearest the board.
 */
export function spread(cut: Cut, layout: Layout, ids: number[], edgesFirst: boolean, rng: () => number = Math.random) {
  const { board, w, h } = layout;
  const f = footprint(cut);
  const gap = cut.pad + 10;
  const minX = cut.pad + 4, maxX = w - cut.cw - cut.pad - 4;
  const minY = cut.pad + 4, maxY = h - cut.ch - cut.pad - 4;
  const clear = (x: number, y: number) =>
    x + cut.cw + gap < board.x || x > board.x + board.w + gap || y + cut.ch + gap < board.y || y > board.y + board.h + gap;

  const ringArea = w * h - (board.w + gap * 2) * (board.h + gap * 2);
  let minDist = Math.sqrt(ringArea / Math.max(1, ids.length)) * 0.9;
  let spots: [number, number][] = [];
  // Dart throwing: accept a random spot if it keeps its distance; relax the distance until all fit.
  while (spots.length < ids.length) {
    spots = [];
    let misses = 0;
    while (spots.length < ids.length && misses < 4000) {
      const x = minX + rng() * (maxX - minX);
      const y = minY + rng() * (maxY - minY);
      const ok = clear(x, y) && spots.every(([sx, sy]) => Math.hypot((sx - x) / f.w, (sy - y) / f.h) * Math.min(f.w, f.h) >= minDist);
      if (ok) { spots.push([x, y]); misses = 0; } else misses++;
    }
    minDist *= 0.9;
  }

  const order = [...ids];
  if (edgesFirst) {
    const cx = board.x + board.w / 2, cy = board.y + board.h / 2;
    // Distance from the board's edge, roughly: how far outside its rectangle.
    const away = ([x, y]: [number, number]) =>
      Math.max(board.x - (x + cut.cw), x - (board.x + board.w), 0) + Math.max(board.y - (y + cut.ch), y - (board.y + board.h), 0) + Math.hypot(x - cx, y - cy) * 0.001;
    spots.sort((a, b) => away(a) - away(b));
    order.sort((a, b) => Number(!cut.pieces[a].isEdge) - Number(!cut.pieces[b].isEdge) || rng() - 0.5);
  }
  return order.map((idx, i) => ({ idx, x: spots[i][0], y: spots[i][1] }));
}
