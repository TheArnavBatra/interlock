import { mulberry32, shuffle } from '../lib/rng';
import type { Cut } from './cut';

/**
 * The shared table (decided with the user): one tall-ish table on every device.
 * The board spans 80% of the table width near the top; loose pieces sit beside it
 * and below it, never on it. Positions travel as 0–1 of the table, so every
 * device lines up.
 */
export const TABLE_W = 1000;
export const BOARD_W = 800;
const BOARD_X = (TABLE_W - BOARD_W) / 2;
const BOARD_Y = 70;
const GAP = 36; // between the board's dashed outline and the first loose row
const MARGIN = 24;

export interface Layout {
  w: number;
  h: number;
  board: { x: number; y: number; w: number; h: number };
  /** Cell top-left of each loose slot, nearest the board first. */
  slots: [number, number][];
}

export function boardSize(aspect: number): { w: number; h: number } {
  return { w: BOARD_W, h: BOARD_W / aspect };
}

export function makeLayout(cut: Cut): Layout {
  const n = cut.pieces.length;
  const { cw, ch, pad } = cut;
  const boxW = cw + 2 * pad, boxH = ch + 2 * pad;
  const sx = boxW * 1.04, sy = boxH * 1.04;
  const board = { x: BOARD_X, y: BOARD_Y, w: cut.boardW, h: cut.boardH };
  const slots: [number, number][] = [];

  // Beside the board, if a piece fits in the side strip.
  const sideW = BOARD_X - 6;
  if (boxW <= sideW) {
    const perSide = Math.floor(sideW / sx);
    for (let y = board.y; y + boxH <= board.y + board.h + pad && slots.length < n; y += sy) {
      for (let k = 0; k < perSide; k++) {
        slots.push([BOARD_X - 6 - sx * (k + 1) + pad + (sx - boxW) / 2, y + pad]);
        slots.push([BOARD_X + board.w + 6 + sx * k + pad + (sx - boxW) / 2, y + pad]);
      }
    }
  }

  // Rows under the board, as many as it takes.
  const perRow = Math.max(1, Math.floor((TABLE_W - 2 * MARGIN) / sx));
  const rowX = (TABLE_W - perRow * sx) / 2;
  let y = board.y + board.h + GAP;
  while (slots.length < n) {
    for (let k = 0; k < perRow && slots.length < n; k++) slots.push([rowX + k * sx + pad, y + pad]);
    y += sy;
  }
  slots.length = n;
  const bottom = Math.max(...slots.map((s) => s[1] + ch + pad));
  return { w: TABLE_W, h: Math.ceil(bottom + MARGIN), board, slots };
}

export interface ScatterOptions {
  seed: number;
  rotate: boolean;
  edgesFirst: boolean;
}

/** Initial loose positions (cell top-left, table units) and rotations for every piece. */
export function scatter(cut: Cut, layout: Layout, opts: ScatterOptions) {
  const rng = mulberry32(opts.seed ^ 0x5bd1e995);
  const ids = shuffle([...Array(cut.pieces.length).keys()], rng);
  if (opts.edgesFirst) ids.sort((a, b) => Number(!cut.pieces[a].isEdge) - Number(!cut.pieces[b].isEdge));
  const jitter = () => (rng() - 0.5) * 0.08;
  return ids.map((idx, i) => {
    const [x, y] = layout.slots[i];
    return {
      idx,
      x: x + jitter() * cut.cw,
      y: y + jitter() * cut.ch,
      rot: opts.rotate ? Math.floor(rng() * 4) : 0,
    };
  });
}
