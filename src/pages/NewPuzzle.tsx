import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ToastRegion, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { PuzzleLibrary } from '../ui/PuzzleLibrary';
import { useCreateRoom } from './useCreateRoom';
import { backend } from '../net';
import { useRoom } from '../net/useRoom';
import { pieceOption } from '../data/library';
import { formatCode } from '../lib/code';
import { ModeSwitch, startLabel } from '../ui/ModeSwitch';
import { useSettings } from '../settings';
import './new-puzzle.css';

/** /new: pick the picture for a new room. */
export function NewPuzzle() {
  const toast = useToast();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { create, dialogs } = useCreateRoom(toast.show);
  const [{ playMode }] = useSettings();

  return (
    <div className="il-root page">
      <TopNav onSettings={() => setSettingsOpen(true)} />
      <main className="new-puzzle">
        <Link to="/" className="new-back"><Icon name="back" />Back</Link>
        <ModeSwitch />
        <PuzzleLibrary
          titleId="new-title"
          title="Pick a puzzle"
          titleAs="h1"
          intro="Pick a picture, or turn one of your photos into a puzzle. You choose the number of pieces next."
          onPick={(id, count) => create(id, count)}
          actionLabel={startLabel(playMode)}
          imagineLabel={playMode === 'solo' ? 'Save and play' : 'Save and start a room'}
          onError={toast.show}
        />
      </main>
      <ToastRegion message={toast.message} />
      {dialogs}
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

/**
 * /r/:code/puzzle: the host swaps the room's picture before starting; the guest can
 * browse. Both stay connected to the room here, so the partner still shows as
 * online, and both move to the board if the host starts.
 */
export function ChangePuzzle() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const back = `/r/${code}`;
  const r = useRoom(code, { onEvent: (ev) => { if (ev.type === 'start') navigate(`/r/${code}/play`, { replace: true }); } });
  const room = r.room;
  const isHost = r.isHost;
  const hostName = r.players.find((p) => p.userId === room?.hostId)?.name ?? 'the host';

  useEffect(() => {
    if (r.state.phase === 'error' || r.state.phase === 'need-name') navigate(back, { replace: true });
    if (room?.status === 'playing') navigate(`/r/${code}/play`, { replace: true });
    if (room?.status === 'finished') navigate(`/r/${code}/finish`, { replace: true });
  }, [r.state.phase, room?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (puzzleId: string, count?: number) => {
    if (!room || saving || !isHost) return;
    setSaving(true);
    try {
      const grid = count ? pieceOption(count) : null;
      await backend.updateRoom(room, grid ? { puzzleId, cols: grid.cols, rows: grid.rows } : { puzzleId });
      navigate(back);
    } catch {
      toast.show("Couldn't change the puzzle. Check your connection and try again.");
      setSaving(false);
    }
  };

  return (
    <div className="il-root page">
      <TopNav onSettings={() => setSettingsOpen(true)} />
      <main className="new-puzzle">
        <Link to={back} className="new-back"><Icon name="back" />Back to the room</Link>
        {room && (
          <>
            <PuzzleLibrary
              titleId="change-title"
              title="Change the puzzle"
              titleAs="h1"
              intro={isHost
                ? `Pick a new picture for room ${formatCode(code)}. Your partner sees it straight away.`
                : `Only ${hostName} can change the puzzle. Have a look, and tell ${hostName} if you'd like a different one.`}
              current={room.puzzleId}
              viewOnly={!isHost}
              onPick={pick}
              actionLabel={(t) => `Use ${t} for this room`}
              imagineLabel="Save and use in this room"
              onError={toast.show}
            />
          </>
        )}
      </main>
      <ToastRegion message={toast.message} />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
