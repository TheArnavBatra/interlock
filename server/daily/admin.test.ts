import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkPicture, previewPage, redo, useOwn, type AdminDb } from './admin';
import { dailyPlan } from './plan';
import { sceneJpeg } from './fixtures';
import { runDailyArt } from './run';
import { freshDb, memStorage, type Row } from './testing/pg';

let t: Awaited<ReturnType<typeof freshDb>>;
let db: AdminDb;
let files: Map<string, Uint8Array>;
beforeAll(async () => { t = await freshDb(); db = t.adminDb; }, 60_000);

let base = 500;
const fill = () => runDailyArt({
  db, storage: memStorage(files), model: 'test', owner: 'fill', limits: { perRun: 7 },
  generate: async (_p, seed) => sceneJpeg(seed % 100000),
});
beforeEach(async () => {
  base += 30;
  files = new Map();
  await t.setClock(t.noonOf(base));
});
const row = async (e: number): Promise<Row> => (await t.q(`select * from daily_puzzles where edition = $1`, [e]))[0];

describe('preview and replace', () => {
  it('redo gives an upcoming edition a new place, deletes its old picture, and the next run makes it', async () => {
    await fill();
    const before = await row(base + 3);
    const plan = await redo(db, memStorage(files), base + 3);
    expect(plan.theme.place).not.toBe(dailyPlan(base + 3).theme.place);
    expect(files.has(before.art_path)).toBe(false);
    const after = await row(base + 3);
    expect([after.status, after.title, after.theme.variant]).toEqual(['pending', plan.title, 1]);
    const r = await fill();
    expect(r.made).toEqual([base + 3]);
    // A second redo moves on again.
    expect((await redo(db, memStorage(files), base + 3)).theme.variant).toBe(2);
  });

  it('use puts your own checked picture on an upcoming edition, with your title', async () => {
    await fill();
    const old = (await row(base + 2)).art_path;
    const art = await useOwn(db, memStorage(files), base + 2, sceneJpeg(777, 1600, 1200), { title: 'Our trip' });
    const r = await row(base + 2);
    expect([r.status, r.source, r.title, r.width, r.height]).toEqual(['ready', 'upload', 'Our trip', 1600, 1067]);
    expect(art.width / art.height).toBeCloseTo(1.5, 2);
    expect(files.has(old)).toBe(false);
    expect(files.has(r.art_path)).toBe(true);
  });

  it('refuses a picture that fails the checks, and anything for an edition that is out', async () => {
    await fill();
    await expect(useOwn(db, memStorage(files), base + 2, sceneJpeg(1, 1024, 1024, { solid: [9, 9, 9] }))).rejects.toThrow('blank');
    await t.setClock(t.noonOf(base + 1));
    const count = files.size;
    await expect(useOwn(db, memStorage(files), base + 1, sceneJpeg(778))).rejects.toThrow('daily_published');
    expect(files.size).toBe(count); // the upload was cleaned up
    await expect(redo(db, memStorage(files), base + 1)).rejects.toThrow('daily_published');
    await expect(redo(db, memStorage(files), base + 40)).rejects.toThrow(/isn't planned/);
  });

  it('check explains a picture without saving anything', () => {
    expect(checkPicture(sceneJpeg(3))).toMatchObject({ ok: true, width: 1024, height: 683, flat: 0 });
    expect(checkPicture(sceneJpeg(3, 1536, 1024, { flatTop: 0.5 }))).toMatchObject({ ok: false, reason: 'flat_areas', flat: 12 });
    expect(checkPicture(new Uint8Array([1, 2]))).toEqual({ ok: false, reason: 'not_jpeg' });
  });

  it('the preview page shows each edition and escapes what it prints', () => {
    const html = previewPage([
      { edition: 9, status: 'ready', source: 'ai', title: 'A <b>bold</b> title', clue: 'A clue.', prompt: 'p', theme: { place: 'bakery', style: 'gouache' }, art_path: '9/x.jpg', attempts: 1, last_error: null },
      { edition: 10, status: 'failed', source: 'ai', title: 'T', clue: 'C.', prompt: 'p', theme: { place: 'pond', style: 'papercut' }, art_path: null, attempts: 4, last_error: 'blank' },
    ], 8, (r) => (r.art_path ? `${r.edition}.jpg` : null));
    expect(html).toContain('A &lt;b&gt;bold&lt;/b&gt; title');
    expect(html).toContain('<img src="9.jpg"');
    expect(html).toContain('daily:admin -- redo 10');
    expect(html).toContain('last error: blank');
  });
});
