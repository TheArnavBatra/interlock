import { redoPlan, type DailyPlan } from './plan.js';
import { ImageRejected, cropTo3x2, decode, measure, prepare } from './image.js';
import type { ArtStorage, DailyDb } from './run.js';

/**
 * Preview and replace upcoming Daily pictures (npm run daily:admin). Runs on your
 * computer with the secret key; the website has no admin page. Only editions not
 * out yet can change (the database refuses the rest).
 */
export interface AdminRow {
  edition: number;
  status: string;
  source: string;
  title: string;
  clue: string;
  prompt: string;
  theme: { place: string; style: string; variant?: number } & Record<string, unknown>;
  art_path: string | null;
  attempts: number;
  last_error: string | null;
}
export interface AdminDb extends DailyDb {
  today(): Promise<number>;
  rows(first: number, last: number): Promise<AdminRow[]>;
  redo(edition: number, plan: DailyPlan): Promise<string | null>;
  setArt(edition: number, art: { path: string; hash: string; width: number; height: number }, title?: string, clue?: string): Promise<string | null>;
}
export type AdminStorage = ArtStorage & { download(path: string): Promise<Uint8Array> };

/** Start an edition over with a different place and scene. The next run (or daily:init) makes its picture. */
export async function redo(db: AdminDb, storage: AdminStorage, edition: number): Promise<DailyPlan> {
  const [row] = await db.rows(edition, edition);
  if (!row) throw new Error(`#${edition} isn't planned yet (only the next seven days are).`);
  const plan = redoPlan(edition, (row.theme.variant ?? 0) + 1);
  const old = await db.redo(edition, plan);
  if (old) await storage.remove(old).catch(() => {});
  return plan;
}

/** Use your own picture for an edition not out yet, after the same checks as generated ones. */
export async function useOwn(db: AdminDb, storage: AdminStorage, edition: number, bytes: Uint8Array, text: { title?: string; clue?: string } = {}) {
  const [row] = await db.rows(edition, edition);
  if (!row) throw new Error(`#${edition} isn't planned yet (only the next seven days are).`);
  const others = (await db.recentHashes(60));
  const art = prepare(bytes, others);
  const path = `${edition}/own-${art.sha}.jpg`;
  await storage.upload(path, art.jpeg);
  try {
    const old = await db.setArt(edition, { path, hash: art.hash, width: art.width, height: art.height }, text.title, text.clue);
    if (old && old !== path) await storage.remove(old).catch(() => {});
  } catch (e) {
    await storage.remove(path).catch(() => {});
    throw e;
  }
  return art;
}

/** Would this picture pass? With the numbers behind the answer. */
export function checkPicture(bytes: Uint8Array) {
  try {
    const m = measure(cropTo3x2(decode(bytes)));
    try { prepare(bytes); return { ok: true as const, ...m }; } catch (e) {
      if (e instanceof ImageRejected) return { ok: false as const, reason: e.reason, ...m };
      throw e;
    }
  } catch (e) {
    if (e instanceof ImageRejected) return { ok: false as const, reason: e.reason };
    throw e;
  }
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** A local page of the coming pictures, for you only (it shows the future). */
export function previewPage(rows: AdminRow[], today: number, image: (row: AdminRow) => string | null): string {
  const cards = rows.map((r) => {
    const src = image(r);
    const out = r.edition <= today;
    return `<article class="card">
  ${src ? `<img src="${esc(src)}" alt="">` : `<div class="none">${esc(r.status === 'ready' ? 'picture missing' : out ? 'drawn picture (fallback)' : r.status)}</div>`}
  <h2>#${r.edition} · ${esc(r.title)}${out ? ' <small>(out)</small>' : ''}</h2>
  <p class="clue">${esc(r.clue)}</p>
  <p class="meta">${esc(r.theme.place)} · ${esc(String(r.theme.style))} · ${esc(r.status)}${r.source === 'upload' ? ' · your picture' : ''} · ${r.attempts} tries${r.last_error ? ` · last error: ${esc(r.last_error)}` : ''}</p>
  ${out ? '' : `<p class="cmd">Replace: <code>npm run daily:admin -- redo ${r.edition}</code> or <code>npm run daily:admin -- use ${r.edition} photo.jpg</code></p>`}
  <details><summary>Prompt</summary><p>${esc(r.prompt)}</p></details>
</article>`;
  }).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Interlock Daily · coming up</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;background:#f4efe6;color:#2a2622;margin:0;padding:24px}
h1{font:600 24px/1.2 Georgia,serif;margin:0 0 4px}.sub{margin:0 0 20px;color:#6b625a}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:20px}
.card{background:#fbf8f2;border-radius:14px;overflow:hidden;box-shadow:0 1px 3px #0002}
.card img,.none{display:block;width:100%;aspect-ratio:3/2;object-fit:cover;background:#e6dfd3}
.none{display:grid;place-items:center;color:#6b625a}
.card h2{font:600 17px/1.3 Georgia,serif;margin:12px 14px 4px}.card p,.card details{margin:4px 14px}
.clue{font-style:italic}.meta,.cmd{color:#6b625a;font-size:13px}details{margin-bottom:14px!important;font-size:13px}
</style></head><body><h1>Interlock Daily · coming up</h1><p class="sub">Today is #${today}. Private: this page shows pictures players haven't seen.</p><main>
${cards}
</main></body></html>`;
}
