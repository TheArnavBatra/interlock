import { useEffect, useRef } from 'react';
import { Icon } from '../ui/Icon';
import type { Player } from '../ui/components';

/** Overlays drawn in table units, scaled by `k` (table units per screen px) to keep spec pixel sizes. */

export interface CursorTarget { x: number; y: number; at: number }

/**
 * Partner cursor (spec §5): 22px arrow in --them with a 1.5px white stroke and a name pill at (18, 18).
 * Lerps about 0.25 per frame toward the latest update and hides after 5s without one.
 */
export function PartnerCursor({ target, name, unitsPerPx }: {
  target: React.MutableRefObject<CursorTarget | null>;
  name: string;
  unitsPerPx: () => number;
}) {
  const ref = useRef<SVGGElement>(null);
  useEffect(() => {
    let raf = 0;
    let cur: { x: number; y: number } | null = null;
    const tick = () => {
      const g = ref.current;
      const t = target.current;
      if (g) {
        const fresh = t && performance.now() - t.at < 5000;
        if (t && fresh) {
          cur = cur ? { x: cur.x + (t.x - cur.x) * 0.25, y: cur.y + (t.y - cur.y) * 0.25 } : { x: t.x, y: t.y };
          g.setAttribute('transform', `translate(${cur.x} ${cur.y}) scale(${unitsPerPx()})`);
        }
        g.style.opacity = fresh ? '1' : '0';
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, unitsPerPx]);

  const w = Math.round(name.length * 7.4 + 22);
  return (
    <g ref={ref} className="partner-cursor" aria-hidden="true" style={{ opacity: 0 }}>
      <path d="M0 0 L0 18 L5 13.5 L8.6 21 L11.6 19.6 L8 12.4 L14.6 12.4 Z" className="cursor-arrow" />
      <g transform="translate(18 18)">
        <rect width={w} height={24} rx={12} className="cursor-pill" />
        <text x={11} y={16} className="cursor-name">{name}</text>
      </g>
    </g>
  );
}

export interface Fx {
  id: number;
  kind: 'ping' | 'heart' | 'sparkle' | 'smile' | 'hint';
  x: number;
  y: number;
  player: Player;
  k: number;
  /** A hint's outline: the size of the slot (x, y is its top-left corner). */
  w?: number;
  h?: number;
}

/** Ping rings (80px, 0.3 → 1.6, 1.3s) and reaction bubbles (44px, pop and rise 46px, 1.6s). */
export function Effects({ items, onDone }: { items: Fx[]; onDone: (id: number) => void }) {
  return (
    <>
      {items.map((f) => f.kind === 'hint' ? (
        <rect key={f.id} x={f.x} y={f.y} width={f.w} height={f.h} rx={6} className="fx-hint" aria-hidden="true"
          onAnimationEnd={() => onDone(f.id)} />
      ) : (
        <g key={f.id} transform={`translate(${f.x} ${f.y}) scale(${f.k})`} aria-hidden="true">
          {f.kind === 'ping' ? (
            <circle r={40} className={`fx-ping fx-${f.player}`} onAnimationEnd={() => onDone(f.id)} />
          ) : (
            <g className={`fx-react fx-${f.player}`} onAnimationEnd={(e) => { if (e.target === e.currentTarget) onDone(f.id); }}>
              <circle r={22} />
              <svg x={-11} y={-11} width={22} height={22}>
                <Icon name={f.kind} />
              </svg>
            </g>
          )}
        </g>
      ))}
    </>
  );
}
