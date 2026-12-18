import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NameSheet } from '../ui/NameSheet';
import { ResumeDialog } from '../ui/ResumeDialog';
import { pieceOption } from '../data/library';
import { backend, type MyRoom } from '../net';
import { getName } from '../net/identity';
import { usePuzzle } from '../net/photos';

/**
 * Make a room with a picture: asks for your name first if needed, and if you
 * already have that picture unfinished (any piece count) offers those first.
 */
export function useCreateRoom(onError: (message: string) => void) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [askName, setAskName] = useState<string | null>(null); // puzzle waiting on a name
  const [going, setGoing] = useState<{ puzzleId: string; rooms: MyRoom[] } | null>(null);
  const goingPuzzle = usePuzzle(going?.puzzleId);

  const create = async (puzzleId: string, fresh = false) => {
    if (!getName()) { setAskName(puzzleId); return; }
    setBusy(true);
    if (!fresh) {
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
      onError("Couldn't create a room. Check your connection and try again.");
      setBusy(false);
    }
  };

  const dialogs = (
    <>
      <NameSheet
        open={askName !== null}
        onDone={() => { const id = askName!; setAskName(null); create(id); }}
        onCancel={() => setAskName(null)}
      />
      <ResumeDialog
        open={going !== null}
        title={goingPuzzle.title}
        rooms={going?.rooms ?? []}
        busy={busy}
        onResume={(r) => navigate(`/r/${r.code}`)}
        onStartNew={async () => { const id = going!.puzzleId; await create(id, true); setGoing(null); }}
        onCancel={() => setGoing(null)}
      />
    </>
  );

  return { create, busy, dialogs };
}
