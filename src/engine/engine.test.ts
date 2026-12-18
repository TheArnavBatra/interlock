import { describe, expect, it } from 'vitest';
import { cutPuzzle } from './cut';
import { makeLayout } from './layout';
import { PuzzleStore } from './store';
import { orientGrid } from './build';
import { fullCrop } from '../ui/Cropper';

/** A store with every piece loose, in a row below the board. */
function looseStore(cols: number, rows: number, w = 800, h = 600, seed = 7) {
  const cut = cutPuzzle(w, h, cols, rows, seed);
  const layout = makeLayout(cut);
  const start = cut.pieces.map((p) => ({ idx: p.idx, x: 10 + (p.idx % 20) * 5, y: layout.h - cut.ch - 10, rot: 0 }));
  return new PuzzleStore(cut, layout, PuzzleStore.fresh(layout, start));
}

describe('keyboard placement', () => {
  it('puts every piece of a turned group in its own slot', () => {
    const s = looseStore(4, 3);
    const [a, b] = [s.pieces[0], s.pieces[1]];
    // Join pieces 0 and 1 side by side, away from the board.
    a.x = 20; a.y = 20; b.x = 20 + s.cut.cw; b.y = 20; b.group = 0;
    s.rotate(0);
    expect(a.rot).toBe(1);

    s.assistPlace(0, 'me');

    for (const p of [a, b]) {
      const [tx, ty] = s.target(p.idx);
      expect(p.x).toBeCloseTo(tx);
      expect(p.y).toBeCloseTo(ty);
      expect(p.rot).toBe(0);
      expect(p.placed).toBe(true);
    }
  });

  it('never counts a win with two pieces in one slot', () => {
    const s = looseStore(4, 3);
    s.pieces[1].x = s.pieces[0].x + s.cut.cw; s.pieces[1].y = s.pieces[0].y; s.pieces[1].group = 0;
    for (let turn = 0; turn < 4; turn++) {
      s.rotate(0);
      s.assistPlace(0, 'me');
      if (s.pieces[0].placed) break;
    }
    for (const p of s.pieces) if (!p.placed) s.assistPlace(p.idx, 'me');
    expect(s.isComplete()).toBe(true);
    const spots = new Set(s.pieces.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`));
    expect(spots.size).toBe(s.pieces.length);
  });
});

describe('saving', () => {
  /** Rows saved placing every piece of a 500-piece puzzle one by one, in this order. */
  function rowsFor(order: (n: number) => number[]) {
    const s = looseStore(25, 20);
    let rows = 0;
    for (const i of order(s.pieces.length)) {
      const p = s.pieces[i];
      if (p.placed) continue;
      const [tx, ty] = s.target(i);
      rows += s.drop(p.group, tx - p.x, ty - p.y, 'me', 0.3).changed.length;
    }
    expect(s.isComplete()).toBe(true);
    return rows;
  }
  const range = (n: number) => [...Array(n).keys()];

  it.each([
    ['in order', range],
    ['in reverse', (n: number) => range(n).reverse()],
    ['shuffled', (n: number) => {
      let seed = 3;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      const a = range(n);
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      return a;
    }],
  ])('saves about one row per piece, not the whole finished area (%s)', (_, order) => {
    // Was 125,250 placing in reverse: every join re-saved the whole finished area.
    // A shuffled order still renames some patches as they meet (about 2 rows a piece).
    expect(rowsFor(order)).toBeLessThan(500 * 2.5);
  });
});

describe('piece shapes', () => {
  /** How far a piece's outline reaches past its cell, at most. */
  function reach(d: string, cw: number, ch: number) {
    const n = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
    let out = 0;
    for (let i = 0; i < n.length; i += 2) {
      const [x, y] = [n[i], n[i + 1]];
      out = Math.max(out, -x, x - cw, -y, y - ch);
    }
    return out;
  }

  it.each([
    ['tall photo, wide grid', 12, 10],
    ['tall photo, turned grid', 10, 12],
  ])('tabs stay shallow enough not to cross: %s', (_, cols, rows) => {
    const cut = cutPuzzle(800, (800 * 1920) / 1080, cols, rows, 123);
    const short = Math.min(cut.cw, cut.ch);
    for (const p of cut.pieces) {
      // Two tabs meeting inside a piece from opposite sides each reach under half of it.
      expect(reach(p.d, cut.cw, cut.ch)).toBeLessThan(short * 0.45);
    }
  });

  it('turns the grid to match the picture', () => {
    expect(orientGrid(12, 10, 1080 / 1920)).toEqual({ cols: 10, rows: 12 });
    expect(orientGrid(12, 10, 4 / 3)).toEqual({ cols: 12, rows: 10 });
    expect(orientGrid(10, 12, 4 / 3)).toEqual({ cols: 12, rows: 10 });
  });
});

describe('photo crop', () => {
  it('keeps the whole photo up to 2:1', () => {
    expect(fullCrop(1000, 2000)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(fullCrop(2000, 1000)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('trims a photo just past 2:1 by a sliver, not to a strip', () => {
    expect(fullCrop(1000, 2001).h).toBeCloseTo(2000 / 2001);
    expect(fullCrop(2001, 1000).w).toBeCloseTo(2000 / 2001);
    expect(fullCrop(1000, 4000).h).toBeCloseTo(0.5);
  });
});
