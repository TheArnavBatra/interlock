/**
 * Preview and replace upcoming Daily pictures, from your computer:
 *   npm run daily:admin                         page of the next seven (daily-preview/index.html)
 *   npm run daily:admin -- redo 12              new place and picture for #12 (made now)
 *   npm run daily:admin -- use 12 photo.jpg [--title "…"] [--clue "…"]   your own picture for #12
 *   npm run daily:admin -- check photo.jpg      would this picture pass the checks?
 * Only editions not out yet can change.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkPicture, previewPage, redo, useOwn } from '../server/daily/admin';
import { jobDeps, missing } from '../server/daily/env';
import { runDailyArt } from '../server/daily/run';
import { serverClient, supabaseAdminDb, supabaseAdminStorage } from '../server/daily/store';
import { loadLocalEnv } from '../server/daily/local-env';

const [cmd = 'list', ...rest] = process.argv.slice(2).filter((a) => a !== '--');
const flag = (name: string) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
const env = loadLocalEnv();

if (cmd === 'check') {
  const file = rest[0];
  if (!file) throw new Error('Usage: daily:admin -- check photo.jpg');
  console.log(checkPicture(new Uint8Array(readFileSync(file))));
  process.exit(0);
}

const need = cmd === 'redo' ? missing(env) : missing(env).filter((k) => k.startsWith('SUPABASE'));
if (need.length) {
  console.error(`Missing settings: ${need.join(', ')}. Put them in .env.local (see docs/daily-art-setup.md).`);
  process.exit(1);
}
const sb = serverClient(env);
const db = supabaseAdminDb(sb);
const storage = supabaseAdminStorage(sb);
const edition = Number(rest[0]);

if (cmd === 'list') {
  const today = await db.today();
  const rows = await db.rows(Math.max(1, today), today + 7);
  const dir = resolve('daily-preview');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  const images = new Map<number, string>();
  for (const r of rows) {
    if (!r.art_path) continue;
    try {
      writeFileSync(`${dir}/${r.edition}.jpg`, await storage.download(r.art_path));
      images.set(r.edition, `${r.edition}.jpg`);
    } catch (e) { console.warn(`#${r.edition}: couldn't download its picture (${(e as Error).message})`); }
  }
  writeFileSync(`${dir}/index.html`, previewPage(rows, today, (r) => images.get(r.edition) ?? null));
  console.log(`${rows.length} editions. Open ${dir}/index.html (this folder is not committed).`);
} else if (cmd === 'redo' && edition) {
  const plan = await redo(db, storage, edition);
  console.log(`#${edition} is now: ${plan.title} (${plan.theme.place}, ${plan.theme.style}). Making it…`);
  const report = await runDailyArt({ ...jobDeps(env, 'admin'), limits: { perRun: 3 }, log: (l) => console.log(l) });
  console.log(report.made.includes(edition) ? 'Done. Run daily:admin to look.' : 'Not made yet: the next daily run will try again.');
} else if (cmd === 'use' && edition && rest[1]) {
  const art = await useOwn(db, storage, edition, new Uint8Array(readFileSync(rest[1])), { title: flag('--title'), clue: flag('--clue') });
  console.log(`#${edition} now uses your picture (${art.width}×${art.height}).`);
} else {
  console.error('Usage: daily:admin [list] | redo N | use N photo.jpg [--title "…"] [--clue "…"] | check photo.jpg');
  process.exit(1);
}
