import { useEffect, useState } from 'react';
import { backend } from './index';
import { setDailyResolver } from '../engine/art';
import { dailySpec } from '../puzzle/daily-spec';
import type { DailyPuzzle } from './types';

/**
 * A Daily edition's picture, title and clue, from the server (stored art) or the
 * procedural drawing when none was ready on its day. An edition that is out
 * never changes, so answers are kept for the session.
 */
const cache = new Map<number, Promise<DailyPuzzle>>();
export function getDailyPuzzle(edition: number): Promise<DailyPuzzle> {
  let p = cache.get(edition);
  if (!p) {
    p = backend.dailyPuzzle(edition);
    p.catch(() => cache.delete(edition));
    cache.set(edition, p);
  }
  return p;
}

/** Title and clue to show: the stored ones, or the drawn picture's. */
export function dailyText(edition: number, puzzle: DailyPuzzle): { title: string; clue: string } {
  if (puzzle.kind === 'art' && puzzle.title && puzzle.clue) return { title: puzzle.title, clue: puzzle.clue };
  const spec = dailySpec(edition);
  return { title: spec.title, clue: spec.clue };
}

/** The edition's title and clue once known (null while loading or if the server can't be reached). */
export function useDailyText(edition: number | null | undefined) {
  const [text, setText] = useState<{ edition: number; title: string; clue: string } | null>(null);
  useEffect(() => {
    if (!edition) return;
    let live = true;
    getDailyPuzzle(edition).then((p) => { if (live) setText({ edition, ...dailyText(edition, p) }); }, () => {});
    return () => { live = false; };
  }, [edition]);
  return text && text.edition === edition ? text : null;
}

setDailyResolver(async (edition) => {
  const p = await getDailyPuzzle(edition);
  return p.kind === 'art' && p.artPath ? backend.dailyArtUrl(p.artPath) : null;
});
