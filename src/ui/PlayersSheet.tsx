import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Button, IconButton } from './components';
import { formatCode } from '../lib/code';
import './name-sheet.css';
import './players-sheet.css';

/**
 * Phone board: the players in the room, opened from the header avatars. It holds
 * what the desktop side panel has and the phone header doesn't: the invite link
 * and, for the host, Remove.
 */
export function PlayersSheet({ open, onClose, code, hasPartner, onInvite, children }: {
  open: boolean;
  onClose: () => void;
  code: string;
  hasPartner: boolean;
  onInvite: () => void;
  /** The player list, the same one the desktop panel shows. */
  children: ReactNode;
}) {
  // Copying closes the sheet, so the "Link copied" note on the table is in view.
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="name-sheet players-sheet"
      aria-labelledby={`${id}-t`}
      onClose={onClose}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="name-sheet-inner">
        <div className="players-sheet-head">
          <h2 id={`${id}-t`} className="name-sheet-title">Players</h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </div>
        {children}
        <div className="players-sheet-invite">
          <p className="muted">
            {hasPartner
              ? `Room ${formatCode(code)}. Send the link again if your partner needs it.`
              : `Room ${formatCode(code)}. Send your partner the link to join.`}
          </p>
          <Button variant={hasPartner ? 'secondary' : 'primary'} onClick={() => { onInvite(); onClose(); }}>Copy invite link</Button>
        </div>
      </div>
    </dialog>
  );
}
