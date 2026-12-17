import { mulberry32 } from '../lib/rng';

type Pt = [number, number];

export interface PieceShape {
  id: number;
  row: number;
  col: number;
  isEdge: boolean;
  /** Outline in solved-board coordinates (piece cell at col*cw, row*ch). */
  path: Path2D;
}

export interface Cut {
  cols: number;
  rows: number;
  /** Board size in world units. */
  width: number;
  height: number;
  /** Cell size in world units. */
  cw: number;
  ch: number;
  /** Room around a cell that a knob can reach into. */
  pad: number;
  pieces: PieceShape[];
}

/** Board fits inside this box (world units); the camera zooms anyway. */
const BOARD_MAX_W = 900;
const BOARD_MAX_H = 600;

/** Pick a grid close to `count` pieces with roughly square cells. */
export function gridFor(aspect: number, count: number): { cols: number; rows: number } {
  const cols = Math.max(2, Math.round(Math.sqrt(count * aspect)));
  const rows = Math.max(2, Math.round(count / cols));
  return { cols, rows };
}

/**
 * Ten points of one interlocking edge from (0,0) to (1,0), knob towards +v.
 * Classic three-cubic tab shape with seeded jitter so every edge differs.
 */
function edgePoints(rng: () => number): Pt[] {
  const t = 0.1; // tab size relative to the cell
  const j = 0.04; // jitter
  const r = () => (rng() * 2 - 1) * j;
  const a = r(), b = r(), c = r(), d = r(), e = r();
  return [
    [0, 0],
    [0.2, a],
    [0.5 + b + d, -t + c],
    [0.5 - t + b, t + c],
    [0.5 - 2 * t + b - d, 3 * t + c],
    [0.5 + 2 * t + b - d, 3 * t + c],
    [0.5 + t + b, t + c],
    [0.5 + b + d, -t + c],
    [0.8, e],
    [1, 0],
  ];
}

function traceEdge(path: Path2D, pts: Pt[], reverse: boolean) {
  const p = reverse ? [...pts].reverse() : pts;
  path.bezierCurveTo(p[1][0], p[1][1], p[2][0], p[2][1], p[3][0], p[3][1]);
  path.bezierCurveTo(p[4][0], p[4][1], p[5][0], p[5][1], p[6][0], p[6][1]);
  path.bezierCurveTo(p[7][0], p[7][1], p[8][0], p[8][1], p[9][0], p[9][1]);
}

export function cutPuzzle(imgW: number, imgH: number, count: number, seed: number): Cut {
  const aspect = imgW / imgH;
  const { cols, rows } = gridFor(aspect, count);
  const scale = Math.min(BOARD_MAX_W / imgW, BOARD_MAX_H / imgH);
  const width = imgW * scale;
  const height = imgH * scale;
  const cw = width / cols;
  const ch = height / rows;
  const pad = Math.max(cw, ch) * 0.36;
  const rng = mulberry32(seed);

  // hEdges[r][c]: edge on the line y = r*ch between rows r-1 and r (r = 1..rows-1)
  const hEdges: Pt[][][] = [];
  for (let r = 1; r < rows; r++) {
    hEdges[r] = [];
    for (let c = 0; c < cols; c++) {
      const flip = rng() < 0.5 ? 1 : -1;
      hEdges[r][c] = edgePoints(rng).map(([u, v]) => [c * cw + u * cw, r * ch + flip * v * ch]);
    }
  }
  // vEdges[r][c]: edge on the line x = c*cw between cols c-1 and c (c = 1..cols-1)
  const vEdges: Pt[][][] = [];
  for (let r = 0; r < rows; r++) {
    vEdges[r] = [];
    for (let c = 1; c < cols; c++) {
      const flip = rng() < 0.5 ? 1 : -1;
      vEdges[r][c] = edgePoints(rng).map(([u, v]) => [c * cw + flip * v * cw, r * ch + u * ch]);
    }
  }

  const pieces: PieceShape[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x0 = col * cw, y0 = row * ch, x1 = x0 + cw, y1 = y0 + ch;
      const path = new Path2D();
      path.moveTo(x0, y0);
      if (row === 0) path.lineTo(x1, y0);
      else traceEdge(path, hEdges[row][col], false);
      if (col === cols - 1) path.lineTo(x1, y1);
      else traceEdge(path, vEdges[row][col + 1], false);
      if (row === rows - 1) path.lineTo(x0, y1);
      else traceEdge(path, hEdges[row + 1][col], true);
      if (col === 0) path.lineTo(x0, y0);
      else traceEdge(path, vEdges[row][col], true);
      path.closePath();
      pieces.push({
        id: row * cols + col,
        row,
        col,
        isEdge: row === 0 || col === 0 || row === rows - 1 || col === cols - 1,
        path,
      });
    }
  }

  return { cols, rows, width, height, cw, ch, pad, pieces };
}
