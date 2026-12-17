import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Button, Card, Chip, Label } from '../ui/components';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { galleryUrl } from '../puzzle/gallery';
import { generateCode, isValidCode, normalizeCode } from '../lib/code';
import { DAILY, PARTNER, PUZZLES, UNFINISHED, puzzleById, saveRoom, type Puzzle } from '../data/mock';
import './home.css';

const FILTERS = ['All', 'Quick', 'under 20 min', 'Your photos'] as const;
type Filter = (typeof FILTERS)[number];

function matches(p: Puzzle, f: Filter): boolean {
  if (f === 'All') return true;
  if (f === 'Quick') return !!p.quick;
  if (f === 'under 20 min') return !!p.under20;
  return false; // Your photos: none until uploads exist
}

export function Home() {
  const navigate = useNavigate();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [filter, setFilter] = useState<Filter>('All');
  const [code, setCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  const createRoom = (puzzle: Puzzle = DAILY) => {
    const roomCode = generateCode();
    saveRoom({ code: roomCode, puzzleId: puzzle.id, host: true, count: 120, rotate: false, edgesFirst: true });
    navigate(`/r/${roomCode}`);
  };

  const join = (e: FormEvent) => {
    e.preventDefault();
    const c = normalizeCode(code);
    if (!isValidCode(c)) {
      setJoinError('Room codes are 6 letters and numbers, like KQ7 4HM.');
      return;
    }
    navigate(`/r/${c}`);
  };

  const continuePuzzle = puzzleById(UNFINISHED.puzzleId);
  const shown = PUZZLES.filter((p) => matches(p, filter));

  return (
    <div className="il-root page">
      <TopNav active="library" onSettings={() => setSettingsOpen(true)} />

      <main>
        <section className="hero">
          <div className="hero-copy">
            <Label>Two players · real time · no download</Label>
            <h1 className="display">Solve a jigsaw together, from anywhere.</h1>
            <p className="hero-body">
              Make a room, send the link, and you both see every piece move. Your friend doesn't need an account.
            </p>
            <div className="hero-actions">
              <Button size="hero" onClick={() => createRoom()}>Create a room</Button>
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

          {UNFINISHED && (
            <Card className="continue">
              <img className="continue-art" src={galleryUrl(continuePuzzle.id)} alt="" />
              <div className="continue-body">
                {UNFINISHED.partnerHere && (
                  <span className="presence-pill">
                    <Avatar name={PARTNER.name} player="them" size={22} />
                    {PARTNER.name} is in the room
                  </span>
                )}
                <h2 className="continue-title">{continuePuzzle.title}</h2>
                <p className="muted">Half done · {UNFINISHED.done} of {UNFINISHED.total} pieces</p>
                <Button onClick={() => navigate(`/r/${UNFINISHED.code}`)}>Jump back in</Button>
              </div>
            </Card>
          )}
        </section>

        <section className="library" id="library" aria-labelledby="library-title">
          <div className="library-head">
            <h2 id="library-title" className="h2">Pick a puzzle</h2>
            <div className="chips" role="group" aria-label="Filter puzzles">
              {FILTERS.map((f) => (
                <Chip key={f} selected={filter === f} onClick={() => setFilter(f)}>{f}</Chip>
              ))}
            </div>
          </div>

          {shown.length > 0 ? (
            <ul className="grid">
              {shown.map((p) => (
                <li key={p.id} id={p.daily ? 'daily' : undefined}>
                  <Card className="puzzle-card" onClick={() => createRoom(p)} aria-label={`Start a room with ${p.title}`}>
                    <div className="puzzle-art">
                      <img src={galleryUrl(p.id)} alt="" />
                      {p.daily && <span className="today-pill">Today</span>}
                    </div>
                    <div className="puzzle-meta">
                      <p className="puzzle-title">{p.title}</p>
                      <p className="muted">{p.style} · 48 to 500 pieces</p>
                    </div>
                  </Card>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty">Photos you upload will show up here.</p>
          )}
        </section>
      </main>

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
