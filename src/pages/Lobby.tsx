import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { Avatar, Button, Card, Label, Segmented, Switch } from '../ui/components';
import { Icon } from '../ui/Icon';
import { TopNav } from '../ui/TopNav';
import { DailyEnded, useDailyOver } from './DailyEnded';
import { SettingsDialog } from '../ui/SettingsDialog';
import { NameSheet } from '../ui/NameSheet';
import { RemovePartner } from '../ui/RemovePartner';
import { loadArt } from '../engine/art';
import { orientGrid } from '../engine/build';
import { freshRecords } from '../engine/build';
import { formatCode, isValidCode, normalizeCode, spokenCode } from '../lib/code';
import { PIECE_OPTIONS, pieceOption, type PieceCount } from '../data/library';
import { backend } from '../net';
import { unlockAudio } from '../lib/feedback';
import { useRoom, type RoomError } from '../net/useRoom';
import type { RoomInfo } from '../net/types';
import './lobby.css';
import { ArtImg, usePuzzle } from '../net/photos';
import { useDailyText } from '../net/daily-puzzle';

export function Lobby() {
  const params = useParams();
  const code = normalizeCode(params.code ?? '');
  if (!isValidCode(code)) return <Navigate to="/" replace />;
  return <LobbyRoom key={code} code={code} />;
}

function LobbyRoom({ code }: { code: string }) {
  const navigate = useNavigate();
  const play = () => navigate(`/r/${code}/play`, { replace: true });
  const r = useRoom(code, { onEvent: (ev) => { if (ev.type === 'start') play(); } });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const dailyOver = useDailyOver(r.room?.dailyEdition ?? null, r.room?.status);

  // Both players move to the table when the host starts (or on return to a running room).
  useEffect(() => {
    if (r.room?.status === 'playing') play();
    if (r.room?.status === 'finished') navigate(`/r/${code}/finish`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.room?.status]);

  if (r.state.phase === 'need-name') {
    return (
      <div className="il-root page">
        <TopNav onSettings={() => setSettingsOpen(true)} />
        <NameSheet open onDone={() => {}} onCancel={() => navigate('/')} />
        <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      </div>
    );
  }
  if (r.state.phase === 'error') return <RoomProblem error={r.state.error} code={code} />;
  if (r.room?.dailyEdition && dailyOver) return <DailyEnded edition={r.room.dailyEdition} />;
  if (r.state.phase === 'joining' || !r.room) {
    return (
      <div className="il-root page">
        <TopNav onSettings={() => setSettingsOpen(true)} />
        <main className="lobby-status"><p className="muted" role="status">Opening room {formatCode(code)}…</p></main>
      </div>
    );
  }
  return <LobbyReady code={code} r={r} settingsOpen={settingsOpen} setSettingsOpen={setSettingsOpen} onStarted={play} />;
}

/** Room missing, full, or the server can't be reached. */
function RoomProblem({ error, code }: { error: RoomError; code: string }) {
  const text = {
    room_not_found: { title: `There's no room ${formatCode(code)}`, body: 'Check the code with your partner, or create a new room.' },
    room_full: { title: 'This room already has two players', body: 'Rooms are for two. Ask your partner for a new link, or start your own room.' },
    room_private: { title: 'This puzzle is private', body: "It's someone's puzzle to do on their own. Ask them to start one with you, or start your own." },
    offline: { title: "Interlock can't reach the server", body: 'Check your connection and reload the page.' },
  }[error];
  return (
    <div className="il-root page">
      <TopNav />
      <main className="lobby-status">
        <h1 className="h1">{text.title}</h1>
        <p className="muted">{text.body}</p>
        <Link className="il-btn il-btn--primary" to="/">Back to home</Link>
      </main>
    </div>
  );
}

function LobbyReady({ code, r, settingsOpen, setSettingsOpen, onStarted }: {
  code: string;
  r: ReturnType<typeof useRoom>;
  settingsOpen: boolean;
  setSettingsOpen: (v: boolean) => void;
  onStarted: () => void;
}) {
  const navigate = useNavigate();
  const room = r.room!;
  const partnerReady = r.partnerOnline;
  const partnerName = r.partner?.name ?? 'your partner';
  const [copied, setCopied] = useState(false);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);

  const puzzle = usePuzzle(room.puzzleId);
  const option = pieceOption(room.count);
  const link = `${window.location.host}/r/${code}`;
  const readOnly = !r.isHost;
  const solo = room.capacity === 1;
  const daily = room.dailyEdition;
  const dailyClue = useDailyText(daily);

  // Option changes still on their way to the database; Start waits for them.
  const pendingOptions = useRef(new Set<Promise<unknown>>());
  // Set when one failed while Start was waiting, so Start stops instead of using it.
  const optionFailed = useRef(false);
  const change = (patch: Partial<Pick<RoomInfo, 'cols' | 'rows' | 'rotation' | 'edgesFirst'>>) => {
    const next = { ...room, ...patch };
    next.count = next.cols * next.rows;
    r.setRoom(next);
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, room[k as keyof typeof patch]]));
    const p: Promise<unknown> = backend.updateRoom(room, patch)
      .catch(() => {
        // Show what the database still has, so Start can't use a setting that didn't save.
        const back = { ...roomRef.current, ...before };
        back.count = back.cols * back.rows;
        r.setRoom(back);
        optionFailed.current = true;
        setStartError("Couldn't save that setting, so it's back to what it was. Check your connection.");
      })
      .finally(() => pendingOptions.current.delete(p));
    pendingOptions.current.add(p);
  };
  const roomRef = useRef(room);
  roomRef.current = room;

  const [copyFailed, setCopyFailed] = useState(false);
  const copyLink = async () => {
    const url = `${window.location.origin}/r/${code}`;
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      ok = legacyCopy(url);
    }
    setCopied(ok);
    setCopyFailed(!ok);
  };

  const [startError, setStartError] = useState<string | null>(null);
  const start = async () => {
    if (starting) return;
    setStarting(true);
    setStartError(null);
    try {
      optionFailed.current = false;
      await Promise.allSettled([...pendingOptions.current]);
      if (optionFailed.current) { setStarting(false); return; } // the error says why; settings are back
      await startNow();
      // Open the board now; the partner moves over on the 'start' event or the room update.
      onStarted();
    } catch {
      setStartError("Couldn't start the puzzle. Check your connection and try again.");
      setStarting(false);
    }
  };
  const startNow = async () => {
    const art = await loadArt(room.puzzleId);
    // The grid follows the picture: a tall photo gets more rows than columns, so
    // pieces stay close to square.
    const grid = orientGrid(room.cols, room.rows, art.width / art.height);
    const shaped = { ...room, ...grid };
    // Save the exact settings the pieces are laid out for, so a reload cuts the same puzzle.
    await backend.updateRoom(room, { ...grid, rotation: room.rotation, edgesFirst: room.edgesFirst });
    if (grid.cols !== room.cols) r.setRoom(shaped);
    await backend.startRoom(shaped, freshRecords(art, shaped));
    r.send({ type: 'start' });
  };

  return (
    <div className="il-root page" onPointerDownCapture={unlockAudio}>
      <TopNav onSettings={() => setSettingsOpen(true)} />

      <main className="lobby">
        {daily ? (
        <section className="lobby-art lobby-daily" aria-labelledby="lobby-title">
          <h1 id="lobby-title" className="h1">{puzzle.title}</h1>
          <p className="muted lobby-sub">24 pieces · The picture stays hidden until it's solved</p>
          {dailyClue && <blockquote className="daily-clue">{dailyClue.clue}</blockquote>}
          <p className="muted">Start whenever you're ready. Your friend can join from the link while you play.</p>
        </section>
        ) : (
        <section className="lobby-art" aria-labelledby="lobby-title">
          <h1 id="lobby-title" className="h1">{puzzle.title}</h1>
          <p className="muted lobby-sub">{solo ? 'On your own · ' : ''}{room.count} pieces · {option.estimate}</p>
          <figure className="cut-preview">
            <div className="cut-frame">
              <ArtImg id={puzzle.id} alt={`${puzzle.title}, the puzzle picture`} />
              <svg
                className="cut-lines"
                viewBox={`0 0 ${option.cols} ${option.rows}`}
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {Array.from({ length: option.cols - 1 }, (_, i) => (
                  <line key={`c${i}`} x1={i + 1} y1={0} x2={i + 1} y2={option.rows} />
                ))}
                {Array.from({ length: option.rows - 1 }, (_, i) => (
                  <line key={`r${i}`} x1={0} y1={i + 1} x2={option.cols} y2={i + 1} />
                ))}
              </svg>
            </div>
            <figcaption className="muted">The lines show how the picture will be cut.</figcaption>
          </figure>
          <Button variant="secondary" className="change-puzzle" onClick={() => navigate(`/r/${code}/puzzle`)}>
            {readOnly ? 'View puzzles' : 'Change puzzle'}
          </Button>
        </section>
        )}

        <div className="lobby-side">
          {!solo && <Card className="lobby-card">
            <Label as="h2">Room code</Label>
            <p className="room-code">
              <span aria-hidden="true">{formatCode(code)}</span>
              <span className="visually-hidden">{spokenCode(code)}</span>
            </p>
            <Button variant="secondary" onClick={copyLink}>
              <Icon name={copied ? 'check' : 'link'} />
              {copied ? 'Copied' : 'Copy link'}
            </Button>
            <p className="muted lobby-help">Send {link}</p>
            {copyFailed && (
              <p className="copy-failed" role="alert">This browser blocked copying. Select the link above and copy it.</p>
            )}
          </Card>}

          {!solo && <Card className="lobby-card">
            <Label as="h2">Players</Label>
            <ul className="players">
              <li className="player">
                <Avatar name={r.name} player="me" size={36} />
                <span className="player-name">{r.name} <span className="muted">(you)</span></span>
                <span className="player-state player-state--me"><Icon name="check" />Ready</span>
              </li>
              <li className="player">
                <Avatar name={r.partner?.name ?? '?'} player="them" size={36} />
                <span className="player-name">{r.partner?.name ?? 'Your partner'}</span>
                {partnerReady ? (
                  <span className="player-state player-state--them"><Icon name="check" />Ready</span>
                ) : (
                  <span className="player-state">
                    {r.partner ? 'Away' : 'Joining'}<span className="dots" aria-hidden="true"><i /><i /><i /></span>
                  </span>
                )}
                {r.isHost && r.partner && <RemovePartner partnerName={r.partner.name} onRemove={r.removePartner} />}
              </li>
            </ul>
          </Card>}

          {!daily && <Card className="lobby-card">
            <Label as="h2">Pieces</Label>
            <Segmented
              label="Number of pieces"
              options={PIECE_OPTIONS.map((o) => ({ value: o.count, label: String(o.count) }))}
              value={room.count}
              onChange={(count) => { const o = pieceOption(count as PieceCount); change({ cols: o.cols, rows: o.rows }); }}
              disabled={readOnly}
            />
            <div className="toggle-row">
              <span className="toggle-text">
                <span id="opt-rotate" className="toggle-title">Rotate pieces</span>
                <span id="opt-rotate-hint" className="toggle-hint">Pieces start turned. Tap one to rotate it.</span>
              </span>
              <Switch checked={room.rotation} onChange={(rotation) => change({ rotation })} labelledBy="opt-rotate" describedBy="opt-rotate-hint" disabled={readOnly} />
            </div>
            <div className="toggle-row">
              <span id="opt-edges" className="toggle-title">Sort edges first</span>
              <Switch checked={room.edgesFirst} onChange={(edgesFirst) => change({ edgesFirst })} labelledBy="opt-edges" disabled={readOnly} />
            </div>
          </Card>}

          <footer className="lobby-footer">
            {startError && <p className="start-error" role="alert">{startError}</p>}
            {r.isHost ? (
              partnerReady || solo ? (
                <Button size="big" className="lobby-start" onClick={start} disabled={starting}>Start puzzle</Button>
              ) : (
                <>
                  <p className="waiting" role="status">Waiting for {partnerName} to join</p>
                  <Button variant="secondary" onClick={start} disabled={starting}>Start anyway</Button>
                </>
              )
            ) : (
              <>
                <p className="waiting" role="status">Only {r.partner?.name ?? 'the host'} can start the puzzle</p>
                <Button size="big" className="lobby-start lobby-start--locked" disabled>Start puzzle</Button>
              </>
            )}
          </footer>
        </div>
      </main>

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} partnerName={r.partner?.name} />
    </div>
  );
}

/** Fallback for browsers that block the async clipboard API. */
function legacyCopy(text: string): boolean {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}
