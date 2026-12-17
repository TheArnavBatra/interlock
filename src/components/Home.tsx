import { useEffect, useState } from 'react';
import { GALLERY, galleryImage } from '../puzzle/gallery';
import { gridFor } from '../puzzle/cut';

const SIZES = [
  { name: 'Small', target: 48 },
  { name: 'Medium', target: 100 },
  { name: 'Large', target: 200 },
] as const;

interface Props {
  onStart: (image: HTMLCanvasElement, count: number) => void;
}

const MAX_SIDE = 2400;

/** Load a user's photo and downscale it so the longest side is ≤ 2400px. */
async function loadPhoto(file: File): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file);
  const s = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * s);
  canvas.height = Math.round(bitmap.height * s);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas;
}

/** Actual piece count the cutter will produce for this picture and size. */
function actualCount(img: HTMLCanvasElement, target: number): number {
  const { cols, rows } = gridFor(img.width / img.height, target);
  return cols * rows;
}

export function Home({ onStart }: Props) {
  const [art, setArt] = useState<Record<string, string>>({});
  const [choice, setChoice] = useState<string>(GALLERY[0].id);
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [target, setTarget] = useState<number>(100);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const a: Record<string, string> = {};
    for (const g of GALLERY) a[g.id] = galleryImage(g.id).toDataURL('image/jpeg', 0.85);
    setArt(a);
  }, []);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      const c = await loadPhoto(file);
      setPhoto(c);
      setPhotoUrl(c.toDataURL('image/jpeg', 0.85));
      setChoice('photo');
    } catch {
      setError("That file isn't an image this browser can open. Try a JPG or PNG.");
    }
  };

  const image = choice === 'photo' && photo ? photo : galleryImage(choice);
  const lidUrl = choice === 'photo' ? photoUrl : art[choice];
  const count = actualCount(image, target);

  return (
    <main className="home">
      <figure className="lid" aria-label="Puzzle box preview">
        {lidUrl && <img key={lidUrl.slice(-40)} src={lidUrl} alt="" className="lid-art" />}
        <div className="lid-scrim" />
        <h1 className="lid-title">Puzzle Together</h1>
        <div className="sticker" aria-live="polite">
          <span className="sticker-num">{count}</span>
          <span className="sticker-word">pieces</span>
        </div>
      </figure>

      <div className="controls">
        <p className="intro">Choose a picture and a size, then solve it side by side.</p>

        <fieldset>
          <legend>Picture</legend>
          <div className="pictures">
            {GALLERY.map((g) => (
              <label key={g.id} className="pick">
                <input
                  type="radio"
                  name="picture"
                  checked={choice === g.id}
                  onChange={() => setChoice(g.id)}
                />
                {art[g.id] && <img src={art[g.id]} alt="" />}
                <span>{g.name}</span>
              </label>
            ))}
            <label className={`pick upload${choice === 'photo' ? ' is-chosen' : ''}`}>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => onFile(e.target.files?.[0])}
              />
              {photoUrl ? <img src={photoUrl} alt="" /> : <div className="plus" aria-hidden>+</div>}
              <span>{photoUrl ? 'Your photo' : 'Add your photo'}</span>
            </label>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </fieldset>

        <fieldset>
          <legend>Size</legend>
          <div className="sizes">
            {SIZES.map((s) => (
              <label key={s.name} className="size">
                <input
                  type="radio"
                  name="size"
                  checked={target === s.target}
                  onChange={() => setTarget(s.target)}
                />
                <span className="size-name">{s.name}</span>
                <span className="size-count">{actualCount(image, s.target)} pieces</span>
              </label>
            ))}
          </div>
        </fieldset>

        <button className="start" onClick={() => onStart(image, target)}>
          Start puzzle
        </button>
      </div>
    </main>
  );
}
