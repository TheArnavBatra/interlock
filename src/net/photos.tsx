import { useEffect, useReducer } from 'react';
import { backend } from './index';
import { artUrl, artUrlAsync, isUpload } from '../engine/art';
import { hasPhotoTitle, puzzleById, setPhotoTitle, type Puzzle } from '../data/library';

const listeners = new Set<() => void>();
const asked = new Set<string>();

/** Keep photo names for puzzleById, and redraw anything showing them. */
export function rememberPhotoTitles(names: Record<string, string>) {
  for (const [id, name] of Object.entries(names)) setPhotoTitle(id, name);
  listeners.forEach((l) => l());
}

/** puzzleById, plus a redraw once an uploaded photo's name has loaded. */
export function usePuzzle(id: string | null | undefined): Puzzle {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    listeners.add(redraw);
    if (id && isUpload(id) && !hasPhotoTitle(id) && !asked.has(id)) {
      asked.add(id);
      backend.photoNames([id]).then(rememberPhotoTitles).catch(() => asked.delete(id));
    }
    return () => { listeners.delete(redraw); };
  }, [id]);
  return puzzleById(id);
}

/** The picture's address for an <img>: '' while a private photo is still loading. */
export function useArtUrl(id: string | null | undefined): string {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const now = id ? artUrl(id) : '';
  useEffect(() => {
    if (!id || now) return;
    let live = true;
    artUrlAsync(id).then(() => { if (live) redraw(); }).catch(() => {});
    return () => { live = false; };
  }, [id, now]);
  return now;
}

/** A puzzle's picture; stays empty (keeping its box) until a private photo has loaded. */
export function ArtImg({ id, ...rest }: { id: string } & Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'>) {
  const src = useArtUrl(id);
  return src ? <img src={src} {...rest} /> : <span className={`${rest.className ?? ''} art-loading`} aria-hidden="true" />;
}
