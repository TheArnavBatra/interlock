import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Chip } from './components';
import { Icon } from './Icon';
import { PhotoNameSheet, type PhotoNameError } from './PhotoNameSheet';
import { ConfirmDialog } from './ConfirmDialog';
import { downscale, type CropRect } from '../lib/photo';
import { PUZZLES, puzzleById, type Puzzle } from '../data/library';
import { isUpload } from '../engine/art';
import { backend, isLocalMode, type MyPhoto } from '../net';
import { ArtImg, rememberPhotoTitles } from '../net/photos';
import { ImaginePanel } from './ImaginePanel';
import './puzzle-library.css';

const FILTERS = ['All', 'Quick', 'Your photos', 'Imagined', 'Imagine'] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_LABEL: Record<Filter, string> = { All: 'All', Quick: 'Quick, 48 pieces', 'Your photos': 'Your photos', Imagined: 'Imagined', Imagine: 'Imagine a picture' };
/** Puzzles picked under Quick start at this many pieces, about 10 minutes together. */
export const QUICK_COUNT = 48;

function matches(p: Puzzle, f: Filter): boolean {
  if (f === 'All') return true;
  if (f === 'Quick') return !!p.quick;
  return false; // Your photos and Imagined are listed separately
}

/**
 * The puzzle library: filters, built-in pictures, your photos, and adding a new
 * photo (named first). Used on Home, the new-puzzle page and when changing a room's puzzle.
 */
export function PuzzleLibrary({ titleId, title, titleAs: Title = 'h2', intro, onPick, actionLabel, current, viewOnly, onError, imagineLabel = 'Save and start' }: {
  titleId: string;
  title: string;
  /** h1 when the library is the page (the new-puzzle page). */
  titleAs?: 'h1' | 'h2';
  /** A line under the heading. */
  intro?: string;
  /** `count` is set when the puzzle was picked under Quick (48 pieces). */
  onPick: (puzzleId: string, count?: number) => void;
  /** Screen-reader label for a card, e.g. "Start a room with Harbour at dusk". */
  actionLabel: (title: string) => string;
  /** The room's puzzle, when changing it: marked and not pickable. */
  current?: string;
  /** Browse only (the guest looking at what the host could pick): nothing is clickable. */
  viewOnly?: boolean;
  onError: (message: string) => void;
  /** The Imagine tab's main button, e.g. "Save and start a room". */
  imagineLabel?: string;
}) {
  const [filter, setFilter] = useState<Filter>('All');
  const [photos, setPhotos] = useState<MyPhoto[]>([]);
  const [picked, setPicked] = useState<File | null>(null); // a photo waiting for its name
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<PhotoNameError>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    backend.myPhotos().then((ps) => {
      rememberPhotoTitles(Object.fromEntries(ps.map((p) => [p.puzzleId, p.name])));
      setPhotos(ps);
    }).catch(() => {});
  }, []);

  const addPhoto = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { onError('Pick a photo: JPEG, PNG or HEIC.'); return; }
    setUploadError(null);
    setPicked(file);
  };

  const nameTaken = (name: string) => photos.some((p) => p.name.trim().toLowerCase() === name.trim().toLowerCase());

  const uploadPicked = async (name: string, crop: CropRect) => {
    if (!picked) return;
    setUploading(true);
    setUploadError(null);
    try {
      // Local mode keeps photos in browser storage, which is small, so they shrink further.
      const blob = await downscale(picked, isLocalMode ? 1400 : 2400, isLocalMode ? 0.8 : 0.88, crop);
      const puzzleId = await backend.uploadPhoto(blob, name);
      rememberPhotoTitles({ [puzzleId]: name });
      setPhotos((ps) => [{ puzzleId, name }, ...ps]);
      setPicked(null);
      onPick(puzzleId);
    } catch (err) {
      setUploadError((err as Error).message === 'name_taken' ? 'taken' : 'failed');
    } finally {
      setUploading(false);
    }
  };

  const photoPuzzles = photos.filter((p) => p.source !== 'imagined').map((p) => puzzleById(p.puzzleId));
  const imaginedPuzzles = photos.filter((p) => p.source === 'imagined').map((p) => puzzleById(p.puzzleId));
  // Your own photos can be deleted here, but not while choosing a room's puzzle.
  const canDelete = !viewOnly && !current;
  const shown = filter === 'Your photos' ? photoPuzzles : filter === 'Imagined' ? imaginedPuzzles : PUZZLES.filter((p) => matches(p, filter));
  const showAdd = !viewOnly && (filter === 'All' || filter === 'Your photos');
  // Making pictures is for the player choosing; the guest browsing only looks.
  const filters = FILTERS.filter((f) => f !== 'Imagine' || !viewOnly);

  return (
    <>
      <div className="library-head">
        <Title id={titleId} className="h2">{title}</Title>
        <div className="chips" role="group" aria-label="Filter puzzles">
          {filters.map((f) => (
            <Chip key={f} selected={filter === f} onClick={() => setFilter(f)}>{FILTER_LABEL[f]}</Chip>
          ))}
        </div>
      </div>
      {intro && <p className="muted library-intro">{intro}</p>}

      {filter === 'Imagine' ? (
        <ImaginePanel
          playLabel={imagineLabel}
          onPlay={(id, count) => onPick(id, count)}
          onSaved={(photo) => {
            rememberPhotoTitles({ [photo.puzzleId]: photo.name });
            setPhotos((ps) => [photo, ...ps.filter((p) => p.puzzleId !== photo.puzzleId)]);
          }}
          onShowImagined={() => setFilter('Imagined')}
        />
      ) : shown.length > 0 || showAdd ? (
        <ul className="grid">
          {showAdd && (
            <li>
              <Card className="puzzle-card add-card" onClick={() => fileRef.current?.click()} aria-label="Add your photo">
                <div className="puzzle-art add-art"><Icon name="plus" /></div>
                <div className="puzzle-meta">
                  <p className="puzzle-title">Add your photo</p>
                  <p className="muted">Any picture becomes a puzzle</p>
                </div>
              </Card>
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={addPhoto} />
            </li>
          )}
          {shown.map((p) => {
            const isCurrent = p.id === current;
            return (
              <li key={p.id} className="puzzle-item">
                {canDelete && isUpload(p.id) && (
                  <DeletePhoto
                    puzzleId={p.id}
                    title={p.title}
                    onDeleted={() => setPhotos((ps) => ps.filter((x) => x.puzzleId !== p.id))}
                  />
                )}
                <Card
                  className="puzzle-card"
                  onClick={viewOnly ? undefined : () => { if (!isCurrent) onPick(p.id, filter === 'Quick' ? QUICK_COUNT : undefined); }}
                  aria-label={isCurrent ? `${p.title}, the puzzle in this room` : actionLabel(p.title)}
                  aria-current={isCurrent || undefined}
                >
                  <div className="puzzle-art">
                    <ArtImg id={p.id} alt="" />
                    {isCurrent && <span className="today-pill current-pill">In this room</span>}
                  </div>
                  <div className="puzzle-meta">
                    <p className="puzzle-title">{p.title}</p>
                    <p className="muted">{filter === 'Quick' ? '48 pieces, about 10 minutes' : filter === 'Imagined' ? 'Imagined · 48 to 500 pieces' : `${p.style} · 48 to 500 pieces`}</p>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="empty">
          {filter === 'Imagined'
            ? (viewOnly ? 'No imagined pictures here yet.' : 'Pictures you save from Imagine a picture show up here.')
            : (viewOnly ? 'No photos here yet.' : 'Photos you upload will show up here.')}
        </p>
      )}

      <PhotoNameSheet
        file={picked}
        busy={uploading}
        error={uploadError}
        isTaken={nameTaken}
        onSubmit={uploadPicked}
        onCancel={() => setPicked(null)}
      />
    </>
  );
}

/**
 * The trash button on one of your photos. Deleting is refused while a puzzle that
 * isn't finished uses the photo, so nobody's game loses its picture.
 */
function DeletePhoto({ puzzleId, title, onDeleted }: { puzzleId: string; title: string; onDeleted: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const navigate = useNavigate();

  const close = () => { setAsking(false); setNote(null); setBlocked(false); };
  const confirm = async () => {
    if (blocked) { navigate('/puzzles'); return; }
    setBusy(true);
    try {
      const blocking = await backend.deletePhoto(puzzleId);
      if (blocking.length) {
        const n = blocking.length;
        setNote(
          `${title} is still in ${n === 1 ? 'a puzzle' : `${n} puzzles`} that ${n === 1 ? "isn't" : "aren't"} finished `
          + `(${blocking.join(', ')}). Finish or delete ${n === 1 ? 'it' : 'them'} in My puzzles first.`,
        );
        setBlocked(true);
      } else {
        setAsking(false);
        onDeleted();
      }
    } catch {
      setNote("Couldn't delete it. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="photo-trash"
        onClick={() => setAsking(true)}
        aria-label={`Delete ${title}`}
        title="Delete photo"
      >
        <Icon name="trash" />
      </button>
      <ConfirmDialog
        open={asking}
        title={blocked ? 'This photo is still in use' : 'Delete this photo?'}
        body={note ?? `${title} leaves Your photos and its file is deleted. Puzzles you finished with it keep their name and stats, without the picture.`}
        confirm={blocked ? 'Open My puzzles' : note ? 'Try again' : 'Delete photo'}
        busy={busy}
        busyText="Deleting…"
        onConfirm={confirm}
        onCancel={close}
      />
    </>
  );
}
