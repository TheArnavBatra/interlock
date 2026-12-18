import { mulberry32 } from '../lib/rng';

/**
 * Cutting (spec §4). A cols × rows grid; every internal edge gets a tab direction
 * (+1 / -1) from the room seed, so both players see the same cut.
 */

type Pt = [number, number];
type Seg = { c?: [Pt, Pt]; p: Pt }; // c = cubic control points; none = straight line
interface Edge { start: Pt; segs: Seg[] }

/**
 * One side in local units (u along the edge, v outward × tab sign), from the spec:
 * L(.36,0) C(.40,0)(.42,.04)(.40,.08) C(.34,.18)(.42,.24)(.50,.24)
 * C(.58,.24)(.66,.18)(.60,.08) C(.58,.04)(.60,0)(.64,0) L(1,0)
 */
const UNIT: Seg[] = [
  { p: [0.36, 0] },
  { c: [[0.4, 0], [0.42, 0.04]], p: [0.4, 0.08] },
  { c: [[0.34, 0.18], [0.42, 0.24]], p: [0.5, 0.24] },
  { c: [[0.58, 0.24], [0.66, 0.18]], p: [0.6, 0.08] },
  { c: [[0.58, 0.04], [0.6, 0]], p: [0.64, 0] },
  { p: [1, 0] },
];

/** Tabs reach 0.24 of the edge length, so the drawing box is the cell plus this much each side. */
export const PAD_FRACTION = 0.25;

export interface PieceShape {
  idx: number;
  row: number;
  col: number;
  isEdge: boolean;
  /** SVG path in piece-local units: the cell spans (0,0)–(cw,ch). */
  d: string;
}

export interface Cut {
  cols: number;
  rows: number;
  /** Board size and cell size in table units. */
  boardW: number;
  boardH: number;
  cw: number;
  ch: number;
  /** Margin around a cell that tabs can reach into. */
  pad: number;
  pieces: PieceShape[];
}

function mapEdge(map: (u: number, v: number) => Pt): Edge {
  const m = (q: Pt) => map(q[0], q[1]);
  return {
    start: map(0, 0),
    segs: UNIT.map((s) => ({ c: s.c && [m(s.c[0]), m(s.c[1])], p: m(s.p) })),
  };
}

function reverseEdge(e: Edge): Edge {
  const ends = [e.start, ...e.segs.map((s) => s.p)];
  const segs: Seg[] = [];
  for (let i = e.segs.length - 1; i >= 0; i--) {
    const s = e.segs[i];
    segs.push({ c: s.c && [s.c[1], s.c[0]], p: ends[i] });
  }
  return { start: ends[ends.length - 1], segs };
}

const f = (n: number) => +n.toFixed(2);

function trace(e: Edge, ox: number, oy: number): string {
  return e.segs
    .map((s) => (s.c
      ? `C${f(s.c[0][0] - ox)} ${f(s.c[0][1] - oy)} ${f(s.c[1][0] - ox)} ${f(s.c[1][1] - oy)} ${f(s.p[0] - ox)} ${f(s.p[1] - oy)}`
      : `L${f(s.p[0] - ox)} ${f(s.p[1] - oy)}`))
    .join('');
}

export function cutPuzzle(boardW: number, boardH: number, cols: number, rows: number, seed: number): Cut {
  const cw = boardW / cols;
  const ch = boardH / rows;
  const rng = mulberry32(seed);
  const sign = () => (rng() < 0.5 ? 1 : -1);
  // Tabs are sized from the cell's shorter side and centred on each edge. Sized
  // from a long edge instead, two tabs reaching into a narrow piece from opposite
  // sides can cross (tall photos with a wide grid).
  const t = Math.min(cw, ch);
  const along = (u: number, len: number) => (u <= 0 || u >= 1 ? u : 0.5 + ((u - 0.5) * t) / len);

  // h[r][c]: edge on y = r*ch (between rows r-1 and r), traced left → right.
  const h: Edge[][] = [];
  for (let r = 1; r < rows; r++) {
    h[r] = [];
    for (let c = 0; c < cols; c++) {
      const s = sign();
      h[r][c] = mapEdge((u, v) => [c * cw + along(u, cw) * cw, r * ch + s * v * t]);
    }
  }
  // v[r][c]: edge on x = c*cw (between cols c-1 and c), traced top → bottom.
  const v: Edge[][] = [];
  for (let r = 0; r < rows; r++) {
    v[r] = [];
    for (let c = 1; c < cols; c++) {
      const s = sign();
      v[r][c] = mapEdge((u, w) => [c * cw + s * w * t, r * ch + along(u, ch) * ch]);
    }
  }

  const pieces: PieceShape[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const ox = col * cw, oy = row * ch;
      let d = 'M0 0';
      d += row === 0 ? `L${f(cw)} 0` : trace(h[row][col], ox, oy);
      d += col === cols - 1 ? `L${f(cw)} ${f(ch)}` : trace(v[row][col + 1], ox, oy);
      d += row === rows - 1 ? `L0 ${f(ch)}` : trace(reverseEdge(h[row + 1][col]), ox, oy);
      d += col === 0 ? 'Z' : trace(reverseEdge(v[row][col]), ox, oy) + 'Z';
      pieces.push({
        idx: row * cols + col,
        row,
        col,
        isEdge: row === 0 || col === 0 || row === rows - 1 || col === cols - 1,
        d,
      });
    }
  }

  return { cols, rows, boardW, boardH, cw, ch, pad: PAD_FRACTION * Math.max(cw, ch), pieces };
}
