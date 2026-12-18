import { describe, expect, it } from 'vitest';
import { CODE_ALPHABET, formatCode, generateCode, isValidCode, normalizeCode, spokenCode } from './code';
import { mulberry32, randomSeed, shuffle } from './rng';
import { lastPlayedLabel, lastPlayedPhrase } from './when';
import { dailyPuzzle, PIECE_OPTIONS, pieceOption, puzzleById, PUZZLES, setPhotoTitle } from '../data/library';
import { fullCrop } from '../ui/Cropper';

describe('room codes', () => {
  it('leaves out look-alike characters', () => {
    for (const c of 'O0I1S5B8') expect(CODE_ALPHABET).not.toContain(c);
  });

  it('makes valid 6-character codes', () => {
    const codes = Array.from({ length: 2000 }, generateCode);
    expect(codes.every(isValidCode)).toBe(true);
    expect(new Set(codes).size).toBeGreaterThan(1990);
  });

  it('accepts what people type', () => {
    expect(normalizeCode(' kq7-4hm ')).toBe('KQ74HM');
    expect(normalizeCode('kq7 4hm')).toBe('KQ74HM');
  });

  it('rejects bad codes', () => {
    for (const bad of ['', 'KQ74H', 'KQ74HMX', 'KQ74H0', 'KQ74HO', 'kq74hm', 'KQ7 4HM', '🙂🙂🙂']) expect(isValidCode(bad)).toBe(false);
  });

  it('formats codes to show and to read aloud', () => {
    expect(formatCode('KQ74HM')).toBe('KQ7 4HM');
    expect(spokenCode('KQ74HM')).toBe('K Q 7 4 H M');
  });
});

describe('random numbers', () => {
  it('repeats for the same seed and differs for another', () => {
    const a = mulberry32(5), b = mulberry32(5), c = mulberry32(6);
    const sa = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(sa);
    expect([c(), c(), c()]).not.toEqual(sa);
  });

  it('stays between 0 and 1', () => {
    const r = mulberry32(0);
    for (let i = 0; i < 5000; i++) { const x = r(); expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThan(1); }
  });

  it('handles odd seeds', () => {
    for (const s of [-1, 2 ** 32, 2 ** 40, NaN]) expect(Number.isFinite(mulberry32(s)())).toBe(true);
    const seed = randomSeed();
    expect(Number.isInteger(seed) && seed >= 0 && seed < 2 ** 31).toBe(true);
  });

  it('shuffles into the same items', () => {
    const xs = Array.from({ length: 50 }, (_, i) => i);
    const s = shuffle([...xs], mulberry32(1));
    expect([...s].sort((a, b) => a - b)).toEqual(xs);
    expect(s).not.toEqual(xs);
  });
});

describe('last played', () => {
  const now = new Date(2026, 11, 18, 15, 0);
  const ago = (days: number, hour = 12) => new Date(2026, 11, 18 - days, hour).toISOString();

  it('names recent days', () => {
    expect(lastPlayedLabel(ago(0, 1), now)).toBe('Today');
    expect(lastPlayedLabel(ago(1, 23), now)).toBe('Yesterday');
    expect(lastPlayedLabel(ago(3), now)).toBe('3 days ago');
    expect(lastPlayedLabel(ago(7), now)).toBe('1 week ago');
    expect(lastPlayedLabel(ago(13), now)).toBe('1 week ago');
    expect(lastPlayedLabel(ago(14), now)).toBe('2 weeks ago');
  });

  it('gives a date for anything older, and the year only when it differs', () => {
    expect(lastPlayedLabel(ago(40), now)).not.toMatch(/2026/);
    expect(lastPlayedLabel(new Date(2025, 5, 1).toISOString(), now)).toMatch(/2025/);
  });

  it('treats a future time (clock skew) as today', () => {
    expect(lastPlayedLabel(new Date(2026, 11, 19).toISOString(), now)).toBe('Today');
  });

  it('fits in a sentence', () => {
    expect(lastPlayedPhrase(ago(0), now)).toBe('today');
    expect(lastPlayedPhrase(ago(1), now)).toBe('yesterday');
    expect(lastPlayedPhrase(ago(3), now)).toBe('3 days ago');
    expect(lastPlayedPhrase(ago(60), now)).toMatch(/^on /);
  });
});

describe('the library', () => {
  it('has unique ids and titles, each with colour groups', () => {
    expect(new Set(PUZZLES.map((p) => p.id)).size).toBe(PUZZLES.length);
    expect(new Set(PUZZLES.map((p) => p.title)).size).toBe(PUZZLES.length);
    for (const p of PUZZLES) expect(p.groups.length).toBeGreaterThan(0);
  });

  it('changes the daily puzzle at midnight UTC, the same for everyone', () => {
    const d = (iso: string) => dailyPuzzle(new Date(iso)).id;
    expect(d('2026-12-18T00:00:00Z')).toBe(d('2026-12-18T23:59:59Z'));
    expect(d('2026-12-18T23:59:59Z')).not.toBe(d('2026-12-19T00:00:00Z'));
    expect(d('2026-12-18T23:30:00-05:00')).toBe(d('2026-12-19T04:30:00Z'));
  });

  it('visits every puzzle in turn', () => {
    const seen = new Set<string>();
    for (let i = 0; i < PUZZLES.length; i++) seen.add(dailyPuzzle(new Date(Date.UTC(2026, 0, 1 + i))).id);
    expect(seen.size).toBe(PUZZLES.length);
  });

  it('finds puzzles, and never shows another puzzle for an unknown id', () => {
    expect(puzzleById(PUZZLES[1].id)).toBe(PUZZLES[1]);
    for (const id of ['nope', 'daily:v9:1', '', null, undefined]) {
      const p = puzzleById(id);
      expect(PUZZLES).not.toContain(p);
      expect(p).toMatchObject({ title: 'Puzzle not available', missing: true });
    }
  });

  it("names uploaded photos, as 'Your photo' until the name loads", () => {
    const id = 'upload:abc/def.jpg';
    expect(puzzleById(id)).toMatchObject({ title: 'Your photo', style: 'Photo' });
    setPhotoTitle(id, 'Beach day');
    expect(puzzleById(id).title).toBe('Beach day');
  });

  it('piece-count grids multiply to their count', () => {
    for (const o of PIECE_OPTIONS) expect(o.cols * o.rows).toBe(o.count);
  });

  it('falls back to 120 pieces for an unknown count', () => {
    expect(pieceOption(48).count).toBe(48);
    expect(pieceOption(7).count).toBe(120);
  });
});

describe('photo crop', () => {
  it('keeps any photo up to 2:1 whole', () => {
    for (const [w, h] of [[100, 100], [200, 100], [100, 200], [4032, 3024]]) expect(fullCrop(w, h)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('centres a 2:1 crop on a very wide or tall photo', () => {
    const wide = fullCrop(400, 100);
    expect(wide.w).toBeCloseTo(0.5); expect(wide.x).toBeCloseTo(0.25); expect(wide.h).toBe(1);
    const tall = fullCrop(100, 400);
    expect(tall.h).toBeCloseTo(0.5); expect(tall.y).toBeCloseTo(0.25); expect(tall.w).toBe(1);
  });
});
