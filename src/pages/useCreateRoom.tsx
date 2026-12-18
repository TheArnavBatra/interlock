import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NameSheet } from '../ui/NameSheet';
import { ResumeDialog } from '../ui/ResumeDialog';
import { pieceOption } from '../data/library';
import { backend, type MyRoom } from '../net';
import { getName } from '../net/identity';
import { usePuzzle } from '../net/photos';
import { getSettings } from '../settings';

/**
 * Make a room with a picture: asks for your name first if needed, and if you
 * already have that picture unfinished (any piece count) offers those first.
 */
export function useCreateRoom(onError: (message: string) => void) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [askName, setAskName] = useState<{ puzzleId: string; count: number } | null>(null); // waiting on a name
  const [going, setGoing] = useState<{ puzzleId: string; count: number; rooms: MyRoom[] } | null>(null);
  const goingPuzzle = usePuzzle(going?.puzzleId);

  const create = async (puzzleId: string, count = 120, fresh = false) => {
    // Solo needs no name: nobody else sees it.
    const solo = getSettings().playMode === 'solo';
    if (!getName() && !solo) { setAskName({ puzzleId, count }); return; }
    setBusy(true);
    if (!fresh) {
      const mine = await backend.myRooms().catch(() => [] as MyRoom[]);
      const same = mine.filter((r) => r.puzzleId === puzzleId && r.status !== 'finished');
      if (same.length) {
        setGoing({ puzzleId, count, rooms: same });
        setBusy(false);
        return;
      }
    }
    try {
      const o = pieceOption(count);
      const room = await backend.createRoom(
        { puzzleId, cols: o.cols, rows: o.rows, rotation: false, edgesFirst: true, capacity: solo ? 1 : 2 },
        getName() || 'Player',
      );
      navigate(`/r/${room.code}`);
    } catch (e) {
      onError((e as Error).message === 'photo_not_available'
        ? "That photo isn't available any more. Pick another puzzle."
        : "Couldn't create a room. Check your connection and try again.");
      setBusy(false);
    }
  };

  const dialogs = (
    <>
      <NameSheet
        open={askName !== null}
        onDone={() => { const a = askName!; setAskName(null); create(a.puzzleId, a.count); }}
        onCancel={() => setAskName(null)}
      />
      <ResumeDialog
        open={going !== null}
        title={goingPuzzle.title}
        rooms={going?.rooms ?? []}
        busy={busy}
        onResume={(r) => navigate(`/r/${r.code}`)}
        onStartNew={async () => { const g = going!; await create(g.puzzleId, g.count, true); setGoing(null); }}
        onCancel={() => setGoing(null)}
      />
    </>
  );

  return { create, busy, dialogs };
}
