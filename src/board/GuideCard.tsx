import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from '../ui/Icon';
import './guide-card.css';

const KEY = 'interlock:guide-card';
const GAP = 12; // keep clear of the table's edges
type Saved = { x: number; y: number; min: boolean };

function load(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (s && typeof s.x === 'number' && typeof s.y === 'number') return { x: s.x, y: s.y, min: !!s.min };
  } catch { /* fall through */ }
  return { x: 1, y: 0, min: false }; // top right
}

/**
 * The picture guide "on the side": a small card over the table with the whole
 * picture. Drag it by its bar, minimise it to a pill. Where it sits and whether
 * it's minimised is this device's own choice, kept between visits.
 */
export function GuideCard({ artUrl, title }: { artUrl: string; title: string }) {
  const [pos, setPos] = useState<Saved>(load);
  const card = useRef<HTMLDivElement>(null);
  const drag = useRef<{ dx: number; dy: number; id: number } | null>(null);

  const [px, setPx] = useState<{ left: number; top: number } | null>(null);

  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(pos)); }, [pos]);

  // Turn the 0–1 position into pixels from the real sizes, and again whenever the table or card resizes.
  useLayoutEffect(() => {
    const el = card.current, parent = el?.parentElement;
    if (!el || !parent) return;
    const update = () => {
      const freeW = Math.max(0, parent.clientWidth - el.offsetWidth - 2 * GAP);
      const freeH = Math.max(0, parent.clientHeight - el.offsetHeight - 2 * GAP);
      setPx({ left: GAP + freeW * pos.x, top: GAP + freeH * pos.y });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(parent);
    ro.observe(el);
    return () => ro.disconnect();
  }, [pos]);

  // x and y are 0–1 of the free space in the table, so the card stays inside it when the window resizes.
  const place = (clientX: number, clientY: number, dx: number, dy: number) => {
    const el = card.current, box = el?.parentElement?.getBoundingClientRect();
    if (!el || !box) return;
    const freeW = Math.max(1, box.width - el.offsetWidth - 2 * GAP), freeH = Math.max(1, box.height - el.offsetHeight - 2 * GAP);
    const x = Math.min(1, Math.max(0, (clientX - box.left - dx - GAP) / freeW));
    const y = Math.min(1, Math.max(0, (clientY - box.top - dy - GAP) / freeH));
    setPos((p) => ({ ...p, x, y }));
  };

  const onDown = (e: ReactPointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const r = card.current!.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  };
  const onMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (d && d.id === e.pointerId) place(e.clientX, e.clientY, d.dx, d.dy);
  };
  const onUp = () => { drag.current = null; };

  const style = px ? { left: px.left, top: px.top } : { visibility: 'hidden' as const };

  if (pos.min) {
    return (
      <div ref={card} className="guide-card guide-card--min" style={style}>
        <button type="button" className="guide-pill" onClick={() => setPos((p) => ({ ...p, min: false }))} aria-label="Show the picture">
          <img src={artUrl} alt="" />
          Picture
        </button>
      </div>
    );
  }

  return (
    <div ref={card} className="guide-card" style={style} role="figure" aria-label={`${title}, the whole picture`}>
      <div className="guide-bar" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <span className="guide-grip" aria-hidden="true" />
        <span className="guide-name">Picture</span>
        <button type="button" className="guide-min" onClick={() => setPos((p) => ({ ...p, min: true }))} aria-label="Minimise the picture">
          <Icon name="minus" />
        </button>
      </div>
      <img className="guide-img" src={artUrl} alt="" draggable={false} />
    </div>
  );
}
