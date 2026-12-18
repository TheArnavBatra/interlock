import { useEffect, useId, useRef } from 'react';
import { Avatar, Button } from './components';
import type { MyRoom } from '../net/types';
import { lastPlayedPhrase } from '../lib/when';
import { formatCode } from '../lib/code';
import './name-sheet.css';
import './resume-dialog.css';

/**
 * Before starting a puzzle you already have going: pick one of those up,
 * or start a fresh one anyway. Same shell as the name sheet.
 */
export function ResumeDialog({ open, title, rooms, busy, onResume, onStartNew, onCancel }: {
  open: boolean;
  title: string;
  /** Your unfinished rooms with this picture, most recently played first. */
  rooms: MyRoom[];
  busy?: boolean;
  onResume: (room: MyRoom) => void;
  onStartNew: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const many = rooms.length > 1;
  return (
    <dialog
      ref={ref}
      className="name-sheet resume-dialog"
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-b`}
      onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}
    >
      <div className="name-sheet-inner">
        <h2 id={`${id}-t`} className="name-sheet-title">You already have {title} in progress</h2>
        <p id={`${id}-b`} className="muted">
          {many
            ? `You have ${rooms.length} of these going. Pick one up where you left off, or start a new one from the beginning.`
            : 'Pick it up where you left off, or start a new one from the beginning.'}
        </p>
        <ul className="resume-list">
          {rooms.map((r) => (
            <li key={r.roomId} className="resume-row">
              {r.partnerName
                ? <Avatar name={r.partnerName} player={r.isHost ? 'them' : 'me'} size={32} />
                : <span className="resume-empty" aria-hidden="true" />}
              <div className="resume-info">
                <p className="resume-who">{who(r)}</p>
                <p className="resume-meta">{r.done} of {r.total} pieces · last played {lastPlayedPhrase(r.lastPlayed)}</p>
                {many && <p className="resume-meta">Room {formatCode(r.code)}</p>}
              </div>
              <Button
                onClick={() => onResume(r)}
                disabled={busy}
                autoFocus={r === rooms[0]}
                aria-label={many ? `Resume the one ${who(r).toLowerCase()}` : undefined}
              >
                Resume
              </Button>
            </li>
          ))}
        </ul>
        <div className="name-actions">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button variant="secondary" onClick={onStartNew} disabled={busy}>{busy ? 'Starting…' : 'Start a new one'}</Button>
        </div>
      </div>
    </dialog>
  );
}

/** Who a room is with: the partner, nobody (Solo), or an open seat. */
const who = (r: MyRoom) => (r.partnerName ? `With ${r.partnerName}` : r.capacity === 1 ? 'On your own' : 'Waiting for a partner');
