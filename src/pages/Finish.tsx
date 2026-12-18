import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Button, Card, Label, ToastRegion, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { NameSheet } from '../ui/NameSheet';
import { cellColors, isArtGone, loadArt, type Art } from '../engine/art';
import { buildPuzzle } from '../engine/build';
import { inGroup } from '../engine/filters';
import type { PieceRecord } from '../engine/store';
import { isValidCode, normalizeCode } from '../lib/code';
import { getName } from '../net/identity';
import { backend } from '../net';
import { useRoom } from '../net/useRoom';
import { useSettings } from '../settings';
import './finish.css';
import { goneLabel, usePuzzle } from '../net/photos';

export function Finish() {
  const code = normalizeCode(useParams().code ?? '');
  if (!isValidCode(code)) return <Navigate to="/" replace />;
  return <FinishRoom key={code} code={code} />;
}

function duration(from: string | null, to: string | null): string {
  if (!from || !to) return '–';
  const s = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

const CONFETTI = ['var(--me)', 'var(--them)', 'var(--accent)', 'var(--ink-2)'];

function FinishRoom({ code }: { code: string }) {
  const navigate = useNavigate();
  const toast = useToast();
  const [settings] = useSettings();
  const [rematchEvent, setRematchEvent] = useState<string | null>(null);
  const [rematchBusy, setRematchBusy] = useState(false);
  const r = useRoom(code, { onEvent: (ev) => { if (ev.type === 'rematch') setRematchEvent(ev.code); } });
  const room = r.room;
  // Saved on the room, so it survives reloads and reaches a partner who wasn't on this screen yet.
  const rematch = room?.rematchCode ?? rematchEvent;
  const puzzle = usePuzzle(room?.puzzleId);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [art, setArt] = useState<Art | null>(null);
  // The owner deleted the photo: the stats stay, the picture and anything needing it go.
  const [artGone, setArtGone] = useState(false);
  const [pieces, setPieces] = useState<PieceRecord[]>([]);
  const [replaying, setReplaying] = useState(false);

  useEffect(() => {
    if (!room) return;
    if (room.status !== 'finished') { navigate(`/r/${code}/play`, { replace: true }); return; }
    loadArt(room.puzzleId).then(setArt, (e) => setArtGone(isArtGone(e)));
    backend.loadPieces(room.id).then(setPieces);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [room?.id, room?.status]);

  const puzzleShape = useMemo(() => (art && room ? buildPuzzle(art, room) : null), [art, room]);

  /** "mostly sky": the group each player placed most of (edges count as a group). */
  const mostly = useMemo(() => {
    if (!art || !room || !pieces.length || !puzzleShape) return new Map<string, string>();
    const tones = cellColors(art, room.cols, room.rows);
    const groups = [
      { name: 'edges', test: (i: number) => puzzleShape.cut.pieces[i].isEdge },
      ...puzzle.groups.map((g) => ({ name: g.name.toLowerCase(), test: (i: number) => inGroup(g.rule, i, room, tones[i]) })),
    ];
    const out = new Map<string, string>();
    for (const uid of new Set(pieces.map((p) => p.placedBy).filter(Boolean) as string[])) {
      const own = pieces.filter((p) => p.placedBy === uid).map((p) => p.idx);
      let best = { name: '', n: 0 };
      for (const g of groups) {
        const n = own.filter(g.test).length;
        if (n > best.n) best = { name: g.name, n };
      }
      if (best.name) out.set(uid, best.name);
    }
    return out;
  }, [art, room, pieces, puzzleShape, puzzle.groups]);

  if (r.state.phase === 'need-name') return <NameSheet open onDone={() => {}} onCancel={() => navigate('/')} />;
  if (r.state.phase === 'error') return <Navigate to={`/r/${code}`} replace />;
  // A Daily's finish is its result on /daily (with the week and Share).
  if (room?.dailyEdition) return <Navigate to="/daily" replace state={{ finishedEdition: room.dailyEdition }} />;

  const me = r.players.find((p) => p.userId === r.me);
  const partner = r.partner;
  const count = (uid?: string) => (uid ? pieces.filter((p) => p.placedBy === uid).length || r.players.find((p) => p.userId === uid)?.placedCount || 0 : 0);
  const myCount = count(me?.userId);
  const theirCount = count(partner?.userId);
  // Nobody else joined or placed a piece: no "together", and Rematch becomes Play again.
  const solo = room?.capacity === 1 || (!partner && !pieces.some((p) => p.placedBy && p.placedBy !== r.me));
  const total = room?.count ?? 0;
  const bestStreak = Math.max(0, ...r.players.map((p) => p.bestStreak));
  const lastBy = room?.lastPieceBy === r.me ? 'You' : room?.lastPieceBy ? partner?.name ?? 'Your partner' : null;
  const reduce = settings.reduceMotion;
  const line = (name: string, n: number, uid?: string) =>
    `${name} ${n} ${n === 1 ? 'piece' : 'pieces'}${uid && mostly.get(uid) ? `, mostly ${mostly.get(uid)}` : ''}`;

  const startRematch = async () => {
    if (rematch) { navigate(`/r/${rematch}`); return; }
    if (!room || rematchBusy) return;
    setRematchBusy(true);
    try {
      const next = await backend.createRoom(
        { puzzleId: room.puzzleId, cols: room.cols, rows: room.rows, rotation: room.rotation, edgesFirst: room.edgesFirst, capacity: room.capacity },
        getName() || 'Player',
      );
      // If the partner asked at the same moment, theirs wins and this one goes.
      const won = await backend.claimRematch(room.id, next.code);
      if (won !== next.code) await backend.deleteRoom(next.id).catch(() => {});
      else r.send({ type: 'rematch', code: won });
      navigate(`/r/${won}`);
    } catch {
      toast.show('Couldn’t start the rematch. Try again.');
      setRematchBusy(false);
    }
  };

  const shareImage = async () => {
    if (!art) return;
    const c = document.createElement('canvas');
    c.width = art.width;
    c.height = art.height;
    c.getContext('2d')!.drawImage(art.source, 0, 0);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.92));
    if (!blob) return;
    const file = new File([blob], `${puzzle.title}.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: puzzle.title, text: solo ? 'I finished it on Interlock.' : 'We finished it together on Interlock.' }); } catch { /* closed */ }
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast.show('Image saved to your downloads');
  };

  const aspect = art ? art.width / art.height : 1.5;

  return (
    <div className="il-root page">
      <TopNav onSettings={() => setSettingsOpen(true)} />
      <main className="finish">
        <div className="finish-art" style={{ aspectRatio: String(aspect) }}>
          <div className="finish-frame">
          {artGone && <span className="art-gone"><Icon name="image" />{goneLabel(room?.puzzleId ?? '')}</span>}
          {art && puzzleShape && (replaying ? (
            <Replay art={art} shape={puzzleShape} pieces={pieces} onDone={() => setReplaying(false)} />
          ) : (
            <>
              <svg className="finish-svg" viewBox={`0 0 ${puzzleShape.cut.boardW} ${puzzleShape.cut.boardH}`} aria-label={`${puzzle.title}, finished`} role="img">
                <image href={art.url} width={puzzleShape.cut.boardW} height={puzzleShape.cut.boardH} preserveAspectRatio="none" />
                <g className={`finish-seams${reduce ? ' is-reduced' : ''}`}>
                  {puzzleShape.cut.pieces.map((p) => (
                    <path key={p.idx} d={p.d} transform={`translate(${p.col * puzzleShape.cut.cw} ${p.row * puzzleShape.cut.ch})`} />
                  ))}
                </g>
              </svg>
              {!reduce && <div className="finish-sweep" aria-hidden="true" />}
            </>
          ))}
          </div>
          {!reduce && !artGone && (
            <div className="confetti" aria-hidden="true">
              {Array.from({ length: 16 }, (_, i) => (
                <i
                  key={i}
                  style={{
                    left: `${4 + ((i * 61) % 92)}%`,
                    background: CONFETTI[i % 4],
                    animationDuration: `${2.4 + ((i * 7) % 13) / 10}s`,
                    animationDelay: `${0.2 + ((i * 5) % 9) / 10}s`,
                  }}
                />
              ))}
            </div>
          )}
        </div>

        <section className="finish-side" aria-labelledby="finish-title">
          <Label>{solo ? 'Finished' : 'Finished together'}</Label>
          <h1 id="finish-title" className="finish-heading">{puzzle.title}</h1>
          <p className="finish-lead">
            {lastBy ? `${lastBy} placed the last piece. ` : ''}{artGone ? '' : 'The seams fade so you see the whole picture.'}
          </p>

          <div className="stats">
            <Card className="stat"><p className="stat-label">Time</p><p className="stat-value">{duration(room?.startedAt ?? null, room?.finishedAt ?? null)}</p></Card>
            <Card className="stat"><p className="stat-label">Pieces</p><p className="stat-value">{total}</p></Card>
            <Card className="stat"><p className="stat-label">Best streak</p><p className="stat-value">{bestStreak} <span>snaps</span></p></Card>
          </div>

          {!solo && <Card className="who">
            <Label as="h2">Who placed what</Label>
            <div className="who-bar" role="img" aria-label={`You placed ${myCount}, ${partner?.name ?? 'your partner'} placed ${theirCount}`}>
              <span className="seg-me" style={{ flex: myCount }} />
              <span className="seg-them" style={{ flex: theirCount }} />
            </div>
            <p className="who-line"><i className="dot-me" />{line('You', myCount, me?.userId)}</p>
            {partner && <p className="who-line"><i className="dot-them" />{line(partner.name, theirCount, partner.userId)}</p>}
          </Card>}

          <div className="finish-actions">
            <Button onClick={() => navigate('/')}>Play another</Button>
            {(!artGone || rematch) && (
              <Button variant="secondary" onClick={startRematch} disabled={rematchBusy}>
                {rematch ? 'Join the rematch' : solo ? 'Play this one again' : `Rematch with ${partner?.name ?? 'your partner'}`}
              </Button>
            )}
            {!artGone && <Button variant="secondary" onClick={shareImage}><Icon name="share" />Share image</Button>}
            {!artGone && (
              <Button variant="secondary" onClick={() => setReplaying(true)} disabled={replaying || !pieces.some((p) => p.placedAt)}>
                Watch the replay
              </Button>
            )}
          </div>
          {artGone && <p className="muted finish-gone">The photo for this puzzle was deleted, so it can't be played again.</p>}
        </section>
      </main>
      <ToastRegion message={toast.message} />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} partnerName={partner?.name} />
    </div>
  );
}

/** The pieces going in, in the order they were placed, over about 8 seconds. */
function Replay({ art, shape, pieces, onDone }: {
  art: Art;
  shape: ReturnType<typeof buildPuzzle>;
  pieces: PieceRecord[];
  onDone: () => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const c = ref.current!;
    const { cut } = shape;
    const k = c.width / cut.boardW;
    const ctx = c.getContext('2d')!;
    const order = [...pieces].sort((a, b) => (a.placedAt ?? 0) - (b.placedAt ?? 0));
    const paths = cut.pieces.map((p) => new Path2D(p.d));
    const ms = Math.min(8000, Math.max(3000, order.length * 40));
    let raf = 0;
    let drawn = 0;
    const t0 = performance.now();
    ctx.fillStyle = getComputedStyle(c).getPropertyValue('--board-fill').trim() || '#E9DFCF';
    ctx.fillRect(0, 0, c.width, c.height);
    const tick = (now: number) => {
      const upto = Math.min(order.length, Math.ceil(((now - t0) / ms) * order.length));
      for (; drawn < upto; drawn++) {
        const p = cut.pieces[order[drawn].idx];
        ctx.save();
        ctx.setTransform(k, 0, 0, k, p.col * cut.cw * k, p.row * cut.ch * k);
        ctx.clip(paths[p.idx]);
        ctx.drawImage(art.source, -p.col * cut.cw, -p.row * cut.ch, cut.boardW, cut.boardH);
        ctx.restore();
      }
      if (drawn < order.length) raf = requestAnimationFrame(tick);
      else window.setTimeout(() => done.current(), 900);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [art, shape, pieces]);
  return <canvas ref={ref} className="finish-replay" width={1440} height={Math.round(1440 * shape.cut.boardH / shape.cut.boardW)} aria-label="Replay of the pieces going in" role="img" />;
}
