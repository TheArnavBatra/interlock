import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import './cropper.css';

/** A crop as fractions (0–1) of the photo's width and height. */
export interface Crop { x: number; y: number; w: number; h: number }

/** Pieces are cut on a fixed grid, so a crop never gets more than 2:1 either way. */
const MAX_RATIO = 2;
/** The smallest crop, as a share of the photo's shorter side. */
const MIN_SIDE = 0.15;

type Corner = 'nw' | 'ne' | 'sw' | 'se';
const CORNERS: Corner[] = ['nw', 'ne', 'sw', 'se'];

/** The whole photo, trimmed to 2:1 around its centre if it's wider or taller than that. */
export function fullCrop(width: number, height: number): Crop {
  const r = width / height;
  if (r > MAX_RATIO) { const w = (MAX_RATIO * height) / width; return { x: (1 - w) / 2, y: 0, w, h: 1 }; }
  if (r < 1 / MAX_RATIO) { const h = width / (MAX_RATIO * height); return { x: 0, y: (1 - h) / 2, w: 1, h }; }
  return { x: 0, y: 0, w: 1, h: 1 };
}

/** Keeps a crop inside the photo, at least the minimum size and within 2:1. */
function fit(c: Crop, aspect: number, anchor: Corner | null): Crop {
  // aspect = photo width / height; a crop's real ratio is (w / h) * aspect.
  const minW = MIN_SIDE * Math.min(1, 1 / aspect), minH = MIN_SIDE * Math.min(1, aspect);
  let { x, y, w, h } = c;
  w = Math.max(minW, w); h = Math.max(minH, h);
  if ((w / h) * aspect > MAX_RATIO) w = (MAX_RATIO * h) / aspect;
  if ((w / h) * aspect < 1 / MAX_RATIO) h = (MAX_RATIO * w) * aspect;
  if (anchor) {
    // Resizing: the corner opposite the dragged one stays put.
    if (anchor === 'nw' || anchor === 'sw') x = c.x + c.w - w;
    if (anchor === 'nw' || anchor === 'ne') y = c.y + c.h - h;
  }
  w = Math.min(w, 1); h = Math.min(h, 1);
  x = Math.min(Math.max(0, x), 1 - w);
  y = Math.min(Math.max(0, y), 1 - h);
  return { x, y, w, h };
}

/**
 * The photo with a crop box over it: drag inside the box to move it, drag a
 * corner to resize it. Outside the box is dimmed. Arrow keys move the focused
 * box; Shift + arrow keys resize it.
 */
export function Cropper({ src, aspect, value, onChange }: {
  src: string;
  /** The photo's width / height. */
  aspect: number;
  value: Crop;
  onChange: (crop: Crop) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; mode: Corner | 'move'; px: number; py: number; start: Crop } | null>(null);
  const [active, setActive] = useState(false);

  const begin = (mode: Corner | 'move') => (e: ReactPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    drag.current = { id: e.pointerId, mode, px: e.clientX, py: e.clientY, start: value };
    frame.current!.setPointerCapture(e.pointerId);
    setActive(true);
  };

  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const box = frame.current!.getBoundingClientRect();
    const dx = (e.clientX - d.px) / box.width, dy = (e.clientY - d.py) / box.height;
    const s = d.start;
    if (d.mode === 'move') { onChange(fit({ ...s, x: s.x + dx, y: s.y + dy }, aspect, null)); return; }
    let { x, y, w, h } = s;
    if (d.mode === 'nw' || d.mode === 'sw') { x = Math.max(0, s.x + dx); w = s.x + s.w - x; } else { w = Math.min(1 - s.x, s.w + dx); }
    if (d.mode === 'nw' || d.mode === 'ne') { y = Math.max(0, s.y + dy); h = s.y + s.h - y; } else { h = Math.min(1 - s.y, s.h + dy); }
    onChange(fit({ x, y, w, h }, aspect, d.mode));
  };

  const end = (e: ReactPointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setActive(false);
  };

  const onKey = (e: KeyboardEvent) => {
    const step = 0.02;
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    const c = value;
    onChange(e.shiftKey
      ? fit({ ...c, w: Math.min(1 - c.x, c.w + dx), h: Math.min(1 - c.y, c.h + dy) }, aspect, 'se')
      : fit({ ...c, x: c.x + dx, y: c.y + dy }, aspect, null));
  };

  const pct = (n: number) => `${n * 100}%`;
  return (
    <div className="cropper">
      <div
        ref={frame}
        className={`cropper-frame${active ? ' is-dragging' : ''}`}
        // At most --crop-h tall and the sheet's width wide, always in the photo's shape.
        style={{ aspectRatio: String(aspect), width: `min(100%, calc(var(--crop-h) * ${aspect}))` }}
        onPointerMove={onMove}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <img src={src} alt="" draggable={false} />
        <div
          className="cropper-box"
          style={{ left: pct(value.x), top: pct(value.y), width: pct(value.w), height: pct(value.h) }}
          tabIndex={0}
          role="group"
          aria-label="Crop area. Arrow keys move it; Shift and arrow keys resize it."
          onPointerDown={begin('move')}
          onKeyDown={onKey}
        >
          {CORNERS.map((c) => (
            <span key={c} className={`cropper-handle cropper-handle--${c}`} onPointerDown={begin(c)} aria-hidden="true" />
          ))}
        </div>
      </div>
    </div>
  );
}
