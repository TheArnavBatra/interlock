import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Avatar, Button, Card, Chip, Label, ToastRegion, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { NameSheet } from '../ui/NameSheet';
import { ResumeDialog } from '../ui/ResumeDialog';
import { PhotoNameSheet, type PhotoNameError } from '../ui/PhotoNameSheet';
import type { MyPhoto, MyRoom } from '../net/types';
import { rememberPhotoTitles, usePuzzle } from '../net/photos';
import { artUrl } from '../engine/art';
import { isValidCode, normalizeCode } from '../lib/code';
import { downscale } from '../lib/photo';
import { DAILY, PUZZLES, pieceOption, puzzleById, type Puzzle } from '../data/library';
import { backend, isLocalMode, type RecentRoom } from '../net';
import { getName } from '../net/identity';
import './home.css';

const FILTERS = ['All', 'Quick', 'under 20 min', 'Your photos'] as const;
type Filter = (typeof FILTERS)[number];

function matches(p: Puzzle, f: Filter): boolean {
  if (f === 'All') return true;
  if (f === 'Quick') return !!p.quick;
  if (f === 'under 20 min') return !!p.under20;
  return false; // Your photos are listed separately
}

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
  const [filter, setFilter] = useState<Filter>('All');
  const [code, setCode] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  const toast = useToast();
  const [askName, setAskName] = useState<string | null>(null); // puzzle waiting on a name
  const [busy, setBusy] = useState(false);
  // Unfinished rooms with the picture you just picked: offer those first.
  const [going, setGoing] = useState<{ puzzleId: string; rooms: MyRoom[] } | null>(null);
  const [recent, setRecent] = useState<RecentRoom | null>(null);
  const [photos, setPhotos] = useState<MyPhoto[]>([]);
  // A picked photo waiting for its name.
  const [picked, setPicked] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<PhotoNameError>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => { backend.recentRoom().then(setRecent).catch(() => {}); }, []);
  useEffect(() => {
    backend.myPhotos().then((ps) => {
      rememberPhotoTitles(Object.fromEntries(ps.map((p) => [p.puzzleId, p.name])));
      setPhotos(ps);
    }).catch(() => {});
  }, []);

  const createRoom = async (puzzleId: string = DAILY.id, fresh = false) => {
    if (!getName()) { setAskName(puzzleId); return; }
    setBusy(true);
    if (!fresh) {
      // Any piece count counts: it's the same picture.
      const mine = await backend.myRooms().catch(() => [] as MyRoom[]);
      const same = mine.filter((r) => r.puzzleId === puzzleId && r.status !== 'finished');
      if (same.length) {
        setGoing({ puzzleId, rooms: same });
        setBusy(false);
        return;
      }
    }
    try {
      const o = pieceOption(120);
      const room = await backend.createRoom({ puzzleId, cols: o.cols, rows: o.rows, rotation: false, edgesFirst: true }, getName());
      navigate(`/r/${room.code}`);
    } catch {
      toast.show("Couldn't create a room. Check your connection and try again.");
      setBusy(false);
    }
  };

  const addPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { toast.show('Pick a photo: JPEG, PNG or HEIC.'); return; }
    setUploadError(null);
    setPicked(file);
  };

  const nameTaken = (name: string) => photos.some((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());

  const uploadPicked = async (name: string) => {
    if (!picked) return;
    setUploading(true);
    setUploadError(null);
    try {
      // Local mode keeps photos in browser storage, which is small, so they shrink further.
      const blob = await downscale(picked, isLocalMode ? 1400 : 2400, isLocalMode ? 0.8 : 0.88);
      const puzzleId = await backend.uploadPhoto(blob, name);
      rememberPhotoTitles({ [puzzleId]: name });
      setPhotos((ps) => [{ puzzleId, name }, ...ps]);
      setPicked(null);
      createRoom(puzzleId);
    } catch (err) {
      setUploadError((err as Error).message === 'name_taken' ? 'taken' : 'failed');
    } finally {
      setUploading(false);
    }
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

  const recentPuzzle = usePuzzle(recent?.puzzleId);
  const continuePuzzle = recent && recentPuzzle;
  const goingPuzzle = usePuzzle(going?.puzzleId);
  const photoPuzzles = photos.map((p) => puzzleById(p.puzzleId));
  const shown = filter === 'Your photos' ? photoPuzzles : PUZZLES.filter((p) => matches(p, filter));
  const showAdd = filter === 'All' || filter === 'Your photos';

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
              <Button size="hero" onClick={() => createRoom()} disabled={busy}>Create a room</Button>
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
          <div className="library-head">
            <h2 id="library-title" className="h2">Pick a puzzle</h2>
            <div className="chips" role="group" aria-label="Filter puzzles">
              {FILTERS.map((f) => (
                <Chip key={f} selected={filter === f} onClick={() => setFilter(f)}>{f}</Chip>
              ))}
            </div>
          </div>

          {shown.length > 0 || showAdd ? (
            <ul className="grid">
              {showAdd && (
                <li>
                  <Card className="puzzle-card add-card" onClick={() => fileRef.current?.click()} aria-label="Add your photo">
                    <div className="puzzle-art add-art"><Icon name="plus" /></div>
                    <div className="puzzle-meta">
                      <p className="puzzle-title">Add your photo</p>
                      <p className="muted">Any picture becomes a puzzle</p>
                    </div>
                  </Card>
                  <input ref={fileRef} type="file" accept="image/*" hidden onChange={addPhoto} />
                </li>
              )}
              {shown.map((p) => (
                <li key={p.id} id={p.daily ? 'daily' : undefined}>
                  <Card className="puzzle-card" onClick={() => createRoom(p.id)} aria-label={`Start a room with ${p.title}`}>
                    <div className="puzzle-art">
                      <img src={artUrl(p.id)} alt="" />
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

      <ToastRegion message={toast.message} />
      <NameSheet
        open={askName !== null}
        onDone={() => { const id = askName!; setAskName(null); createRoom(id); }}
        onCancel={() => setAskName(null)}
      />
      <ResumeDialog
        open={going !== null}
        title={goingPuzzle.title}
        rooms={going?.rooms ?? []}
        busy={busy}
        onResume={(r) => navigate(`/r/${r.code}`)}
        onStartNew={async () => { const id = going!.puzzleId; await createRoom(id, true); setGoing(null); }}
        onCancel={() => setGoing(null)}
      />
      <PhotoNameSheet
        file={picked}
        busy={uploading}
        error={uploadError}
        isTaken={nameTaken}
        onSubmit={uploadPicked}
        onCancel={() => setPicked(null)}
      />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
