import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { editionStart } from '../../../src/lib/daily';
import type { AdminDb } from '../admin';
import type { ArtStorage, DailyDb } from '../run';

/**
 * Tests only: every migration in an in-memory Postgres, and the Daily art job's
 * database through the same SQL functions the server calls with its secret key.
 */
export type Row = Record<string, any>;

export async function freshDb() {
  const db = new PGlite();
  await db.exec(readFileSync('supabase/test/supabase-stub.sql', 'utf8'));
  for (const f of readdirSync('supabase/migrations').filter((f: string) => f.endsWith('.sql')).sort()) await db.exec(readFileSync(`supabase/migrations/${f}`, 'utf8'));
  const q = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
  const setClock = (at: Date) => q(`select set_config('interlock.test_now', $1, false)`, [at.toISOString()]);
  const noonOf = (e: number) => new Date(editionStart(e).getTime() + 12 * 3_600_000);
  /** What a signed-in player gets for an edition. */
  const asPlayer = async (sql: string, params: unknown[] = []) => {
    await q(`select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false)`);
    return q(sql, params);
  };
  return { db, q, setClock, noonOf, asPlayer, jobDb: jobDb(q), adminDb: adminDb(q) };
}

type Q = (sql: string, params?: unknown[]) => Promise<Row[]>;

export const jobDb = (q: Q): DailyDb => ({
  async window() { const [w] = await q(`select * from daily_art_window()`); return { first: w.first_edition, last: w.last_edition }; },
  async plan(rows) {
    const [r] = await q(`select plan_daily_puzzles($1::jsonb) as n`, [JSON.stringify(rows.map(({ edition, theme, prompt, title, clue, seed }) => ({ edition, theme, prompt, title, clue, seed })))]);
    return r.n;
  },
  async reserve(owner, l) {
    const [j] = await q(`select * from reserve_daily_job($1, $2, $3, $4)`, [owner, l.maxAttempts, l.dailyCap, l.leaseSeconds]);
    return j ? { edition: j.edition, prompt: j.prompt, seed: j.seed, attempts: j.attempts } : null;
  },
  async complete(edition, owner, a) {
    const [r] = await q(`select complete_daily_job($1, $2, $3, $4, $5, $6, $7) as ok`, [edition, owner, a.path, a.hash, a.width, a.height, a.model]);
    return r.ok;
  },
  async fail(edition, owner, error, refund) {
    const [r] = await q(`select fail_daily_job($1, $2, $3, $4) as ok`, [edition, owner, error, refund]);
    return r.ok;
  },
  async recentHashes(limit) {
    return (await q(`select art_hash from daily_puzzles where status = 'ready' order by edition desc limit $1`, [limit])).map((r) => r.art_hash);
  },
});

export const adminDb = (q: Q): AdminDb => ({
  ...jobDb(q),
  async today() { const [r] = await q(`select daily_edition(daily_now()) as e`); return r.e; },
  async rows(first, last) {
    return (await q(`select edition, status, source, title, clue, prompt, theme, art_path, attempts, last_error from daily_puzzles where edition between $1 and $2 order by edition`, [first, last])) as never;
  },
  async redo(edition, p) {
    const [r] = await q(`select redo_daily_puzzle($1, $2::jsonb, $3, $4, $5, $6) as old`, [edition, JSON.stringify(p.theme), p.prompt, p.title, p.clue, p.seed]);
    return r.old;
  },
  async setArt(edition, a, title, clue) {
    const [r] = await q(`select set_daily_art($1, $2, $3, $4, $5, $6, $7) as old`, [edition, a.path, a.hash, a.width, a.height, title ?? '', clue ?? '']);
    return r.old;
  },
});

/** A bucket in memory. `failing` makes every upload fail. */
export function memStorage(files: Map<string, Uint8Array>, failing = false): ArtStorage & { download(path: string): Promise<Uint8Array> } {
  return {
    async upload(path, bytes) {
      if (failing) throw new Error('bucket unavailable');
      if (files.has(path)) throw new Error('The resource already exists');
      files.set(path, bytes);
    },
    async remove(path) { files.delete(path); },
    async download(path) {
      const f = files.get(path);
      if (!f) throw new Error('Object not found');
      return f;
    },
  };
}
