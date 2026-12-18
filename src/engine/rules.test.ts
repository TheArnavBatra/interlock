import { describe, expect, it } from 'vitest';
import { cutPuzzle } from './cut';
import { makeLayout, pile, spread } from './layout';
import { PuzzleStore, type PieceRecord } from './store';
import { orientGrid } from './build';
import { inGroup, PHOTO_GROUPS } from './filters';
import { mulberry32 } from '../lib/rng';
import { SNAP_TOLERANCE } from '../settings';

const TOL = SNAP_TOLERANCE.normal;

/** A store with every piece loose and apart, in a row along the top of the table. */
function store(cols = 4, rows = 3, seed = 7, w = 800, h = 600) {
  const cut = cutPuzzle(w, h, cols, rows, seed);
  const layout = makeLayout(cut);
  const start = cut.pieces.map((p) => ({ idx: p.idx, x: 4 + (p.idx % 40) * 3, y: 4, rot: 0 }));
  const s = new PuzzleStore(cut, layout, PuzzleStore.fresh(layout, start));
  // Scatter them apart, on the table, so nothing starts next to its neighbour.
  const perRow = Math.max(1, Math.floor((layout.w - cut.cw) / (cut.cw * 1.5)));
  s.pieces.forEach((p, i) => {
    p.x = (i % perRow) * cut.cw * 1.5;
    p.y = Math.min(layout.h - cut.ch, Math.floor(i / perRow) * cut.ch * 1.5);
  });
  return s;
}

/** Put a piece exactly at an offset from where it belongs next to another. */
function besideRight(s: PuzzleStore, left: number, right: number, ox = 0, oy = 0) {
  s.pieces[right].x = s.pieces[left].x + s.cut.cw + ox;
  s.pieces[right].y = s.pieces[left].y + oy;
}

describe('cutting', () => {
  it('is the same on every device for the same seed', () => {
    const a = cutPuzzle(800, 600, 8, 6, 42), b = cutPuzzle(800, 600, 8, 6, 42);
    expect(a.pieces.map((p) => p.d)).toEqual(b.pieces.map((p) => p.d));
  });

  it('changes with the seed', () => {
    const a = cutPuzzle(800, 600, 8, 6, 1), b = cutPuzzle(800, 600, 8, 6, 2);
    expect(a.pieces.map((p) => p.d)).not.toEqual(b.pieces.map((p) => p.d));
  });

  it.each([[8, 6], [12, 10], [20, 15], [25, 20], [1, 1], [1, 5], [5, 1], [2, 2]])('cuts a %ix%i grid into closed pieces', (cols, rows) => {
    const c = cutPuzzle(800, 600, cols, rows, 3);
    expect(c.pieces).toHaveLength(cols * rows);
    c.pieces.forEach((p, i) => {
      expect(p.idx).toBe(i);
      expect(p.row * cols + p.col).toBe(i);
      expect(p.d.startsWith('M0 0')).toBe(true);
      expect(p.d.endsWith('Z')).toBe(true);
      expect(p.d).not.toMatch(/NaN|Infinity/);
    });
  });

  it('marks exactly the border pieces as edges', () => {
    const c = cutPuzzle(800, 600, 8, 6, 3);
    expect(c.pieces.filter((p) => p.isEdge)).toHaveLength(2 * 8 + 2 * 6 - 4);
    expect(c.pieces.every((p) => p.isEdge === (p.row === 0 || p.col === 0 || p.row === 5 || p.col === 7))).toBe(true);
  });

  it('a single row or column is all edges', () => {
    expect(cutPuzzle(800, 600, 6, 1, 3).pieces.every((p) => p.isEdge)).toBe(true);
    expect(cutPuzzle(800, 600, 1, 6, 3).pieces.every((p) => p.isEdge)).toBe(true);
  });

  it('gives straight sides on the outside and tabs inside', () => {
    const c = cutPuzzle(800, 600, 3, 3, 3);
    expect(c.pieces[4].d.match(/C/g)?.length).toBeGreaterThanOrEqual(16); // 4 sides × 4 curves
    expect(cutPuzzle(800, 600, 1, 1, 3).pieces[0].d).not.toContain('C');
  });

  it('sizes cells from the board', () => {
    const c = cutPuzzle(800, 600, 8, 6, 1);
    expect(c.cw).toBe(100);
    expect(c.ch).toBe(100);
    expect(c.pad).toBeGreaterThan(0);
  });
});

describe('the table', () => {
  it.each([[8, 6], [12, 10], [20, 15], [25, 20]])('fits the board in the middle of a %ix%i table', (cols, rows) => {
    const cut = cutPuzzle(800, 600, cols, rows, 1);
    const l = makeLayout(cut);
    expect(l.board.x).toBe(l.board.y);
    expect(l.w).toBe(l.board.w + l.board.x * 2);
    expect(l.h).toBe(l.board.h + l.board.y * 2);
    expect(l.board.x).toBeGreaterThanOrEqual(80);
  });

  it('grows the ring with the piece count', () => {
    const small = makeLayout(cutPuzzle(800, 600, 8, 6, 1));
    const big = makeLayout(cutPuzzle(800, 600, 25, 20, 1));
    // Area left for loose pieces, in piece-sized cells: enough for every piece.
    for (const [cols, rows, l] of [[8, 6, small], [25, 20, big]] as const) {
      const cut = cutPuzzle(800, 600, cols, rows, 1);
      const ring = l.w * l.h - l.board.w * l.board.h;
      expect(ring).toBeGreaterThan(cols * rows * (cut.cw + 2 * cut.pad) * (cut.ch + 2 * cut.pad));
    }
  });

  it('drops the starting pile below the board, inside the table, the same every time', () => {
    const cut = cutPuzzle(800, 600, 12, 10, 9);
    const l = makeLayout(cut);
    const a = pile(cut, l, { seed: 9, rotate: false });
    expect(pile(cut, l, { seed: 9, rotate: false })).toEqual(a);
    for (const p of a) {
      expect(p.y).toBeGreaterThan(l.board.y + l.board.h);
      expect(p.y + cut.ch).toBeLessThanOrEqual(l.h);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x + cut.cw).toBeLessThanOrEqual(l.w);
      expect(p.rot).toBe(0);
    }
  });

  it('turns pile pieces only when rotation is on', () => {
    const cut = cutPuzzle(800, 600, 12, 10, 9);
    const rots = pile(cut, makeLayout(cut), { seed: 9, rotate: true }).map((p) => p.rot);
    expect(rots.every((r) => r >= 0 && r <= 3)).toBe(true);
    expect(new Set(rots).size).toBeGreaterThan(1);
  });

  it.each([48, 120, 300, 500])('spreads %i pieces off the board, on the table, apart', (n) => {
    const [cols, rows] = ({ 48: [8, 6], 120: [12, 10], 300: [20, 15], 500: [25, 20] } as Record<number, number[]>)[n];
    const cut = cutPuzzle(800, 600, cols, rows, 4);
    const l = makeLayout(cut);
    const ids = cut.pieces.map((p) => p.idx);
    const spots = spread(cut, l, ids, false, mulberry32(5));
    expect(spots.map((s) => s.idx).sort((a, b) => a - b)).toEqual(ids);
    for (const s of spots) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.x + cut.cw).toBeLessThanOrEqual(l.w);
      expect(s.y + cut.ch).toBeLessThanOrEqual(l.h);
      const overBoard = s.x + cut.cw > l.board.x && s.x < l.board.x + l.board.w && s.y + cut.ch > l.board.y && s.y < l.board.y + l.board.h;
      expect(overBoard).toBe(false);
    }
    // No two pieces land on the same spot.
    expect(new Set(spots.map((s) => `${Math.round(s.x)},${Math.round(s.y)}`)).size).toBe(spots.length);
  });

  it('puts edge pieces nearest the board with "edges first"', () => {
    const cut = cutPuzzle(800, 600, 12, 10, 4);
    const l = makeLayout(cut);
    const spots = spread(cut, l, cut.pieces.map((p) => p.idx), true, mulberry32(8));
    const away = (s: { x: number; y: number }) =>
      Math.max(l.board.x - (s.x + cut.cw), s.x - (l.board.x + l.board.w), 0) + Math.max(l.board.y - (s.y + cut.ch), s.y - (l.board.y + l.board.h), 0);
    const avg = (edge: boolean) => {
      const xs = spots.filter((s) => cut.pieces[s.idx].isEdge === edge).map(away);
      return xs.reduce((a, b) => a + b, 0) / xs.length;
    };
    expect(avg(true)).toBeLessThan(avg(false));
  });

  it('spreads an empty list and a single piece', () => {
    const cut = cutPuzzle(800, 600, 4, 3, 4);
    const l = makeLayout(cut);
    expect(spread(cut, l, [], false)).toEqual([]);
    expect(spread(cut, l, [5], true)).toHaveLength(1);
  });
});

describe('joining pieces', () => {
  it('joins neighbours dropped close together and lines them up exactly', () => {
    const s = store();
    besideRight(s, 0, 1, 6, -5);
    const r = s.drop(1, 0, 0, 'me', TOL);
    expect(r.snapped).toBe(true);
    expect(s.pieces[0].group).toBe(s.pieces[1].group);
    expect(s.pieces[1].x).toBeCloseTo(s.pieces[0].x + s.cut.cw);
    expect(s.pieces[1].y).toBeCloseTo(s.pieces[0].y);
  });

  it('joins from every side', () => {
    const s = store(3, 3);
    const c = s.pieces[4];
    c.x = 300; c.y = 300;
    const at = (i: number, dx: number, dy: number) => { s.pieces[i].x = c.x + dx * s.cut.cw + 3; s.pieces[i].y = c.y + dy * s.cut.ch - 3; s.drop(i, 0, 0, 'me', TOL); };
    at(1, 0, -1); at(3, -1, 0); at(5, 1, 0); at(7, 0, 1);
    expect(new Set([1, 3, 4, 5, 7].map((i) => s.pieces[i].group)).size).toBe(1);
  });

  it("doesn't join pieces that aren't neighbours", () => {
    const s = store();
    besideRight(s, 0, 2); // 2 belongs two to the right of 0
    expect(s.drop(2, 0, 0, 'me', TOL).snapped).toBe(false);
    expect(s.pieces[2].group).toBe(2);
  });

  it("doesn't join a neighbour on the wrong side", () => {
    const s = store();
    s.pieces[1].x = s.pieces[0].x - s.cut.cw; s.pieces[1].y = s.pieces[0].y; // 1 to the left of 0
    expect(s.drop(1, 0, 0, 'me', TOL).snapped).toBe(false);
  });

  it('respects the snap distance setting', () => {
    for (const [tol, off, joins] of [[SNAP_TOLERANCE.gentle, 0.25, false], [SNAP_TOLERANCE.strong, 0.25, true], [TOL, 0.2, true], [TOL, 0.35, false]] as const) {
      const s = store();
      besideRight(s, 0, 1, off * s.cut.cw, 0);
      expect(s.drop(1, 0, 0, 'me', tol).snapped).toBe(joins);
    }
  });

  it("doesn't join turned pieces", () => {
    const s = store();
    besideRight(s, 0, 1);
    s.pieces[1].rot = 2;
    expect(s.drop(1, 0, 0, 'me', TOL).snapped).toBe(false);
    s.pieces[1].rot = 0; s.pieces[0].rot = 1;
    expect(s.drop(1, 0, 0, 'me', TOL).snapped).toBe(false);
  });

  it('chains joins: a piece that bridges two groups joins both', () => {
    const s = store();
    s.pieces[0].x = 300; s.pieces[0].y = 300;
    s.pieces[2].x = 300 + 2 * s.cut.cw; s.pieces[2].y = 300;
    besideRight(s, 0, 1, 2, 2);
    s.drop(1, 0, 0, 'me', TOL);
    expect(s.pieces[0].group).toBe(s.pieces[1].group);
    expect(s.pieces[2].group).toBe(s.pieces[1].group);
  });

  it('keeps the bigger group\'s id so a join saves only the smaller side', () => {
    const s = store(5, 1);
    s.pieces.forEach((p, i) => { p.x = 20 + i * s.cut.cw; p.y = 20; });
    s.pieces[4].x += 100; // apart from the rest
    s.drop(1, 0, 0, 'me', TOL); // 0..3 join in a chain
    expect(new Set([0, 1, 2, 3].map((i) => s.pieces[i].group)).size).toBe(1);
    s.pieces[4].x -= 96;
    const big = s.pieces[0].group;
    s.pieces[4].x += 4;
    const r = s.drop(4, 0, 0, 'me', TOL);
    expect(s.pieces[4].group).toBe(big);
    expect(r.changed).toEqual([4]);
  });

  it('moves a whole group together', () => {
    const s = store();
    besideRight(s, 0, 1); s.drop(1, 0, 0, 'me', TOL);
    const g = s.pieces[0].group;
    const [x0, x1] = [s.pieces[0].x, s.pieces[1].x];
    s.moveGroup(g, 30, 40);
    expect(s.pieces[0].x).toBe(x0 + 30);
    expect(s.pieces[1].x).toBe(x1 + 30);
  });

  it('keeps a dragged group on the table', () => {
    const s = store();
    s.pieces[0].x = 100; s.pieces[0].y = 100;
    const { dx, dy } = s.moveGroup(0, -1e6, 1e6);
    expect(s.pieces[0].x).toBe(0);
    expect(s.pieces[0].y).toBe(s.layout.h - s.cut.ch);
    expect(dx).toBeLessThan(0); expect(dy).toBeGreaterThan(0);
  });
});

describe('placing pieces', () => {
  it('locks a piece dropped near its slot into it and credits the player', () => {
    const s = store();
    const [tx, ty] = s.target(5);
    s.pieces[5].x = tx + 7; s.pieces[5].y = ty - 9;
    const r = s.drop(5, 0, 0, 'tess', TOL);
    expect(r.placed).toEqual([5]);
    expect(s.pieces[5]).toMatchObject({ x: tx, y: ty, placed: true, placedBy: 'tess' });
    expect(s.pieces[5].placedAt).toBeTypeOf('number');
  });

  it("doesn't place a piece in another piece's slot", () => {
    const s = store();
    const [tx, ty] = s.target(6);
    s.pieces[5].x = tx; s.pieces[5].y = ty;
    expect(s.drop(5, 0, 0, 'me', TOL).placed).toEqual([]);
    expect(s.pieces[5].placed).toBe(false);
  });

  it("doesn't place a turned piece", () => {
    const s = store();
    const [tx, ty] = s.target(5);
    Object.assign(s.pieces[5], { x: tx, y: ty, rot: 1 });
    expect(s.drop(5, 0, 0, 'me', TOL).placed).toEqual([]);
  });

  it('places a whole group when any of its pieces reaches its slot', () => {
    const s = store();
    besideRight(s, 0, 1); s.drop(1, 0, 0, 'me', TOL);
    const [tx, ty] = s.target(0);
    s.moveGroup(s.pieces[0].group, tx - s.pieces[0].x + 5, ty - s.pieces[0].y + 5);
    const r = s.drop(s.pieces[0].group, 0, 0, 'sam', TOL);
    expect(r.placed.sort()).toEqual([0, 1]);
    expect(s.pieces[1].placedBy).toBe('sam');
  });

  it('a loose piece that joins a placed one becomes placed in its slot', () => {
    const s = store();
    const [tx, ty] = s.target(0);
    s.pieces[0].x = tx; s.pieces[0].y = ty; s.drop(0, 0, 0, 'me', TOL);
    besideRight(s, 0, 1, 5, 5);
    const r = s.drop(1, 0, 0, 'sam', TOL);
    expect(r.placed).toEqual([1]);
    const [ux, uy] = s.target(1);
    expect(s.pieces[1].x).toBeCloseTo(ux);
    expect(s.pieces[1].y).toBeCloseTo(uy);
  });

  it('never moves placed pieces when a loose one joins them', () => {
    const s = store();
    const [tx, ty] = s.target(1);
    s.pieces[1].x = tx; s.pieces[1].y = ty; s.drop(1, 0, 0, 'me', TOL);
    s.pieces[0].x = tx - s.cut.cw + 8; s.pieces[0].y = ty + 8;
    s.drop(0, 0, 0, 'me', TOL);
    expect(s.pieces[1].x).toBe(tx);
    expect(s.pieces[1].y).toBe(ty);
  });

  it('keyboard placement sends a piece straight to its slot', () => {
    const s = store();
    const r = s.assistPlace(7, 'me');
    expect(r.placed).toContain(7);
    expect(r.changed).toContain(7);
    expect(s.pieces[7].placed).toBe(true);
  });

  it('counts a win only when every piece is placed', () => {
    const s = store(3, 2);
    for (let i = 0; i < 5; i++) s.assistPlace(i, 'me');
    expect(s.isComplete()).toBe(false);
    expect(s.placedCount()).toBe(5);
    s.assistPlace(5, 'me');
    expect(s.isComplete()).toBe(true);
    expect(new Set(s.pieces.map((p) => `${p.x},${p.y}`)).size).toBe(6);
  });

  it('finishes from any order of play', () => {
    for (const seed of [1, 2, 3]) {
      const s = store(6, 5, seed);
      const rng = mulberry32(seed);
      const ids = s.pieces.map((p) => p.idx).sort(() => rng() - 0.5);
      for (const i of ids) {
        if (s.pieces[i].placed) continue;
        const [tx, ty] = s.target(i);
        const g = s.pieces[i].group;
        s.moveGroup(g, tx - s.pieces[i].x + 3, ty - s.pieces[i].y - 3);
        s.drop(g, 0, 0, 'me', TOL);
      }
      expect(s.isComplete()).toBe(true);
    }
  });
});

describe('turning pieces', () => {
  it('turns a quarter at a time and comes back after four', () => {
    const s = store();
    const { x, y } = s.pieces[3];
    for (let k = 1; k <= 4; k++) { s.rotate(3); expect(s.pieces[3].rot).toBe(k % 4); }
    expect(s.pieces[3].x).toBeCloseTo(x);
    expect(s.pieces[3].y).toBeCloseTo(y);
  });

  it('turns a group around its middle', () => {
    const s = store();
    s.pieces[0].x = 300; s.pieces[0].y = 300;
    besideRight(s, 0, 1); s.drop(1, 0, 0, 'me', TOL);
    s.rotate(s.pieces[0].group);
    // Turned clockwise, 1 now sits below 0.
    expect(s.pieces[1].x).toBeCloseTo(s.pieces[0].x);
    expect(s.pieces[1].y).toBeCloseTo(s.pieces[0].y + s.cut.cw);
  });

  it("won't turn placed pieces", () => {
    const s = store();
    s.assistPlace(2, 'me');
    expect(s.rotate(s.pieces[2].group)).toEqual([]);
    expect(s.pieces[2].rot).toBe(0);
  });

  it('keeps a turned piece on the table', () => {
    const s = store();
    s.pieces[0].x = 0; s.pieces[0].y = 0;
    besideRight(s, 0, 1); s.drop(1, 0, 0, 'me', TOL);
    s.rotate(s.pieces[0].group);
    for (const p of [s.pieces[0], s.pieces[1]]) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('spreading and syncing', () => {
  it('spreads only single loose pieces', () => {
    const s = store();
    besideRight(s, 0, 1); s.drop(1, 0, 0, 'me', TOL);
    s.assistPlace(5, 'me');
    expect(s.singles()).not.toContain(0);
    expect(s.singles()).not.toContain(5);
    const moved = s.moveTo([{ idx: 0, x: 1, y: 1 }, { idx: 5, x: 1, y: 1 }, { idx: 7, x: 11, y: 12 }]);
    expect(moved).toEqual([7]);
    expect(s.pieces[7]).toMatchObject({ x: 11, y: 12 });
  });

  it('saves positions as 0–1 of the table and reads them back the same', () => {
    const s = store();
    for (const r of s.records()) {
      expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x).toBeLessThanOrEqual(1);
      expect(r.y).toBeGreaterThanOrEqual(0); expect(r.y).toBeLessThanOrEqual(1);
    }
    const copy = new PuzzleStore(s.cut, s.layout, s.records());
    copy.pieces.forEach((p, i) => { expect(p.x).toBeCloseTo(s.pieces[i].x); expect(p.y).toBeCloseTo(s.pieces[i].y); });
  });

  it('loads records in any order', () => {
    const s = store();
    const shuffled = s.records().reverse();
    const copy = new PuzzleStore(s.cut, s.layout, shuffled);
    expect(copy.pieces.map((p) => p.idx)).toEqual(s.pieces.map((p) => p.idx));
  });

  it("applies a partner's move, join and placement", () => {
    const a = store(), b = new PuzzleStore(store().cut, store().layout, store().records());
    besideRight(a, 0, 1);
    const r = a.drop(1, 0, 0, 'tess', TOL);
    a.assistPlace(9, 'tess');
    b.apply([...r.changed, 9].map((i) => a.record(i)));
    expect(b.pieces[1].group).toBe(b.pieces[0].group);
    expect(b.pieces[9]).toMatchObject({ placed: true, placedBy: 'tess' });
    expect(b.pieces[1].x).toBeCloseTo(a.pieces[1].x);
  });

  it('keeps the stacking order to groups that still exist after an update', () => {
    const s = store();
    const rec: PieceRecord = { ...s.record(1), group: 0 };
    s.apply([rec]);
    expect(s.order).not.toContain(1);
    expect(new Set(s.order).size).toBe(s.order.length);
  });

  it('brings a picked-up group to the top', () => {
    const s = store();
    s.bringToFront(3);
    expect(s.order[s.order.length - 1]).toBe(3);
    expect(s.order.filter((g) => g === 3)).toHaveLength(1);
  });

  it('tells the screen when anything changes', () => {
    const s = store();
    let n = 0;
    const off = s.subscribe(() => n++);
    s.bringToFront(1); s.rotate(2); s.drop(3, 5, 5, 'me', TOL); s.apply([]); s.moveTo([]);
    expect(n).toBe(5);
    off(); s.bringToFront(2);
    expect(n).toBe(5);
    expect(s.getVersion()).toBe(6);
  });

  it('reports a plain move (no join) as a change of the moved pieces only', () => {
    const s = store();
    const r = s.drop(4, 10, 10, 'me', TOL);
    expect(r).toMatchObject({ snapped: false, changed: [4], placed: [], group: 4 });
  });

  it('ignores a drop or a turn on a group that no longer exists', () => {
    const s = store();
    besideRight(s, 0, 1); s.drop(1, 0, 0, 'me', TOL); // group 1 is gone
    const gone = s.pieces[0].group === 0 ? 1 : 0;
    expect(s.drop(gone, 10, 10, 'me', TOL)).toMatchObject({ changed: [], placed: [], snapped: false });
    expect(s.rotate(gone)).toEqual([]);
  });

  it('reports nothing changed for a drop that didn\'t move', () => {
    expect(store().drop(4, 0, 0, 'me', TOL).changed).toEqual([]);
  });
});

describe('grid and colour groups', () => {
  it('turns the grid for tall pictures and keeps it for wide ones', () => {
    expect(orientGrid(12, 10, 1.5)).toEqual({ cols: 12, rows: 10 });
    expect(orientGrid(12, 10, 0.6)).toEqual({ cols: 10, rows: 12 });
    expect(orientGrid(10, 12, 1.5)).toEqual({ cols: 12, rows: 10 });
    expect(orientGrid(8, 8, 0.5)).toEqual({ cols: 8, rows: 8 });
    expect(orientGrid(8, 6, 1)).toEqual({ cols: 8, rows: 6 });
  });

  const tone = (hue: number, sat = 0.5, light = 0.5) => ({ hue, sat, light });
  const cut = { cols: 4, rows: 4 };

  it('groups by band of the picture', () => {
    const top = { by: 'area', from: 0, to: 0.5 } as const;
    expect(inGroup(top, 0, cut, tone(0))).toBe(true);
    expect(inGroup(top, 7, cut, tone(0))).toBe(true);
    expect(inGroup(top, 8, cut, tone(0))).toBe(false);
  });

  it('groups by hue, including ranges that wrap past red', () => {
    const warm = PHOTO_GROUPS[0].rule;
    expect(inGroup(warm, 0, cut, tone(350))).toBe(true);
    expect(inGroup(warm, 0, cut, tone(20))).toBe(true);
    expect(inGroup(warm, 0, cut, tone(200))).toBe(false);
    expect(inGroup(warm, 0, cut, tone(20, 0.05))).toBe(false); // grey isn't warm
  });

  it('groups by lightness', () => {
    const dark = PHOTO_GROUPS[3].rule;
    expect(inGroup(dark, 0, cut, tone(0, 0, 0.1))).toBe(true);
    expect(inGroup(dark, 0, cut, tone(0, 0, 0.5))).toBe(false);
  });
});
