import { useEffect, useState } from 'react';
import { Icon } from '../ui/Icon';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { useNavigate } from 'react-router-dom';
import { Avatar, Button, Card } from '../ui/components';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { RemovePartner } from '../ui/RemovePartner';
import { backend } from '../net';
import type { MyRoom } from '../net/types';
import { lastPlayedPhrase } from '../lib/when';
import { dailyDate } from '../lib/daily';
import { getName } from '../net/identity';
import './my-puzzles.css';
import { ArtImg, usePuzzle } from '../net/photos';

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

  // Deleted (host) or left (partner): it's no longer yours.
  const gone = (roomId: string) => setRooms((rs) => rs?.filter((x) => x.roomId !== roomId) ?? rs);

  // Dailies aren't listed at all: today's lives on the Daily page (with your
  // results, streak and week), and an unfinished one locks when its day ends (0020).
  const mine = rooms?.filter((r) => !r.dailyEdition) ?? [];
  const open = mine.filter((r) => r.status !== 'finished');
  const done = mine.filter((r) => r.status === 'finished');

  return (
    <div className="il-root page">
      <TopNav active="puzzles" onSettings={() => setSettingsOpen(true)} />
      <main className="mine">
        <h1 className="h1 mine-title">My puzzles</h1>

        {failed && <p className="mine-note" role="alert">Couldn't load your puzzles. Check your connection and reload.</p>}
        {!rooms && !failed && <p className="mine-note" role="status">Loading your puzzles…</p>}

        {rooms && open.length === 0 && done.length === 0 && (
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
                  <RoomCard
                    room={r}
                    action="Continue"
                    onOpen={() => navigate(`/r/${r.code}`)}
                    onRemoved={() => removed(r.roomId)}
                    onGone={() => gone(r.roomId)}
                  />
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

function RoomCard({ room, action, onOpen, onRemoved, onGone }: {
  room: MyRoom;
  action: string;
  onOpen: () => void;
  onRemoved: () => void;
  /** Set on in-progress cards: shows the trash button. */
  onGone?: () => void;
}) {
  const puzzle = usePuzzle(room.puzzleId);
  const finished = room.status === 'finished';
  const pct = room.total ? Math.round((room.done / room.total) * 100) : 0;
  return (
    <Card className="mine-card">
      <div className="mine-art-wrap">
        {room.dailyEdition && room.status !== 'finished'
          ? <span className="mine-art art-secret" aria-hidden="true">{dailyDate(room.dailyEdition, false)}</span>
          : <ArtImg className="mine-art" id={puzzle.id} alt="" />}
        {onGone && <RemovePuzzle room={room} title={puzzle.title} onGone={onGone} />}
      </div>
      <div className="mine-body">
        <h3 className="mine-name">{puzzle.title}</h3>
        <span className="mine-partner">
          {room.partnerName ? (
            <>
              <Avatar name={room.partnerName} player="them" size={22} />
              With {room.partnerName}
            </>
          ) : room.capacity === 1 ? 'On your own' : (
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

/** Trash button on an in-progress card. The host deletes the room for both; the partner leaves it. */
function RemovePuzzle({ room, title, onGone }: { room: MyRoom; title: string; onGone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const host = room.isHost;
  const partner = room.partnerName;

  const copy = host
    ? {
        title: 'Delete this puzzle?',
        body: partner
          ? `${title} and its progress will be gone for you and ${partner}. The room code will stop working.`
          : `${title} and its progress will be gone. The room code will stop working.`,
        confirm: 'Delete puzzle',
        busyText: 'Deleting…',
      }
    : {
        title: 'Leave this puzzle?',
        body: `It leaves your list. ${partner ?? 'The host'} keeps the puzzle and its progress, and you can join again with the room code.`,
        confirm: 'Leave puzzle',
        busyText: 'Leaving…',
      };

  const confirm = async () => {
    setBusy(true);
    setFailed(false);
    try {
      if (host) {
        // Tell a partner who is in the room before it disappears.
        if (room.partnerId) {
          await backend.notify(room.roomId, { type: 'deleted', by: getName() || 'The host', title }).catch(() => {});
        }
        await backend.deleteRoom(room.roomId);
      } else {
        await backend.leaveRoom(room.roomId);
        const me = await backend.userId();
        await backend.notify(room.roomId, { type: 'left', userId: me }).catch(() => {});
      }
      setAsking(false);
      onGone();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="mine-trash"
        onClick={() => setAsking(true)}
        aria-label={host ? `Delete ${title}` : `Leave ${title}`}
        title={host ? 'Delete puzzle' : 'Leave puzzle'}
      >
        <Icon name="trash" />
      </button>
      <ConfirmDialog
        open={asking}
        title={copy.title}
        body={failed ? `Couldn't ${host ? 'delete' : 'leave'} it. Check your connection and try again.` : copy.body}
        confirm={copy.confirm}
        busy={busy}
        busyText={copy.busyText}
        onConfirm={confirm}
        onCancel={() => { setAsking(false); setFailed(false); }}
      />
    </>
  );
}
