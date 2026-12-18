import { describe, expect, it } from 'vitest';
import { cutPuzzle } from '../engine/cut';
import { makeLayout } from '../engine/layout';
import { PuzzleStore } from '../engine/store';
import { hintText, pickHint } from './hint';

const store = (placed: number[] = []) => {
  const cut = cutPuzzle(600, 400, 6, 4, 7);
  const layout = makeLayout(cut);
  const records = cut.pieces.map((p) => ({ idx: p.idx, x: 0.01, y: 0.01, rot: 0, group: p.idx, placed: false, placedBy: null }));
  const s = new PuzzleStore(cut, layout, records);
  for (const i of placed) s.assistPlace(i, 'me');
  return s;
};

describe('the Daily hint', () => {
  it('starts with a corner when nothing is placed', () => {
    const h = pickHint(store())!;
    expect(h).toMatchObject({ idx: 0, next: null, row: 0, col: 0 });
    expect(hintText(h)).toBe('Hint: start with piece 1. It goes in row 1, column 1.');
  });

  it('picks a piece that fits beside a placed one, and says which side', () => {
    const h = pickHint(store([8]))!; // row 1, column 2 is placed
    expect(h).toMatchObject({ idx: 2, next: { idx: 8, side: 'above' } });
    expect(hintText(h)).toBe('Hint: piece 3 goes above piece 9, in row 1, column 3.');
  });

  it('skips pieces someone is holding, and has nothing when all are placed', () => {
    const s = store([8]);
    expect(pickHint(s, new Set([s.pieces[2].group]))!.idx).not.toBe(2);
    expect(pickHint(store(Array.from({ length: 24 }, (_, i) => i)))).toBeNull();
  });
});
