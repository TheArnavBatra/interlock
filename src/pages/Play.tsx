import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Avatar, AvatarStack, Button, Card, Chip, IconButton, Label, ToastRegion, useToast } from '../ui/components';
import { SettingsDialog } from '../ui/SettingsDialog';
import { Board, type BoardHandle } from '../board/Board';
import { cutPuzzle } from '../engine/cut';
import { boardSize, makeLayout, scatter } from '../engine/layout';
import { makeSprites, releaseSprites, type Sprite } from '../engine/sprites';
import { PuzzleStore, type DropResult, type PieceRecord } from '../engine/store';
import { inGroup } from '../engine/filters';
import { galleryImage, galleryUrl } from '../puzzle/gallery';
import { formatCode, isValidCode, normalizeCode } from '../lib/code';
import { useSettings, SNAP_TOLERANCE } from '../settings';
import { ME, PARTNER, loadRoom, pieceOption, puzzleById, type MockRoom } from '../data/mock';
import './play.css';

export function Play() {
  const code = normalizeCode(useParams().code ?? '');
  if (!isValidCode(code)) return <Navigate to="/" replace />;
  return <PlayRoom key={code} code={code} />;
}

/** Seed from the room code until rooms carry their own seed (spec §7). */
function seedFor(code: string): number {
  return [...code].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7);
}

const saveKey = (code: string) => `interlock:board:${code}`;

function useIsPhone() {
  const q = '(max-width: 1023px)';
  const [phone, setPhone] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const on = () => setPhone(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

function PlayRoom({ code }: { code: string }) {
  const navigate = useNavigate();
  const room: MockRoom = useMemo(() => loadRoom(code), [code]);
  const puzzle = puzzleById(room.puzzleId);
  const option = pieceOption(room.count);
  const [settings] = useSettings();
  const isPhone = useIsPhone();
  const toast = useToast();
  const boardRef = useRef<BoardHandle>(null);

  // Cut, lay out and restore (or scatter) the puzzle once per room.
  const { store, before } = useMemo(() => {
    const img = galleryImage(puzzle.id);
    const size = boardSize(img.width / img.height);
    const seed = seedFor(code);
    const cut = cutPuzzle(size.w, size.h, option.cols, option.rows, seed);
    const layout = makeLayout(cut);
    let records: PieceRecord[] | null = null;
    try {
      const saved = JSON.parse(localStorage.getItem(saveKey(code)) ?? 'null');
      if (saved?.count === room.count && saved.records?.length === cut.pieces.length) records = saved.records;
    } catch { /* start fresh */ }
    records ??= PuzzleStore.fresh(layout, scatter(cut, layout, { seed, rotate: room.rotate, edgesFirst: room.edgesFirst }));
    const s = new PuzzleStore(cut, layout, records);
    return { store: s, before: new Set(s.pieces.filter((p) => p.placed).map((p) => p.idx)) };
  }, [code, puzzle.id, option.cols, option.rows, room.count, room.rotate, room.edgesFirst]);

  const [sprites, setSprites] = useState<Sprite[] | null>(null);
  useEffect(() => {
    let live = true;
    let made: Sprite[] = [];
    const img = galleryImage(puzzle.id);
    makeSprites(img, img.width, store.cut).then((s) => {
      made = s;
      if (live) setSprites(s); else releaseSprites(s);
    });
    return () => { live = false; releaseSprites(made); };
  }, [store, puzzle.id]);

  const [, setTick] = useState(0);
  useEffect(() => store.subscribe(() => setTick((t) => t + 1)), [store]);

  const save = () => localStorage.setItem(saveKey(code), JSON.stringify({ count: room.count, records: store.records() }));

  const [filter, setFilter] = useState<string>('All');
  const [holding, setHolding] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [finishedSeen, setFinishedSeen] = useState(false);

  const total = store.pieces.length;
  const done = store.placedCount();
  const mine = store.pieces.filter((p) => p.placed && !before.has(p.idx) && p.placedBy === ME.id).length;
  const theirs = store.pieces.filter((p) => p.placed && !before.has(p.idx) && p.placedBy !== ME.id).length;
  const complete = store.isComplete();

  const filters = ['All', 'Edges', ...puzzle.groups.map((g) => g.name)];
  const dimmed = useMemo(() => {
    const out = new Set<number>();
    if (filter === 'All' || !sprites) return out;
    for (const shape of store.cut.pieces) {
      const match = filter === 'Edges'
        ? shape.isEdge
        : inGroup(puzzle.groups.find((g) => g.name === filter)!.rule, shape.idx, store.cut, sprites[shape.idx]);
      if (!match) out.add(shape.idx);
    }
    return out;
  }, [filter, sprites, store, puzzle.groups]);

  const onDrop = (res: DropResult) => {
    setHolding(false);
    if (res.changed.length) save();
  };

  const status = holding ? 'You are holding a piece' : `${PARTNER.name} is looking for a fit`;
  const pct = (n: number) => `${(n / total) * 100}%`;
  const progress = (
    <div
      className="progress-bar"
      role="progressbar"
      aria-label="Pieces placed"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={`${done} of ${total} pieces placed`}
    >
      <span className="seg seg-before" style={{ width: pct(before.size) }} />
      <span className="seg seg-me" style={{ width: pct(mine) }} />
      <span className="seg seg-them" style={{ width: pct(theirs) }} />
    </div>
  );
  const chips = (
    <div className="board-chips" role="group" aria-label="Show pieces">
      {filters.map((f) => <Chip key={f} selected={filter === f} onClick={() => setFilter(f)}>{f}</Chip>)}
    </div>
  );
  const reactions = (
    <div className="reactions">
      <IconButton icon="heart" label="Send a heart" tone="me" />
      <IconButton icon="sparkle" label="Send a sparkle" tone="me" />
      <IconButton icon="smile" label="Send a smile" tone="me" />
    </div>
  );
  const players = [{ name: ME.name, player: 'me' as const }, { name: PARTNER.name, player: 'them' as const }];

  return (
    <div className="il-root play">
      {isPhone ? (
        <>
          <header className="play-head">
            <IconButton icon="back" label="Back to the lobby" onClick={() => navigate(`/r/${code}`)} />
            <div className="play-title-wrap">
              <h1 className="play-title">{puzzle.title}</h1>
              <p className="muted">{done} of {total} · Room {formatCode(code)}</p>
            </div>
            <AvatarStack players={players} size={30} />
            <IconButton icon="settings" label="Settings" onClick={() => setSettingsOpen(true)} />
          </header>
          <div className="status-strip" aria-live="polite">
            <span className="status-dot" aria-hidden="true" />{status}
          </div>
        </>
      ) : (
        <header className="play-bar">
          <IconButton icon="back" label="Back to the lobby" onClick={() => navigate(`/r/${code}`)} />
          <div className="play-title-wrap">
            <h1 className="play-title">{puzzle.title}</h1>
            <p className="muted">{total} pieces · Room {formatCode(code)}</p>
          </div>
          <div className="spacer" />
          <p className="play-status" aria-live="polite">{status}</p>
          <AvatarStack players={players} size={32} />
          <Button variant="secondary" onClick={() => navigate(`/r/${code}`)}>Invite</Button>
          <IconButton icon="settings" label="Settings" onClick={() => setSettingsOpen(true)} />
        </header>
      )}

      <div className="play-body">
        <div className="play-table">
          <ToastRegion message={toast.message} />
          {sprites ? (
            <Board
              ref={boardRef}
              store={store}
              sprites={sprites}
              artUrl={galleryUrl(puzzle.id)}
              meId={ME.id}
              partnerName={PARTNER.name}
              rotateEnabled={room.rotate}
              dimmed={dimmed}
              snapTolerance={SNAP_TOLERANCE[settings.snap]}
              boldEdges={settings.boldEdges}
              fitMode={isPhone ? 'width' : 'contain'}
              remote={null}
              onGrab={() => { setHolding(true); return true; }}
              onRelease={() => setHolding(false)}
              onRotate={() => { setHolding(false); save(); }}
              onDrop={onDrop}
            />
          ) : (
            <p className="cutting" role="status">Cutting {total} pieces…</p>
          )}
        </div>

        {isPhone ? (
          <section className="sheet" aria-label="Puzzle tools">
            {progress}
            {chips}
            <div className="sheet-foot">
              <p className="muted">Hold the table to ping a spot for {PARTNER.name}</p>
              {reactions}
            </div>
          </section>
        ) : (
          <aside className="panel" aria-label="Puzzle tools">
            <section>
              <Label as="h2">Playing now</Label>
              <ul className="panel-players">
                <li>
                  <Avatar name={ME.name} player="me" size={32} />
                  <div><p className="pp-name">{ME.name}</p><p className="muted">{mine} placed this session</p></div>
                </li>
                <li>
                  <Avatar name={PARTNER.name} player="them" size={32} />
                  <div><p className="pp-name">{PARTNER.name}</p><p className="muted">{theirs} placed this session</p></div>
                </li>
              </ul>
            </section>
            <section>
              <Label as="h2">Progress</Label>
              <p className="panel-count"><strong>{done}</strong> of {total}</p>
              {progress}
              <p className="muted">Grey was done before today. Colors show who placed what.</p>
            </section>
            <section>
              <Label as="h2">Show pieces</Label>
              {chips}
            </section>
            <section>
              <Label as="h2">React</Label>
              {reactions}
            </section>
            <p className="muted panel-tip">
              Press and hold on the table to ping a spot for {PARTNER.name}. Focus a piece and press Enter to place it.
            </p>
          </aside>
        )}
      </div>

      {complete && !finishedSeen && (
        <div className="finish-overlay">
          <Card className="finish-card">
            <Label as="p">All pieces in</Label>
            <h2 className="finish-title">You finished it together</h2>
            <Button onClick={() => navigate(`/r/${code}/finish`)}>See the finish</Button>
            <button type="button" className="finish-stay" onClick={() => setFinishedSeen(true)}>Stay on the table</button>
          </Card>
        </div>
      )}

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
