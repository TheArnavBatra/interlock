import { useEffect, useReducer } from 'react';
import { backend } from './index';
import { isUpload } from '../engine/art';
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
