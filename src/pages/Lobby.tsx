import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Avatar, Button, Card, Label, Segmented, Switch } from '../ui/components';
import { Icon } from '../ui/Icon';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { galleryUrl } from '../puzzle/gallery';
import { formatCode, isValidCode, normalizeCode, spokenCode } from '../lib/code';
import {
  ME, PARTNER, PIECE_OPTIONS, loadRoom, pieceOption, puzzleById, saveRoom, type MockRoom, type PieceCount,
} from '../data/mock';
import './lobby.css';

/** Mock only: how long until the partner "joins" a room you host. Realtime presence replaces this in step 5. */
const MOCK_JOIN_DELAY = 4000;

export function Lobby() {
  const params = useParams();
  const code = normalizeCode(params.code ?? '');
  if (!isValidCode(code)) return <Navigate to="/" replace />;
  return <LobbyRoom key={code} code={code} />;
}

function LobbyRoom({ code }: { code: string }) {
  const navigate = useNavigate();
  const [room, setRoom] = useState<MockRoom>(() => loadRoom(code));
  const [partnerReady, setPartnerReady] = useState(!room.host);
  const [copied, setCopied] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    if (partnerReady) return;
    const t = window.setTimeout(() => setPartnerReady(true), MOCK_JOIN_DELAY);
    return () => window.clearTimeout(t);
  }, [partnerReady]);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(t);
  }, [copied]);

  const puzzle = puzzleById(room.puzzleId);
  const option = pieceOption(room.count);
  const link = `${window.location.host}/r/${code}`;
  const readOnly = !room.host;

  const change = (patch: Partial<MockRoom>) => {
    const next = { ...room, ...patch };
    setRoom(next);
    saveRoom(next);
  };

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

  const start = () => navigate(`/r/${code}/play`);

  return (
    <div className="il-root page">
      <TopNav onSettings={() => setSettingsOpen(true)} />

      <main className="lobby">
        <section className="lobby-art" aria-labelledby="lobby-title">
          <h1 id="lobby-title" className="h1">{puzzle.title}</h1>
          <p className="muted lobby-sub">{room.count} pieces · {option.estimate}</p>
          <figure className="cut-preview">
            <div className="cut-frame">
              <img src={galleryUrl(puzzle.id)} alt={`${puzzle.title}, the puzzle picture`} />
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
        </section>

        <div className="lobby-side">
          <Card className="lobby-card">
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
          </Card>

          <Card className="lobby-card">
            <Label as="h2">Players</Label>
            <ul className="players">
              <li className="player">
                <Avatar name={ME.name} player="me" size={36} />
                <span className="player-name">{ME.name}{room.host ? ' (host)' : ''}</span>
                <span className="player-state player-state--me"><Icon name="check" />Ready</span>
              </li>
              <li className="player">
                <Avatar name={PARTNER.name} player="them" size={36} />
                <span className="player-name">{PARTNER.name}{room.host ? '' : ' (host)'}</span>
                {partnerReady ? (
                  <span className="player-state player-state--them"><Icon name="check" />Ready</span>
                ) : (
                  <span className="player-state">
                    Joining<span className="dots" aria-hidden="true"><i /><i /><i /></span>
                  </span>
                )}
              </li>
            </ul>
          </Card>

          <Card className="lobby-card">
            <Label as="h2">Pieces</Label>
            {readOnly && <p className="muted lobby-help">{PARTNER.name} is the host and picks these.</p>}
            <Segmented
              label="Number of pieces"
              options={PIECE_OPTIONS.map((o) => ({ value: o.count, label: String(o.count) }))}
              value={room.count}
              onChange={(count) => change({ count: count as PieceCount })}
              disabled={readOnly}
            />
            <div className="toggle-row">
              <span id="opt-rotate" className="toggle-title">Rotate pieces</span>
              <Switch checked={room.rotate} onChange={(rotate) => change({ rotate })} labelledBy="opt-rotate" disabled={readOnly} />
            </div>
            <div className="toggle-row">
              <span id="opt-edges" className="toggle-title">Sort edges first</span>
              <Switch checked={room.edgesFirst} onChange={(edgesFirst) => change({ edgesFirst })} labelledBy="opt-edges" disabled={readOnly} />
            </div>
          </Card>

          <footer className="lobby-footer">
            {room.host ? (
              partnerReady ? (
                <Button size="big" className="lobby-start" onClick={start}>Start puzzle</Button>
              ) : (
                <>
                  <p className="waiting" role="status">Waiting for {PARTNER.name} to join</p>
                  <Button variant="secondary" onClick={start}>Start anyway</Button>
                </>
              )
            ) : (
              <p className="waiting" role="status">Waiting for {PARTNER.name} to start</p>
            )}
          </footer>
        </div>
      </main>

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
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
