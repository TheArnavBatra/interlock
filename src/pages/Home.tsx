import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Avatar, Button, Card, Label, ToastRegion, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { usePuzzle } from '../net/photos';
import { PuzzleLibrary } from '../ui/PuzzleLibrary';
import { useCreateRoom } from './useCreateRoom';
import { artUrl } from '../engine/art';
import { isValidCode, normalizeCode } from '../lib/code';
import { backend, type RecentRoom } from '../net';
import './home.css';

function progressWord(done: number, total: number): string {
  const f = total ? done / total : 0;
  if (f === 0) return 'Not started';
  if (f < 0.4) return 'Just getting going';
  if (f < 0.6) return 'Half done';
  if (f < 0.9) return 'Nearly there';
  return 'Almost finished';
}

export function Home() {
  const navigate = useNavigate();
  const location = useLocation();
  // A message from another screen, e.g. "Alex removed you from Harbour at dusk."
  const [notice, setNotice] = useState<string | null>(() => (location.state as { notice?: string } | null)?.notice ?? null);
  useEffect(() => {
    if (notice) navigate('.', { replace: true, state: null }); // don't show it again on reload
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [code, setCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  const toast = useToast();
  const { create, dialogs } = useCreateRoom(toast.show);
  const [recent, setRecent] = useState<RecentRoom | null>(null);

  useEffect(() => { backend.recentRoom().then(setRecent).catch(() => {}); }, []);

  const join = (e: FormEvent) => {
    e.preventDefault();
    const c = normalizeCode(code);
    if (!isValidCode(c)) {
      setJoinError('Room codes are 6 letters and numbers, like KQ7 4HM.');
      return;
    }
    navigate(`/r/${c}`);
  };

  const recentPuzzle = usePuzzle(recent?.puzzleId);
  const continuePuzzle = recent && recentPuzzle;

  return (
    <div className="il-root page">
      <TopNav active="library" onSettings={() => setSettingsOpen(true)} />

      <main>
        {notice && (
          <div className="home-notice" role="status">
            <p>{notice}</p>
            <button type="button" className="home-notice-close" onClick={() => setNotice(null)} aria-label="Dismiss">
              <Icon name="close" />
            </button>
          </div>
        )}
        <section className="hero">
          <div className="hero-copy">
            <Label>Two players · real time · no download</Label>
            <h1 className="display">Solve a jigsaw together, from anywhere.</h1>
            <p className="hero-body">
              Make a room, send the link, and you both see every piece move. Sign in with Google or your email to play.
            </p>
            <div className="hero-actions">
              <Button size="hero" onClick={() => navigate('/new')}>Create a room</Button>
              <form className="join" onSubmit={join} noValidate>
                <label htmlFor="room-code" className="visually-hidden">Room code</label>
                <input
                  id="room-code"
                  className="join-input"
                  value={code}
                  maxLength={7}
                  placeholder="Room code"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-invalid={joinError ? true : undefined}
                  aria-describedby={joinError ? 'join-error' : undefined}
                  onChange={(e) => { setCode(e.target.value.toUpperCase()); setJoinError(null); }}
                />
                <Button type="submit" variant="secondary" size="hero">Join</Button>
              </form>
            </div>
            {joinError && <p id="join-error" className="join-error" role="alert">{joinError}</p>}
          </div>

          {recent && continuePuzzle && (
            <Card className="continue">
              <img className="continue-art" src={artUrl(continuePuzzle.id)} alt="" />
              <div className="continue-body">
                {recent.partnerName && (
                  <span className="presence-pill">
                    <Avatar name={recent.partnerName} player="them" size={22} />
                    With {recent.partnerName}
                  </span>
                )}
                <h2 className="continue-title">{continuePuzzle.title}</h2>
                <p className="muted">{progressWord(recent.done, recent.total)} · {recent.done} of {recent.total} pieces</p>
                <div className="continue-actions">
                  <Button onClick={() => navigate(`/r/${recent.code}`)}>Jump back in</Button>
                  <Link to="/puzzles" className="continue-all">See all your puzzles</Link>
                </div>
              </div>
            </Card>
          )}
        </section>

        <section className="library" id="library" aria-labelledby="library-title">
          <PuzzleLibrary
            titleId="library-title"
            title="Pick a puzzle"
            onPick={(id) => create(id)}
            actionLabel={(t) => `Start a room with ${t}`}
            onError={toast.show}
          />
        </section>
      </main>

      <ToastRegion message={toast.message} />
      {dialogs}
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
