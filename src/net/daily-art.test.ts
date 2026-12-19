// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { localBackend } from './local';
import { DAILY_ART } from './local';
import { dailyText, getDailyPuzzle } from './daily-puzzle';
import { artUrl, artUrlAsync } from '../engine/art';
import { dailySpec } from '../puzzle/daily-spec';
import { editionAt } from '../lib/daily';

vi.mock('../puzzle/gallery', () => ({
  galleryThumbUrl: (id: string) => `drawn:${id}`,
  galleryUrl: (id: string) => `drawn-full:${id}`,
  findGallery: (id: string) => ({ id, name: id, draw: () => {} }),
  galleryImage: () => { throw new Error('not drawn here'); },
}));

// A few weeks after launch, so the editions before today exist.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-20T12:00:00Z') });
const today = editionAt(new Date());
afterEach(() => localStorage.clear());

describe('which picture a Daily shows', () => {
  it('a stored picture, title and clue when the server has one for that edition', async () => {
    localStorage.setItem(DAILY_ART, JSON.stringify({ [today - 1]: { title: 'Lanterns', clue: 'A hundred small wishes.', url: 'data:image/jpeg;base64,AAAA' } }));
    const p = await getDailyPuzzle(today - 1);
    expect(p).toEqual({ edition: today - 1, kind: 'art', title: 'Lanterns', clue: 'A hundred small wishes.', artPath: `local:${today - 1}` });
    expect(dailyText(today - 1, p)).toEqual({ title: 'Lanterns', clue: 'A hundred small wishes.' });
    expect(artUrl(`daily:${today - 1}`)).toBe(''); // never the drawn one while it resolves
    expect(await artUrlAsync(`daily:${today - 1}`)).toBe('data:image/jpeg;base64,AAAA');
  });

  it('the drawn picture, with its own title and clue, when none was ready', async () => {
    const p = await getDailyPuzzle(today - 2);
    expect(p.kind).toBe('drawn');
    expect(dailyText(today - 2, p)).toEqual({ title: dailySpec(today - 2).title, clue: dailySpec(today - 2).clue });
    expect(await artUrlAsync(`daily:${today - 2}`)).toBe(`drawn:daily:${today - 2}`);
  });

  it("doesn't guess when the server can't say: the picture fails instead of showing a different one", async () => {
    const spy = vi.spyOn(localBackend, 'dailyPuzzle').mockRejectedValueOnce(new Error('offline'));
    await expect(artUrlAsync(`daily:${today - 3}`)).rejects.toThrow('offline');
    spy.mockRestore();
    // It tries again next time.
    expect(await artUrlAsync(`daily:${today - 3}`)).toBe(`drawn:daily:${today - 3}`);
  });

  it('never serves an edition that is not out yet', async () => {
    await expect(localBackend.dailyPuzzle(today + 1)).rejects.toThrow('daily_not_out');
    await expect(localBackend.dailyPuzzle(0)).rejects.toThrow('daily_not_out');
  });
});

describe('the app never makes pictures', () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) ? [p] : [];
  });

  it('has no Cloudflare address, server secret or server code in anything that ships to browsers', () => {
    for (const f of files('src')) {
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/api\.cloudflare\.com|CLOUDFLARE_|SERVICE_ROLE|CRON_SECRET|flux-1-schnell/);
      expect(text, f).not.toMatch(/from ['"][./]*\/server\//);
      expect(text, f).not.toMatch(/\/api\/cron/);
    }
  });
});
