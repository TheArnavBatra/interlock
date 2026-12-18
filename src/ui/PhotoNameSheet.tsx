import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button } from './components';
import { Cropper, fullCrop, type Crop } from './Cropper';
import './name-sheet.css';
import './photo-name-sheet.css';

const TOUCH = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

export type PhotoNameError = 'taken' | 'failed' | null;

/**
 * After picking a photo: crop it to the part to keep, and name it before it
 * becomes a puzzle. The name is the
 * puzzle's title for both players, and no two of your photos share one.
 */
export function PhotoNameSheet({ file, busy, error, isTaken, onSubmit, onCancel }: {
  /** The picked photo; the sheet is open while this is set. */
  file: File | null;
  busy: boolean;
  error: PhotoNameError;
  isTaken: (name: string) => boolean;
  onSubmit: (name: string, crop: Crop) => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [value, setValue] = useState('');
  const [local, setLocal] = useState<'empty' | 'taken' | null>(null);
  const [aspect, setAspect] = useState<number | null>(null);
  const [crop, setCrop] = useState<Crop>({ x: 0, y: 0, w: 1, h: 1 });
  const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  // Read the photo's shape (turned upright) so the crop box starts on the whole photo.
  useEffect(() => {
    setAspect(null);
    if (!preview) return;
    const img = new Image();
    img.onload = () => {
      setAspect(img.naturalWidth / img.naturalHeight);
      setCrop(fullCrop(img.naturalWidth, img.naturalHeight));
    };
    img.src = preview;
  }, [preview]);

  useEffect(() => {
    const d = ref.current!;
    if (file && !d.open) {
      setValue(''); setLocal(null); d.showModal();
      if (TOUCH) (document.activeElement as HTMLElement | null)?.blur();
    }
    if (!file && d.open) d.close();
  }, [file]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const name = value.trim();
    if (!name) { setLocal('empty'); return; }
    if (isTaken(name)) { setLocal('taken'); return; }
    onSubmit(name, crop);
  };

  const shown = local ?? error;
  const message =
    shown === 'empty' ? 'Give your photo a name.'
    : shown === 'taken' ? `You already have a photo called “${value.trim()}”. Try another name.`
    : shown === 'failed' ? "Couldn't upload that photo. Check your connection, or try a smaller one."
    : null;

  return (
    <dialog
      ref={ref}
      className="name-sheet photo-name-sheet"
      aria-labelledby={`${id}-t`}
      onCancel={(e) => { e.preventDefault(); if (!busy) onCancel(); }}
    >
      <form className="name-sheet-inner" onSubmit={submit} noValidate>
        {preview && aspect && <Cropper src={preview} aspect={aspect} value={crop} onChange={setCrop} />}
        <p className="muted photo-crop-hint">Drag the box or its corners to keep only part of the photo.</p>
        <h2 id={`${id}-t`} className="name-sheet-title">Name this puzzle</h2>
        <p className="muted">Your partner sees this name too.</p>
        <label htmlFor={`${id}-i`} className="visually-hidden">Puzzle name</label>
        <input
          id={`${id}-i`}
          className="name-input"
          value={value}
          onChange={(e) => { setValue(e.target.value); setLocal(null); }}
          maxLength={40}
          autoComplete="off"
          // On touch screens the keyboard would cover the crop box, so wait for a tap.
          autoFocus={!TOUCH}
          disabled={busy}
          aria-invalid={shown === 'empty' || shown === 'taken' || undefined}
          aria-describedby={message ? `${id}-e` : undefined}
          placeholder="Our trip to the coast"
        />
        {message && <p id={`${id}-e`} className="name-error" role="alert">{message}</p>}
        <div className="name-actions">
          <Button variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>
          <Button type="submit" disabled={busy}>{busy ? 'Uploading…' : 'Start puzzle'}</Button>
        </div>
      </form>
    </dialog>
  );
}
