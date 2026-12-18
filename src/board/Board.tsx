import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  useSyncExternalStore, type CSSProperties, type KeyboardEvent, type PointerEvent as RPointerEvent, type ReactNode,
} from 'react';
import type { DropResult, PuzzleStore } from '../engine/store';
import type { Sprite } from '../engine/sprites';
import './board.css';

/**
 * The table (spec §3.3, §4, §5): an SVG with one <g role="button"> per piece.
 * Positions are table units; the camera is the SVG viewBox.
 */

export interface RemoteHold {
  group: number;
  /** Offset from the group's resting position, table units. */
  dx: number;
  dy: number;
}

export interface Settle {
  group: number;
  /** Where the group appears to start, relative to where it now rests. */
  fromDx: number;
  fromDy: number;
  fromScale: number;
  flash: 'me' | 'them' | null;
  key: number;
}

/** Pieces gliding from where they were drawn to where they now rest: the opening fall or a spread. */
export interface Motion {
  key: number;
  kind: 'fall' | 'spread';
  /** Per piece: start offset from its resting spot (table units), start turn (deg) and delay (ms). */
  from: Map<number, { dx: number; dy: number; r: number; delay: number }>;
}

export interface BoardHandle {
  /** Animate a group into its (already committed) resting place. */
  settle(s: Omit<Settle, 'key'>): void;
  /** Screen point → table point, for pings and cursors. */
  toTable(clientX: number, clientY: number): { x: number; y: number };
  fit(): void;
  /** Drop a pickup the database refused (partner got there first); the piece stays put. */
  cancel(group: number): void;
  /** Table units per screen pixel, so overlays keep their on-screen size at any zoom. */
  unitsPerPx(): number;
}

interface Props {
  store: PuzzleStore;
  sprites: Sprite[];
  artUrl: string;
  meId: string;
  partnerName: string;
  rotateEnabled: boolean;
  /** Pieces faded out by the "Show pieces" filter: 28% and not pickable. */
  dimmed: Set<number>;
  snapTolerance: number;
  boldEdges: boolean;
  /** Faint copy of the picture on the board. */
  guide: boolean;
  /** Desktop fits the whole table; phones frame the board and the pile below it. */
  fitMode: 'contain' | 'board';
  /** Pieces in motion; they can't be picked up until it ends. */
  motion?: Motion | null;
  /** Group the partner is holding, drawn lifted in their colour and not pickable. */
  remote: RemoteHold | null;
  onGrab?: (group: number) => boolean; // return false to refuse (partner has it)
  onDrag?: (group: number, dx: number, dy: number) => void;
  onDrop?: (res: DropResult) => void;
  onRotate?: (idx: number[]) => void;
  onRelease?: (group: number) => void;
  onPointerTable?: (x: number, y: number) => void;
  onHoldTable?: (x: number, y: number) => void;
  /** True once the player pans or zooms away from the starting view; false when it's fitted again. */
  onViewMoved?: (moved: boolean) => void;
  /** Overlays in table units, drawn above the pieces: cursors, pings, reactions. */
  children?: ReactNode;
}

type Drag =
  | { kind: 'piece'; group: number; pointer: number; startX: number; startY: number; sx: number; sy: number; dx: number; dy: number; moved: boolean }
  | { kind: 'pan'; pointer: number; sx: number; sy: number; vbx: number; vby: number; moved: boolean; hold: number; tx: number; ty: number }
  /** Two fingers on the table: zoom around the point between them, and pan as they move. */
  | { kind: 'pinch'; pointer: number; other: number; dist: number; w: number; ax: number; ay: number };

const HOLD_MS = 420; // spec §5: hold the empty table to ping

export const Board = forwardRef<BoardHandle, Props>(function Board(props, ref) {
  const { store, sprites, artUrl, meId, partnerName, rotateEnabled, dimmed, snapTolerance, boldEdges, fitMode, remote } = props;
  useSyncExternalStore(store.subscribe, store.getVersion);
  const { cut, layout } = store;

  const svgRef = useRef<SVGSVGElement>(null);
  const liftRef = useRef<SVGGElement>(null);
  const vb = useRef({ x: 0, y: 0, w: layout.w, h: layout.h });
  const drag = useRef<Drag | null>(null);
  const [lifted, setLifted] = useState<{ group: number; ox: number; oy: number } | null>(null);
  const [settle, setSettle] = useState<Settle | null>(null);
  const settleKey = useRef(0);

  const applyViewBox = () => {
    const v = vb.current;
    // Panning can't lose the table: the middle of the screen always stays over it.
    v.x = Math.min(Math.max(v.x, -v.w / 2), layout.w - v.w / 2);
    v.y = Math.min(Math.max(v.y, -v.h / 2), layout.h - v.h / 2);
    svgRef.current?.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
  };

  const movedRef = useRef(false);
  const onViewMovedRef = useRef(props.onViewMoved);
  onViewMovedRef.current = props.onViewMoved;
  const viewMoved = (moved: boolean) => {
    if (movedRef.current === moved) return;
    movedRef.current = moved;
    onViewMovedRef.current?.(moved);
  };

  const fit = useCallback(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const cw = svg.clientWidth || 1, chh = svg.clientHeight || 1;
    const aspect = cw / chh;
    const pad = 16;
    if (fitMode === 'board') {
      // The board and the heap below it, fitted on both axes: a tall phone fills
      // the width, a phone on its side fits the height.
      const b = layout.board;
      const rw = Math.min(layout.w, b.w * 1.3);
      const ry = Math.max(0, b.y - rw * 0.1);
      const rh = layout.h - ry;
      if (rw / rh > aspect) {
        vb.current = { x: b.x + b.w / 2 - rw / 2, y: ry, w: rw, h: rw / aspect };
      } else {
        const w = rh * aspect;
        vb.current = { x: b.x + b.w / 2 - w / 2, y: ry, w, h: rh };
      }
    } else if (layout.w / layout.h > aspect) {
      const w = layout.w + pad * 2;
      vb.current = { x: -pad, y: (layout.h - w / aspect) / 2, w, h: w / aspect };
    } else {
      const h = layout.h + pad * 2;
      vb.current = { x: (layout.w - h * aspect) / 2, y: -pad, w: h * aspect, h };
    }
    applyViewBox();
    viewMoved(false);
  }, [fitMode, layout]);

  useLayoutEffect(() => {
    fit();
    const svg = svgRef.current!;
    let last = { w: svg.clientWidth, h: svg.clientHeight };
    const ro = new ResizeObserver(() => {
      const w = svg.clientWidth, h = svg.clientHeight;
      if (!w || !h) return;
      // Turning a phone (or resizing) refits the view, unless the player has
      // moved it themselves: then keep their zoom and match the new shape.
      if (!movedRef.current) { last = { w, h }; fit(); return; }
      const v = vb.current;
      v.w = v.w * (w / (last.w || w));
      v.h = v.w * (h / w);
      last = { w, h };
      applyViewBox();
    });
    ro.observe(svg);
    return () => ro.disconnect();
  }, [fit]);

  const toTable = useCallback((clientX: number, clientY: number) => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const m = svg.getScreenCTM();
    const p = m ? pt.matrixTransform(m.inverse()) : pt;
    return { x: p.x, y: p.y };
  }, []);

  useImperativeHandle(ref, () => ({
    settle: (s) => setSettle({ ...s, key: ++settleKey.current }),
    toTable,
    fit,
    unitsPerPx: () => 1 / (svgRef.current?.getScreenCTM()?.a || 1),
    cancel: (group) => {
      const d = drag.current;
      if (d?.kind === 'piece' && d.group === group) {
        drag.current = null;
        setLifted(null);
      }
    },
  }), [toTable, fit]);

  // Groups → member lists for this version.
  const groups = useMemo(() => {
    const m = new Map<number, number[]>();
    for (const p of store.pieces) {
      const l = m.get(p.group);
      if (l) l.push(p.idx); else m.set(p.group, [p.idx]);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store.version]);

  const special = new Set([lifted?.group, settle?.group, remote?.group].filter((g): g is number => g != null));
  const placedGroups = [...groups.keys()].filter((g) => store.pieces[g].placed && !special.has(g));
  const looseGroups = store.order.filter((g) => groups.has(g) && !store.pieces[g].placed && !special.has(g));

  /* ---------- pointer handling ---------- */

  const endHold = (d: Drag | null) => { if (d?.kind === 'pan') window.clearTimeout(d.hold); };

  // Where each finger on the table is, for pinch zoom.
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinchSpan = () => {
    const [a, b] = [...touches.current.values()];
    return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
  };

  const onPointerDown = (e: RPointerEvent<SVGSVGElement>) => {
    if (e.pointerType === 'touch') touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    // A second finger while panning the table turns it into a pinch.
    const cur = drag.current;
    if (cur?.kind === 'pan' && e.pointerType === 'touch' && touches.current.size === 2) {
      endHold(cur);
      try { svgRef.current!.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
      const { dist, mx, my } = pinchSpan();
      const a = toTable(mx, my);
      drag.current = { kind: 'pinch', pointer: cur.pointer, other: e.pointerId, dist, w: vb.current.w, ax: a.x, ay: a.y };
      return;
    }
    if (drag.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const target = (e.target as Element).closest('[data-idx]');
    const { x, y } = toTable(e.clientX, e.clientY);
    try { svgRef.current!.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }

    if (target) {
      const idx = Number(target.getAttribute('data-idx'));
      const g = store.pieces[idx].group;
      if (props.onGrab && !props.onGrab(g)) return;
      store.bringToFront(g);
      drag.current = { kind: 'piece', group: g, pointer: e.pointerId, startX: x, startY: y, sx: e.clientX, sy: e.clientY, dx: 0, dy: 0, moved: false };
      setLifted({ group: g, ox: x, oy: y });
      return;
    }
    const v = vb.current;
    const hold = window.setTimeout(() => {
      const d = drag.current;
      if (d?.kind === 'pan' && !d.moved) props.onHoldTable?.(d.tx, d.ty);
    }, HOLD_MS);
    drag.current = { kind: 'pan', pointer: e.pointerId, sx: e.clientX, sy: e.clientY, vbx: v.x, vby: v.y, moved: false, hold, tx: x, ty: y };
  };

  const onPointerMove = (e: RPointerEvent<SVGSVGElement>) => {
    if (touches.current.has(e.pointerId)) touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const d = drag.current;
    if (d?.kind === 'pinch') {
      if (e.pointerId !== d.pointer && e.pointerId !== d.other) return;
      if (touches.current.size < 2) return;
      const svg = svgRef.current!;
      const box = svg.getBoundingClientRect();
      const { dist, mx, my } = pinchSpan();
      const v = vb.current;
      v.w = Math.min(layout.w * 2, Math.max(layout.w / 6, d.w * (d.dist / dist)));
      v.h = v.w * (svg.clientHeight / svg.clientWidth);
      // Keep the table point that started between the fingers under them.
      const k = v.w / svg.clientWidth;
      v.x = d.ax - (mx - box.left) * k;
      v.y = d.ay - (my - box.top) * k;
      applyViewBox();
      viewMoved(true);
      return;
    }
    if (!d) {
      const { x, y } = toTable(e.clientX, e.clientY);
      props.onPointerTable?.(x, y);
      return;
    }
    if (e.pointerId !== d.pointer) return;
    if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 4) d.moved = true;
    if (d.kind === 'piece') {
      // Follows the pointer 1:1, no transition (spec §5).
      const { x, y } = toTable(e.clientX, e.clientY);
      d.dx = x - d.startX;
      d.dy = y - d.startY;
      liftRef.current?.setAttribute('transform', `translate(${d.dx} ${d.dy})`);
      props.onDrag?.(d.group, d.dx, d.dy);
      props.onPointerTable?.(x, y);
    } else if (d.moved) {
      endHold(d);
      const svg = svgRef.current!;
      const k = vb.current.w / svg.clientWidth;
      vb.current.x = d.vbx - (e.clientX - d.sx) * k;
      vb.current.y = d.vby - (e.clientY - d.sy) * k;
      applyViewBox();
      viewMoved(true);
    }
  };

  const onPointerUp = (e: RPointerEvent<SVGSVGElement>) => {
    touches.current.delete(e.pointerId);
    const d = drag.current;
    // Lifting either finger ends a pinch; the other one does nothing until it lifts too.
    if (d?.kind === 'pinch') {
      if (e.pointerId === d.pointer || e.pointerId === d.other) drag.current = null;
      return;
    }
    if (!d || e.pointerId !== d.pointer) return;
    drag.current = null;
    endHold(d);
    if (d.kind !== 'piece') return;

    if (!d.moved && rotateEnabled) {
      const turned = store.rotate(d.group);
      setLifted(null);
      props.onRotate?.(turned);
      props.onRelease?.(d.group);
      return;
    }
    const res = store.drop(d.group, d.dx, d.dy, meId, snapTolerance);
    setLifted(null);
    setSettle({
      group: res.group,
      fromDx: -res.snapDx,
      fromDy: -res.snapDy,
      fromScale: 1.06,
      flash: res.snapped ? 'me' : null,
      key: ++settleKey.current,
    });
    props.onDrop?.(res);
  };

  const onWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    const v = vb.current;
    const svg = svgRef.current!;
    if (e.ctrlKey || e.metaKey) {
      // Pinch on a trackpad, or ctrl + wheel: zoom around the pointer.
      const { x, y } = toTable(e.clientX, e.clientY);
      const factor = Math.exp(e.deltaY * 0.01);
      const w = Math.min(layout.w * 2, Math.max(layout.w / 6, v.w * factor));
      const k = w / v.w;
      v.x = x - (x - v.x) * k;
      v.y = y - (y - v.y) * k;
      v.w = w;
      v.h = w * (svg.clientHeight / svg.clientWidth);
    } else {
      const k = v.w / svg.clientWidth;
      v.x += e.deltaX * k;
      v.y += e.deltaY * k;
    }
    applyViewBox();
    viewMoved(true);
  };

  // Wheel must be non-passive to stop page scroll / browser zoom.
  useEffect(() => {
    const svg = svgRef.current!;
    const stop = (e: WheelEvent) => e.preventDefault();
    svg.addEventListener('wheel', stop, { passive: false });
    return () => svg.removeEventListener('wheel', stop);
  }, []);

  /* ---------- keyboard (spec §4: Enter or Space places a focused piece) ---------- */

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    const target = (e.target as Element).closest('[data-idx]');
    if (!target) return;
    const idx = Number(target.getAttribute('data-idx'));
    const p = store.pieces[idx];
    if (p.placed) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (props.onGrab && !props.onGrab(p.group)) return;
      const startX = p.x, startY = p.y;
      const res = store.assistPlace(idx, meId);
      const q = store.pieces[idx];
      setSettle({ group: res.group, fromDx: startX - q.x, fromDy: startY - q.y, fromScale: 1, flash: 'me', key: ++settleKey.current });
      props.onDrop?.(res);
    } else if ((e.key === 'r' || e.key === 'R') && rotateEnabled) {
      e.preventDefault();
      props.onRotate?.(store.rotate(p.group));
    }
  };

  /* ---------- rendering ---------- */

  const piece = (idx: number, extraClass = '') => {
    const p = store.pieces[idx];
    const s = sprites[idx];
    const shape = cut.pieces[idx];
    const isDim = dimmed.has(idx) && !p.placed;
    const heldByPartner = remote?.group === p.group;
    const rot = p.rot ? `rotate(${p.rot * 90} ${cut.cw / 2} ${cut.ch / 2})` : undefined;
    const m = props.motion?.from.get(idx);
    const moveStyle = m && ({
      '--dx': `${m.dx}px`, '--dy': `${m.dy}px`, '--r': `${m.r}deg`, animationDelay: `${m.delay}ms`,
    } as CSSProperties);
    const state = p.placed ? 'placed' : heldByPartner ? `held by ${partnerName}` : 'loose';
    // Screen readers hear which pieces need turning (R turns a focused piece).
    const turned = !p.placed && p.rot ? `, turned ${p.rot * 90}°` : '';
    return (
      <g
        key={idx}
        data-idx={p.placed || isDim ? undefined : idx}
        className={`piece${p.placed ? ' is-placed' : ''}${isDim ? ' is-dim' : ''}${extraClass}`}
        transform={`translate(${p.x} ${p.y})`}
        role="button"
        tabIndex={p.placed || isDim || heldByPartner ? -1 : 0}
        aria-label={`Piece ${idx + 1}, ${state}${turned}`}
        aria-disabled={p.placed || isDim || heldByPartner || undefined}
      >
        <g
          key={m ? `m${props.motion!.key}` : 'still'}
          className={m ? `piece-body move-${props.motion!.kind}` : 'piece-body'}
          style={moveStyle || undefined}
        >
          <g transform={rot}>
            <image href={s.url} x={s.x} y={s.y} width={s.w} height={s.h} preserveAspectRatio="none" />
            <path d={shape.d} className="piece-outline" />
          </g>
        </g>
      </g>
    );
  };

  const groupPieces = (g: number, cls = '') => (groups.get(g) ?? []).map((i) => piece(i, cls));
  const b = layout.board;

  const settleStyle = settle && ({
    '--from-x': `${settle.fromDx}px`,
    '--from-y': `${settle.fromDy}px`,
    '--from-s': settle.fromScale,
  } as CSSProperties);

  return (
    <svg
      ref={svgRef}
      className={`table felt${boldEdges ? ' bold-edges' : ''}${props.motion ? ' is-moving' : ''}`}
      role="application"
      aria-label="Puzzle table. Drag pieces to move them, or focus a piece and press Enter to place it."
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
      onKeyDown={onKeyDown}
    >
      <rect className="board-fill" x={b.x} y={b.y} width={b.w} height={b.h} />
      {props.guide && (
        <image href={artUrl} x={b.x} y={b.y} width={b.w} height={b.h} preserveAspectRatio="none" opacity={0.14} pointerEvents="none" />
      )}
      <rect className="board-outline" x={b.x - 3} y={b.y - 3} width={b.w + 6} height={b.h + 6} />

      <g className="layer-placed">{placedGroups.map((g) => groupPieces(g))}</g>
      <g className="layer-loose">{looseGroups.map((g) => groupPieces(g))}</g>

      {remote && (
        <g style={{ transform: `translate(${remote.dx}px, ${remote.dy}px)` }} className="layer-remote">
          <g className="lift-inner is-up">{groupPieces(remote.group, ' is-held-them')}</g>
        </g>
      )}

      {settle && (
        <g
          key={settle.key}
          className={`layer-settle${settle.flash ? ` flash-${settle.flash}` : ''}`}
          style={settleStyle!}
          onAnimationEnd={(e) => { if (e.target === e.currentTarget) setSettle(null); }}
        >
          {groupPieces(settle.group)}
        </g>
      )}

      {lifted && (
        <g ref={liftRef} className="layer-lift">
          <g className="lift-inner" style={{ transformOrigin: `${lifted.ox}px ${lifted.oy}px` }}>
            {groupPieces(lifted.group, ' is-held-me')}
          </g>
        </g>
      )}

      <g className="layer-overlay">{props.children}</g>
    </svg>
  );
});
