import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, Button, Card } from '../ui/components';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { RemovePartner } from '../ui/RemovePartner';
import { backend } from '../net';
import type { MyRoom } from '../net/types';
import { puzzleById } from '../data/library';
import { artUrl } from '../engine/art';
import { lastPlayedPhrase } from '../lib/when';
import { getName } from '../net/identity';
import './my-puzzles.css';

/** Every room you're in: pick up an unfinished one, or look back at a finished one. */
export function MyPuzzles() {
  const navigate = useNavigate();
  const [rooms, setRooms] = useState<MyRoom[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  useEffect(() => {
    backend.myRooms().then(setRooms).catch(() => setFailed(true));
  }, []);

  // The partner is gone from this room: show it as waiting for a partner.
  const removed = (roomId: string) =>
    setRooms((rs) => rs?.map((x) => (x.roomId === roomId ? { ...x, partnerId: null, partnerName: null } : x)) ?? rs);

  const open = rooms?.filter((r) => r.status !== 'finished') ?? [];
  const done = rooms?.filter((r) => r.status === 'finished') ?? [];

  return (
    <div className="il-root page">
      <TopNav active="puzzles" onSettings={() => setSettingsOpen(true)} />
      <main className="mine">
        <h1 className="h1 mine-title">My puzzles</h1>

        {failed && <p className="mine-note" role="alert">Couldn't load your puzzles. Check your connection and reload.</p>}
        {!rooms && !failed && <p className="mine-note" role="status">Loading your puzzles…</p>}

        {rooms && rooms.length === 0 && (
          <Card className="mine-empty">
            <h2 className="h2">No puzzles yet</h2>
            <p className="muted">Start one from the library and it'll show up here, so you can come back to it any time.</p>
            <Button onClick={() => navigate('/#library')}>Browse the library</Button>
          </Card>
        )}

        {open.length > 0 && (
          <section className="mine-section" aria-labelledby="mine-open">
            <h2 className="h2" id="mine-open">In progress</h2>
            <ul className="mine-grid" role="list">
              {open.map((r) => (
                <li key={r.code}>
                  <RoomCard room={r} action="Continue" onOpen={() => navigate(`/r/${r.code}`)} onRemoved={() => removed(r.roomId)} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {done.length > 0 && (
          <section className="mine-section" aria-labelledby="mine-done">
            <h2 className="h2" id="mine-done">Finished</h2>
            <ul className="mine-grid" role="list">
              {done.map((r) => (
                <li key={r.code}>
                  <RoomCard room={r} action="See the finish" onOpen={() => navigate(`/r/${r.code}/finish`)} onRemoved={() => removed(r.roomId)} />
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

function RoomCard({ room, action, onOpen, onRemoved }: { room: MyRoom; action: string; onOpen: () => void; onRemoved: () => void }) {
  const puzzle = puzzleById(room.puzzleId);
  const finished = room.status === 'finished';
  const pct = room.total ? Math.round((room.done / room.total) * 100) : 0;
  return (
    <Card className="mine-card">
      <img className="mine-art" src={artUrl(puzzle.id)} alt="" />
      <div className="mine-body">
        <h3 className="mine-name">{puzzle.title}</h3>
        <span className="mine-partner">
          {room.partnerName ? (
            <>
              <Avatar name={room.partnerName} player="them" size={22} />
              With {room.partnerName}
            </>
          ) : (
            'Waiting for a partner'
          )}
        </span>
        {!finished && (
          <div className="mine-progress">
            <div
              className="mine-bar"
              role="progressbar"
              aria-label={`${puzzle.title} progress`}
              aria-valuemin={0}
              aria-valuemax={room.total}
              aria-valuenow={room.done}
            >
              <span style={{ width: `${pct}%` }} />
            </div>
            <p className="muted">{room.done} of {room.total} pieces</p>
          </div>
        )}
        <p className="muted">
          {finished && room.finishedAt
            ? `Finished ${lastPlayedPhrase(room.finishedAt)} · ${room.total} pieces`
            : `Last played ${lastPlayedPhrase(room.lastPlayed)}`}
        </p>
        <div className="mine-actions">
          <Button variant={finished ? 'secondary' : 'primary'} onClick={onOpen} aria-label={`${action}: ${puzzle.title}`}>
            {action}
          </Button>
          {room.isHost && room.partnerId && room.partnerName && (
            <RemovePartner
              partnerName={room.partnerName}
              label={`Remove ${room.partnerName}`}
              onRemove={async () => {
                await backend.removePlayer(room.roomId, room.partnerId!);
                await backend.notify(room.roomId, {
                  type: 'kick', userId: room.partnerId!, by: getName() || 'The host', title: puzzle.title,
                }).catch(() => {});
                onRemoved();
              }}
            />
          )}
        </div>
      </div>
    </Card>
  );
}
