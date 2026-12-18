import type { PuzzleStore } from '../engine/store';

export interface Hint {
  /** The loose piece to place. */
  idx: number;
  /** A placed piece it sits next to, and on which side of it: "Piece 7 goes left of piece 8". */
  next: { idx: number; side: 'left of' | 'right of' | 'above' | 'below' } | null;
  row: number;
  col: number;
}

/**
 * The Daily's hint: a loose piece that fits beside something already on the board
 * (corners, then edges, if nothing is placed yet). Lowest piece number first, so the
 * same table gives the same hint. Skips pieces in groups someone is holding.
 */
export function pickHint(store: PuzzleStore, busyGroups: Set<number> = new Set()): Hint | null {
  const { cols, rows } = store.cut;
  const loose = store.pieces.filter((p) => !p.placed && !busyGroups.has(p.group));
  if (!loose.length) return null;
  const at = (i: number) => ({ row: Math.floor(i / cols), col: i % cols });
  const placed = (i: number) => store.pieces[i]?.placed;
  for (const p of loose) {
    const { row, col } = at(p.idx);
    const sides = [
      [col + 1 < cols && placed(p.idx + 1), p.idx + 1, 'left of'],
      [col > 0 && placed(p.idx - 1), p.idx - 1, 'right of'],
      [row + 1 < rows && placed(p.idx + cols), p.idx + cols, 'above'],
      [row > 0 && placed(p.idx - cols), p.idx - cols, 'below'],
    ] as const;
    const hit = sides.find((s) => s[0]);
    if (hit) return { idx: p.idx, next: { idx: hit[1], side: hit[2] }, row, col };
  }
  const corner = (i: number) => { const { row, col } = at(i); return (row === 0 || row === rows - 1) && (col === 0 || col === cols - 1); };
  const edge = (i: number) => { const { row, col } = at(i); return row === 0 || row === rows - 1 || col === 0 || col === cols - 1; };
  const p = loose.find((q) => corner(q.idx)) ?? loose.find((q) => edge(q.idx)) ?? loose[0];
  return { idx: p.idx, next: null, ...at(p.idx) };
}

/** What a screen reader hears. Rows and columns count from 1, like the piece numbers. */
export function hintText(h: Hint): string {
  const where = `row ${h.row + 1}, column ${h.col + 1}`;
  return h.next
    ? `Hint: piece ${h.idx + 1} goes ${h.next.side} piece ${h.next.idx + 1}, in ${where}.`
    : `Hint: start with piece ${h.idx + 1}. It goes in ${where}.`;
}
