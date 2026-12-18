import type { Cut } from './cut';
import type { Layout } from './layout';

/** One piece's shared state. Mirrors the `pieces` table (spec §7); x/y here are table units. */
export interface Piece {
  idx: number;
  /** Cell top-left on the table. Solved spot = board.x + col*cw, board.y + row*ch. */
  x: number;
  y: number;
  /** Quarter turns clockwise, 0–3. Pieces only join or place when upright. */
  rot: number;
  /** Connected cluster: the idx of one of its pieces (see join). */
  group: number;
  placed: boolean;
  placedBy: string | null;
  /** When it went into the frame (ms since epoch), for the replay. */
  placedAt?: number | null;
}

/** What travels and gets saved: positions as 0–1 of the table (spec §4). */
export interface PieceRecord {
  idx: number;
  x: number;
  y: number;
  rot: number;
  group: number;
  placed: boolean;
  placedBy: string | null;
  placedAt?: number | null;
}

export interface DropResult {
  /** Pieces whose position, group or placed flag changed. */
  changed: number[];
  /** The group the dropped pieces ended up in. */
  group: number;
  /** Joined a neighbour or snapped into the frame. */
  snapped: boolean;
  /** Offset the drop snapped by, for the settle animation. */
  snapDx: number;
  snapDy: number;
  /** Newly placed piece indices. */
  placed: number[];
}

const DIRS: [number, number][] = [[-1, 0], [1, 0], [0, -1], [0, 1]];

export class PuzzleStore {
  readonly cut: Cut;
  readonly layout: Layout;
  pieces: Piece[];
  /** Loose groups, back to front. The last picked up goes on top (spec §4). */
  order: number[];
  version = 0;
  private listeners = new Set<() => void>();

  constructor(cut: Cut, layout: Layout, records: PieceRecord[]) {
    this.cut = cut;
    this.layout = layout;
    this.pieces = records
      .slice()
      .sort((a, b) => a.idx - b.idx)
      .map((r) => ({ ...r, x: r.x * layout.w, y: r.y * layout.h }));
    this.order = [...new Set(this.pieces.map((p) => p.group))];
  }

  /** Fresh records from a scatter, all loose and ungrouped. */
  static fresh(layout: Layout, start: { idx: number; x: number; y: number; rot: number }[]): PieceRecord[] {
    return start.map((s) => ({
      idx: s.idx, x: s.x / layout.w, y: s.y / layout.h, rot: s.rot, group: s.idx, placed: false, placedBy: null,
    }));
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  };

  getVersion = () => this.version;

  private emit() {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  record(idx: number): PieceRecord {
    const p = this.pieces[idx];
    return { ...p, x: p.x / this.layout.w, y: p.y / this.layout.h };
  }

  records(): PieceRecord[] {
    return this.pieces.map((p) => this.record(p.idx));
  }

  members(group: number): Piece[] {
    return this.pieces.filter((p) => p.group === group);
  }

  target(idx: number): [number, number] {
    const { cols, cw, ch } = this.cut;
    return [this.layout.board.x + (idx % cols) * cw, this.layout.board.y + Math.floor(idx / cols) * ch];
  }

  bringToFront(group: number) {
    this.order = this.order.filter((g) => g !== group);
    this.order.push(group);
    this.emit();
  }

  /** Move a whole group by an offset, kept on the table. */
  moveGroup(group: number, dx: number, dy: number) {
    const m = this.members(group);
    const { cw, ch } = this.cut;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of m) {
      minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + cw); maxY = Math.max(maxY, p.y + ch);
    }
    dx = Math.max(-minX, Math.min(this.layout.w - maxX, dx));
    dy = Math.max(-minY, Math.min(this.layout.h - maxY, dy));
    for (const p of m) { p.x += dx; p.y += dy; }
    return { dx, dy };
  }

  /**
   * Let go of a group after moving it by (dx, dy): join any upright neighbour that is
   * within `tol` (fraction of piece size), then lock into the frame if near its slot.
   */
  drop(group: number, dx: number, dy: number, by: string, tol: number): DropResult {
    const dragged = this.members(group).map((p) => p.idx);
    // The group can be gone if an update from the partner or the database relabelled
    // its pieces mid-drag. Nothing to drop then.
    if (!dragged.length) return { changed: [], group, snapped: false, snapDx: 0, snapDy: 0, placed: [] };
    const moved = this.moveGroup(group, dx, dy);
    const { cols, rows, cw, ch } = this.cut;
    const dist = tol * Math.min(cw, ch);
    const before = new Map(this.pieces.map((p) => [p.idx, `${p.x},${p.y},${p.group},${p.placed}`]));
    const wasPlaced = new Set(this.pieces.filter((p) => p.placed).map((p) => p.idx));
    let gid = group;
    let snapDx = 0, snapDy = 0, snapped = false;

    let joined = true;
    while (joined) {
      joined = false;
      search: for (const p of this.members(gid)) {
        if (p.rot !== 0) break;
        const row = Math.floor(p.idx / cols), col = p.idx % cols;
        for (const [dr, dc] of DIRS) {
          const nr = row + dr, nc = col + dc;
          if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
          const n = this.pieces[nr * cols + nc];
          if (n.group === gid || n.rot !== 0) continue;
          const ex = n.x - dc * cw, ey = n.y - dr * ch; // where p belongs next to n
          if (Math.hypot(p.x - ex, p.y - ey) >= dist) continue;
          if (p.placed && !n.placed) {
            this.shift(n.group, p.x - ex, p.y - ey);
          } else {
            const ox = ex - p.x, oy = ey - p.y;
            this.shift(gid, ox, oy);
            snapDx += ox; snapDy += oy;
          }
          gid = this.join(gid, n.group);
          joined = snapped = true;
          break search;
        }
      }
    }

    const m = this.members(gid);
    if (!m[0].placed && m.every((p) => p.rot === 0)) {
      for (const p of m) {
        const [tx, ty] = this.target(p.idx);
        if (Math.hypot(p.x - tx, p.y - ty) < dist) {
          const ox = tx - p.x, oy = ty - p.y;
          this.shift(gid, ox, oy);
          snapDx += ox; snapDy += oy;
          snapped = true;
          for (const q of m) q.placed = true;
          break;
        }
      }
    }

    // Whoever let go gets the credit for every piece that just went in (spec §3.6 stats).
    const newlyPlaced = this.pieces.filter((p) => p.placed && !wasPlaced.has(p.idx)).map((p) => p.idx);
    const now = Date.now();
    for (const i of newlyPlaced) Object.assign(this.pieces[i], { placedBy: by, placedAt: now });

    const changed = this.pieces
      .filter((p) => before.get(p.idx) !== `${p.x},${p.y},${p.group},${p.placed}`)
      .map((p) => p.idx);
    // The pieces that were carried changed too, even when nothing joined. Only those:
    // a group they joined didn't move, so it isn't saved again.
    if (moved.dx || moved.dy) for (const i of dragged) if (!changed.includes(i)) changed.push(i);
    this.emit();
    return { changed, group: gid, snapped, snapDx, snapDy, placed: newlyPlaced };
  }

  /** Keyboard assist (spec §4): send the piece's whole group straight to its slot. */
  assistPlace(idx: number, by: string): DropResult {
    const group = this.pieces[idx].group;
    const m = this.members(group);
    // Every piece goes to its own slot, upright. Turning a group changes the
    // pieces' spacing, so moving the group as one block could leave holes.
    for (const q of m) {
      const [tx, ty] = this.target(q.idx);
      q.rot = 0; q.x = tx; q.y = ty;
    }
    const res = this.drop(group, 0, 0, by, 0.01);
    for (const q of m) if (!res.changed.includes(q.idx)) res.changed.push(q.idx);
    return res;
  }

  /** Quarter turn clockwise around the group's centre. */
  rotate(group: number) {
    const m = this.members(group);
    if (!m.length || m[0].placed) return [];
    const { cw, ch } = this.cut;
    const cx = m.reduce((s, p) => s + p.x + cw / 2, 0) / m.length;
    const cy = m.reduce((s, p) => s + p.y + ch / 2, 0) / m.length;
    for (const p of m) {
      const px = p.x + cw / 2 - cx, py = p.y + ch / 2 - cy;
      p.x = cx - py - cw / 2;
      p.y = cy + px - ch / 2;
      p.rot = (p.rot + 1) % 4;
    }
    this.moveGroup(group, 0, 0); // pull back onto the table
    this.emit();
    return m.map((p) => p.idx);
  }

  /** Move single loose pieces to new spots (the spread). Returns the moved indices. */
  moveTo(spots: { idx: number; x: number; y: number }[]): number[] {
    const moved: number[] = [];
    for (const s of spots) {
      const p = this.pieces[s.idx];
      if (p.placed || this.members(p.group).length > 1) continue;
      p.x = s.x;
      p.y = s.y;
      moved.push(s.idx);
    }
    this.emit();
    return moved;
  }

  /** Single loose pieces, the ones a spread can move. */
  singles(): number[] {
    const size = new Map<number, number>();
    for (const p of this.pieces) size.set(p.group, (size.get(p.group) ?? 0) + 1);
    return this.pieces.filter((p) => !p.placed && size.get(p.group) === 1).map((p) => p.idx);
  }

  /** Apply pieces that changed elsewhere (partner, database). */
  apply(records: PieceRecord[]) {
    for (const r of records) {
      const p = this.pieces[r.idx];
      Object.assign(p, r, { x: r.x * this.layout.w, y: r.y * this.layout.h });
    }
    const groups = new Set(this.pieces.map((p) => p.group));
    this.order = [...this.order.filter((g) => groups.has(g)), ...[...groups].filter((g) => !this.order.includes(g))];
    this.emit();
  }

  isComplete(): boolean {
    return this.pieces.every((p) => p.placed);
  }

  placedCount(): number {
    return this.pieces.filter((p) => p.placed).length;
  }

  private shift(group: number, dx: number, dy: number) {
    for (const p of this.pieces) if (p.group === group) { p.x += dx; p.y += dy; }
  }

  /**
   * Two groups become one. The bigger keeps its id and only the smaller's pieces
   * are relabelled, so a piece joining the finished area doesn't re-save all of it.
   */
  private join(a: number, b: number): number {
    let na = 0, nb = 0;
    for (const p of this.pieces) { if (p.group === a) na++; else if (p.group === b) nb++; }
    const keep = na > nb || (na === nb && a < b) ? a : b;
    const gone = keep === a ? b : a;
    let placed = false;
    for (const p of this.pieces) {
      if (p.group === gone) p.group = keep;
      if (p.group === keep && p.placed) placed = true;
    }
    if (placed) for (const p of this.pieces) if (p.group === keep) p.placed = true;
    const ia = this.order.indexOf(a), ib = this.order.indexOf(b);
    const at = Math.max(ia, ib);
    this.order = this.order.filter((g) => g !== a && g !== b);
    this.order.splice(Math.min(at, this.order.length), 0, keep);
    return keep;
  }
}
