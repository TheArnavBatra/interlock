import { useEffect, useReducer, useState } from 'react';
import { Icon } from '../ui/Icon';
import { backend } from './index';
import { artUrl, artUrlAsync, isArtGone, isUpload } from '../engine/art';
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

/**
 * The picture's address for an <img>: '' while a private photo is still loading.
 * `gone` is set once it's known the owner deleted the photo.
 */
export function useArtUrl(id: string | null | undefined): { src: string; gone: boolean } {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [gone, setGone] = useState<string | null>(null);
  const now = id ? artUrl(id) : '';
  useEffect(() => {
    if (!id || now) return;
    let live = true;
    artUrlAsync(id)
      .then(() => { if (live) redraw(); })
      .catch((e) => { if (live && isArtGone(e)) setGone(id); });
    return () => { live = false; };
  }, [id, now]);
  return { src: now, gone: !!id && gone === id };
}

/** What shows in place of a picture that can't load: a deleted photo, or one this version doesn't know. */
export const goneLabel = (id: string) => (isUpload(id) ? 'Photo deleted' : 'Picture not available');

/**
 * A puzzle's picture; stays empty (keeping its box) until a private photo has
 * loaded, and shows "Photo deleted" in its place if the owner deleted it.
 */
export function ArtImg({ id, ...rest }: { id: string } & Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'>) {
  const { src, gone } = useArtUrl(id);
  if (src) return <img src={src} {...rest} />;
  if (gone) return <span className={`${rest.className ?? ''} art-gone`}><Icon name="image" />{goneLabel(id)}</span>;
  return <span className={`${rest.className ?? ''} art-loading`} aria-hidden="true" />;
}
