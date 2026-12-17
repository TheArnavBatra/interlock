import { mulberry32, shuffle } from '../lib/rng';
import type { Cut } from './cut';

export interface PieceState {
  id: number;
  /** World position of the piece's cell top-left corner. Solved = (col*cw, row*ch). */
  x: number;
  y: number;
  /** Chunk id: pieces with the same group move together. Always the smallest id in it. */
  group: number;
  /** Locked into the frame. */
  placed: boolean;
}

/** Fraction of a cell within which pieces snap. */
const SNAP = 0.2;
/** Slot spacing for scattered / tray pieces, in cells. */
const SLOT = 1.35;

const DIRS: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export class PuzzleState {
  readonly cut: Cut;
  pieces: PieceState[];
  /** Loose chunk ids, back to front. Placed chunks are drawn underneath. */
  order: number[];
  /** Where sort-to-tray lays pieces out. */
  readonly tray: { x: number; y: number; width: number };

  constructor(cut: Cut, seed: number) {
    this.cut = cut;
    const n = cut.pieces.length;
    this.pieces = cut.pieces.map((p) => ({ id: p.id, x: 0, y: 0, group: p.id, placed: false }));
    this.order = [...Array(n).keys()];

    // Scatter: rings of slots around the frame, grown until every piece has one.
    const sw = cut.cw * SLOT, sh = cut.ch * SLOT;
    const slots: [number, number][] = [];
    let k = 1;
    for (; slots.length < n; k++) {
      slots.length = 0;
      const x0 = -k * sw, y0 = -k * sh;
      const nx = Math.ceil((cut.width + 2 * k * sw) / sw);
      const ny = Math.ceil((cut.height + 2 * k * sh) / sh);
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const x = x0 + ix * sw, y = y0 + iy * sh;
          const insideFrame =
            x > -cut.cw * 1.2 && x < cut.width + cut.cw * 0.2 &&
            y > -cut.ch * 1.2 && y < cut.height + cut.ch * 0.2;
          if (!insideFrame) slots.push([x, y]);
        }
      }
    }
    const rng = mulberry32(seed ^ 0x9e3779b9);
    shuffle(slots, rng);
    const ids = shuffle([...Array(n).keys()], rng);
    ids.forEach((id, i) => {
      const [sx, sy] = slots[i];
      this.pieces[id].x = sx + (rng() - 0.5) * cut.cw * 0.2;
      this.pieces[id].y = sy + (rng() - 0.5) * cut.ch * 0.2;
    });

    const ringW = (k - 1) * sw;
    this.tray = {
      x: -ringW,
      y: cut.height + (k - 1) * sh + cut.ch * 1.5,
      width: cut.width + 2 * ringW,
    };
  }

  groupMembers(g: number): PieceState[] {
    return this.pieces.filter((p) => p.group === g);
  }

  moveGroup(g: number, dx: number, dy: number) {
    for (const p of this.pieces) if (p.group === g) { p.x += dx; p.y += dy; }
  }

  bringToFront(g: number) {
    const i = this.order.indexOf(g);
    if (i >= 0) { this.order.splice(i, 1); this.order.push(g); }
  }

  /** Chunks back to front: placed first, then loose in z-order. */
  drawOrder(): number[] {
    const placed = new Set<number>();
    for (const p of this.pieces) if (p.placed) placed.add(p.group);
    return [...placed, ...this.order.filter((g) => !placed.has(g))];
  }

  /**
   * Called when a chunk is let go: join it to any neighbour that is close
   * enough, then lock it into the frame if it is near its solved spot.
   * Returns the chunk id it ended up in.
   */
  drop(g: number): number {
    const { cols, rows, cw, ch } = this.cut;
    const tol = SNAP * Math.min(cw, ch);
    let gid = g;

    let merged = true;
    while (merged) {
      merged = false;
      search: for (const p of this.groupMembers(gid)) {
        const row = Math.floor(p.id / cols), col = p.id % cols;
        for (const [dr, dc] of DIRS) {
          const nr = row + dr, nc = col + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const n = this.pieces[nr * cols + nc];
          if (n.group === gid) continue;
          // Where p would sit if it were attached to n.
          const ex = n.x - dc * cw, ey = n.y - dr * ch;
          if (Math.hypot(p.x - ex, p.y - ey) < tol) {
            const ourPlaced = p.placed;
            if (ourPlaced && !n.placed) this.moveGroup(n.group, p.x - ex, p.y - ey);
            else this.moveGroup(gid, ex - p.x, ey - p.y);
            gid = this.merge(gid, n.group);
            merged = true;
            break search;
          }
        }
      }
    }

    const members = this.groupMembers(gid);
    if (!members[0].placed) {
      for (const p of members) {
        const tx = (p.id % cols) * cw, ty = Math.floor(p.id / cols) * ch;
        if (Math.hypot(p.x - tx, p.y - ty) < tol) {
          this.moveGroup(gid, tx - p.x, ty - p.y);
          for (const m of members) m.placed = true;
          break;
        }
      }
    }
    return gid;
  }

  private merge(a: number, b: number): number {
    const keep = Math.min(a, b), gone = Math.max(a, b);
    let placed = false;
    for (const p of this.pieces) {
      if (p.group === gone) p.group = keep;
      if (p.group === keep && p.placed) placed = true;
    }
    if (placed) for (const p of this.pieces) if (p.group === keep) p.placed = true;
    // The merged chunk takes the front-most z position of the two.
    const ia = this.order.indexOf(a), ib = this.order.indexOf(b);
    this.order = this.order.filter((g) => g !== a && g !== b);
    this.order.splice(Math.min(Math.max(ia, ib), this.order.length), 0, keep);
    return keep;
  }

  /**
   * Lay every loose single piece out in the tray under the frame:
   * edge pieces first, then by colour. Chunks of 2+ stay where they are.
   */
  sortToTray(hues: number[]) {
    const { cw, ch, pieces: shapes } = this.cut;
    const sizes = new Map<number, number>();
    for (const p of this.pieces) sizes.set(p.group, (sizes.get(p.group) ?? 0) + 1);
    const singles = this.pieces.filter((p) => !p.placed && sizes.get(p.group) === 1);
    singles.sort((a, b) => {
      const ea = shapes[a.id].isEdge ? 0 : 1, eb = shapes[b.id].isEdge ? 0 : 1;
      return ea - eb || hues[a.id] - hues[b.id];
    });
    const perRow = Math.max(4, Math.floor(this.tray.width / (cw * SLOT)));
    singles.forEach((p, i) => {
      p.x = this.tray.x + (i % perRow) * cw * SLOT;
      p.y = this.tray.y + Math.floor(i / perRow) * ch * SLOT;
    });
  }

  isComplete(): boolean {
    return this.pieces.every((p) => p.placed);
  }

  placedCount(): number {
    return this.pieces.filter((p) => p.placed).length;
  }
}
