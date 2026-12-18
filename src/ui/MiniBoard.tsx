import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { cutPuzzle } from '../engine/cut';
import { artUrl } from '../engine/art';
import { mulberry32 } from '../lib/rng';
import './mini-board.css';

/**
 * A small table where two cursors put today's puzzle together on their own: what a
 * game looks like, for someone who hasn't played yet. 12 pieces; still (part done)
 * when motion is reduced.
 */
const COLS = 4, ROWS = 3;
const W = 560, H = 372;              // the table
const BW = 330, BH = 220;            // the board (3:2, like the library pictures)
const BX = (W - BW) / 2, BY = 22;
const CW = BW / COLS, CH = BH / ROWS;
/** Where loose pieces wait: down the sides and along the bottom, clear of the edges (tabs reach 20 out). */
const SLOTS: [number, number][] = [
  [24, 22], [30, 116], [22, 210], [W - CW - 24, 18], [W - CW - 30, 114], [W - CW - 22, 208],
  [BX + 6, BY + BH + 26], [BX + CW + 36, BY + BH + 34], [BX + 2 * CW + 62, BY + BH + 22],
];
const START_PLACED = 4;
const REDUCED_PLACED = 7;

type Who = 'me' | 'them';
interface Piece { x: number; y: number; placed: boolean; held: boolean }
interface Cursor { x: number; y: number }

const target = (i: number) => ({ x: BX + (i % COLS) * CW, y: BY + Math.floor(i / COLS) * CH });
const centre = (p: { x: number; y: number }) => ({ x: p.x + CW / 2, y: p.y + CH / 2 });

/**
 * A new deal: `placed` random pieces already in, the rest in shuffled slots.
 * `layers` is the drawing order: pieces already in, then in the order they'll go in,
 * so a carried piece passes over the ones placed before it. It stays fixed for the
 * round, because moving an SVG node would cut its glide short.
 */
function deal(seed: number, placed: number): { pieces: Piece[]; order: number[]; layers: number[] } {
  const rnd = mulberry32(seed);
  const shuffle = <T,>(a: T[]) => {
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const idx = shuffle(Array.from({ length: COLS * ROWS }, (_, i) => i));
  const inPlace = new Set(idx.slice(0, placed));
  const slots = shuffle([...SLOTS]);
  let s = 0;
  const pieces = Array.from({ length: COLS * ROWS }, (_, i) => {
    if (inPlace.has(i)) return { ...target(i), placed: true, held: false };
    const [x, y] = slots[s++ % slots.length];
    return { x, y, placed: false, held: false };
  });
  return { pieces, order: idx.slice(placed), layers: idx };
}

export function MiniBoard({ puzzleId, title, reduce }: { puzzleId: string; title: string; reduce: boolean }) {
  const uid = useId().replace(/:/g, '');
  const cut = useMemo(() => cutPuzzle(BW, BH, COLS, ROWS, 7), []);
  const art = artUrl(puzzleId);
  const [round, setRound] = useState(0);
  const first = useMemo(() => deal(11 + round, reduce ? REDUCED_PLACED : START_PLACED), [round, reduce]);
  const [pieces, setPieces] = useState<Piece[]>(first.pieces);
  const [cursors, setCursors] = useState<Record<Who, Cursor>>({ me: { x: 70, y: 330 }, them: { x: W - 60, y: 40 } });
  const [hidden, setHidden] = useState(false); // between rounds: fade out, re-deal, fade in
  const timers = useRef<number[]>([]);

  useEffect(() => {
    setPieces(first.pieces);
    if (reduce) return;
    const later = (ms: number, fn: () => void) => { timers.current.push(window.setTimeout(fn, ms)); };
    later(950, () => setHidden(false)); // a new round fades in once its pieces have moved to their slots
    let t = 1300;
    first.order.forEach((i, n) => {
      const who: Who = n % 2 === 0 ? 'me' : 'them';
      const from = centre(first.pieces[i]);
      const to = centre(target(i));
      // Reach for the piece, carry it home, let go.
      later(t, () => setCursors((c) => ({ ...c, [who]: { x: from.x + 6, y: from.y + 4 } })));
      later(t + 750, () => {
        setPieces((ps) => ps.map((p, k) => (k === i ? { ...target(i), placed: false, held: true } : p)));
        setCursors((c) => ({ ...c, [who]: { x: to.x + 6, y: to.y + 4 } }));
      });
      later(t + 1800, () => setPieces((ps) => ps.map((p, k) => (k === i ? { ...p, placed: true, held: false } : p))));
      t += 1150; // the other player starts reaching while this one is still carrying
    });
    later(t + 2800, () => setHidden(true));
    later(t + 3300, () => setRound((r) => r + 1));
    return () => { timers.current.forEach(clearTimeout); timers.current = []; };
  }, [first, reduce]);

  return (
    <svg
      className={`mini-board${hidden ? ' is-hidden' : ''}${reduce ? ' is-still' : ''}`}
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={`Two players putting ${title} together`}
    >
      <defs>
        {cut.pieces.map((p) => (
          <clipPath key={p.idx} id={`${uid}-c${p.idx}`}><path d={p.d} /></clipPath>
        ))}
      </defs>
      <rect className="mb-board" x={BX} y={BY} width={BW} height={BH} rx={4} />
      {art && <image href={art} x={BX} y={BY} width={BW} height={BH} opacity={0.12} preserveAspectRatio="none" />}

      {first.layers
        .map((i) => ({ p: cut.pieces[i], s: pieces[i] }))
        .map(({ p, s }) => (
          <g
            key={p.idx}
            className={`mb-piece${s.placed ? ' is-placed' : s.held ? ' is-held' : ''}`}
            style={{ transform: `translate(${s.x}px, ${s.y}px)` }}
          >
            {art && (
              <image
                href={art}
                x={-p.col * CW}
                y={-p.row * CH}
                width={BW}
                height={BH}
                preserveAspectRatio="none"
                clipPath={`url(#${uid}-c${p.idx})`}
              />
            )}
            <path className="mb-seam" d={p.d} />
          </g>
        ))}

      {!reduce && (['me', 'them'] as Who[]).map((who) => (
        <g key={who} className={`mb-cursor mb-${who}`} style={{ transform: `translate(${cursors[who].x}px, ${cursors[who].y}px)` }}>
          <path d="M0 0 L0 17 L4.5 13 L7.5 20 L10.5 18.6 L7.6 12 L13 12 Z" />
          <rect x={12} y={18} width={who === 'me' ? 34 : 44} height={17} rx={8.5} />
          <text x={who === 'me' ? 29 : 34} y={30}>{who === 'me' ? 'You' : 'Friend'}</text>
        </g>
      ))}
    </svg>
  );
}
