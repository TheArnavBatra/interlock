import { useEffect, useId, useRef } from 'react';
import { Button } from './components';
import './name-sheet.css';

/** A yes/no question before something that can't be taken back. Same shell as the name sheet. */
export function ConfirmDialog({ open, title, body, confirm, busy, busyText = 'Removing…', onConfirm, onCancel }: {
  open: boolean;
  title: string;
  body: string;
  confirm: string;
  busy?: boolean;
  busyText?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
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
      className="name-sheet"
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-b`}
      onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}
    >
      <div className="name-sheet-inner">
        <h2 id={`${id}-t`} className="name-sheet-title">{title}</h2>
        <p id={`${id}-b`} className="muted">{body}</p>
        <div className="name-actions">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy} autoFocus>Cancel</Button>
          <Button type="button" onClick={onConfirm} disabled={busy}>{busy ? busyText : confirm}</Button>
        </div>
      </div>
    </dialog>
  );
}

/** Shared copy for removing the partner. */
export const removeCopy = (partner: string) => ({
  title: `Remove ${partner} from this puzzle?`,
  body: `${partner} won't see this puzzle any more. Anyone with the room code, ${partner} too, can join again.`,
  confirm: `Remove ${partner}`,
});
