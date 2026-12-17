import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from './components';
import { getName, setName } from '../net/identity';
import './name-sheet.css';

/**
 * Asked once, before the first room: the name your partner sees.
 * Saved on the device and editable in Settings. Modal on desktop, sheet on phone.
 */
export function NameSheet({ open, partnerName, onDone, onCancel }: {
  open: boolean;
  partnerName?: string | null;
  onDone: (name: string) => void;
  onCancel?: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState(getName);
  const [error, setError] = useState(false);
  const id = useId();

  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = value.trim();
    if (!name) { setError(true); return; }
    setName(name);
    onDone(name);
  };

  return (
    <dialog ref={ref} className="name-sheet" aria-labelledby={`${id}-t`} onCancel={(e) => { if (!onCancel) e.preventDefault(); else onCancel(); }}>
      <form className="name-sheet-inner" onSubmit={submit} noValidate>
        <h2 id={`${id}-t`} className="name-sheet-title">What should {partnerName || 'your partner'} call you?</h2>
        <p className="muted">It shows next to your pieces and your cursor. You can change it in Settings.</p>
        <label htmlFor={`${id}-i`} className="visually-hidden">Your name</label>
        <input
          id={`${id}-i`}
          className="name-input"
          value={value}
          onChange={(e) => { setValue(e.target.value); setError(false); }}
          maxLength={24}
          autoComplete="nickname"
          autoFocus
          aria-invalid={error || undefined}
          aria-describedby={error ? `${id}-e` : undefined}
          placeholder="Your name"
        />
        {error && <p id={`${id}-e`} className="name-error" role="alert">Type a name so {partnerName || 'your partner'} knows it's you.</p>}
        <div className="name-actions">
          {onCancel && <Button type="button" variant="secondary" onClick={onCancel}>Not now</Button>}
          <Button type="submit">Save name</Button>
        </div>
      </form>
    </dialog>
  );
}
