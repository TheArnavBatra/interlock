import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ToastRegion, useToast } from '../ui/components';
import { Icon } from '../ui/Icon';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { PuzzleLibrary } from '../ui/PuzzleLibrary';
import { useCreateRoom } from './useCreateRoom';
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
