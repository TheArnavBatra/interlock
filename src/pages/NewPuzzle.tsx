import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ToastRegion, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { PuzzleLibrary } from '../ui/PuzzleLibrary';
import { useCreateRoom } from './useCreateRoom';
import { backend, type RoomInfo } from '../net';
import { getName } from '../net/identity';
import { formatCode } from '../lib/code';
import './new-puzzle.css';

/** /new: pick the picture for a new room. */
export function NewPuzzle() {
  const toast = useToast();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { create, dialogs } = useCreateRoom(toast.show);

  return (
    <div className="il-root page">
      <TopNav onSettings={() => setSettingsOpen(true)} />
      <main className="new-puzzle">
        <Link to="/" className="new-back"><Icon name="back" />Back</Link>
        <PuzzleLibrary
          titleId="new-title"
          title="Pick a puzzle"
          titleAs="h1"
          intro="Pick the picture for your room, or turn one of your photos into a puzzle. You choose the number of pieces next."
          onPick={(id) => create(id)}
          actionLabel={(t) => `Start a room with ${t}`}
          onError={toast.show}
        />
      </main>
      <ToastRegion message={toast.message} />
      {dialogs}
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}

/** /r/:code/puzzle: the host swaps the room's picture before starting. */
export function ChangePuzzle() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [isHost, setIsHost] = useState(false);
  const [hostName, setHostName] = useState('the host');
  const [saving, setSaving] = useState(false);
  const back = `/r/${code}`;

  useEffect(() => {
    let live = true;
    Promise.all([backend.joinRoom(code, getName()), backend.userId()])
      .then(([r, me]) => {
        if (!live) return;
        // Only before the puzzle starts. The guest can look but not pick.
        if (r.status !== 'lobby') { navigate(back, { replace: true }); return; }
        setIsHost(r.hostId === me);
        setRoom(r);
        if (r.hostId !== me) {
          backend.players(r.id).then((ps) => {
            const host = ps.find((p) => p.userId === r.hostId);
            if (live && host) setHostName(host.name);
          }).catch(() => {});
        }
      })
      .catch(() => { if (live) navigate(back, { replace: true }); });
    return () => { live = false; };
  }, [code]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = async (puzzleId: string) => {
    if (!room || saving || !isHost) return;
    setSaving(true);
    try {
      await backend.updateRoom(room, { puzzleId });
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
