import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ArtStorage, DailyDb, Job, RunLimits } from './run';

/**
 * The Daily art job's database and storage, through Supabase with the service
 * role (server only). SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are server
 * environment variables, never VITE_ ones.
 */
export const BUCKET = 'daily-art';

export function serverClient(env: Record<string, string | undefined> = process.env): SupabaseClient {
  const url = env.SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

export function supabaseDailyDb(sb: SupabaseClient): DailyDb {
  return {
    async window() {
      const [w] = must(await sb.rpc('daily_art_window')) as { first_edition: number; last_edition: number }[];
      return { first: w.first_edition, last: w.last_edition };
    },
    async plan(rows) {
      return must(await sb.rpc('plan_daily_puzzles', {
        p_rows: rows.map((r) => ({ edition: r.edition, theme: r.theme, prompt: r.prompt, title: r.title, clue: r.clue, seed: r.seed })),
      })) as number;
    },
    async reserve(owner: string, l: RunLimits) {
      const rows = must(await sb.rpc('reserve_daily_job', {
        p_owner: owner, p_max_attempts: l.maxAttempts, p_daily_cap: l.dailyCap, p_lease_seconds: l.leaseSeconds,
      })) as Job[] | null;
      const j = rows?.[0];
      return j ? { edition: j.edition, prompt: j.prompt, seed: j.seed, attempts: j.attempts } : null;
    },
    async complete(edition, owner, a) {
      return must(await sb.rpc('complete_daily_job', {
        p_edition: edition, p_owner: owner, p_path: a.path, p_hash: a.hash, p_width: a.width, p_height: a.height, p_model: a.model,
      })) as boolean;
    },
    async fail(edition, owner, error, refund) {
      return must(await sb.rpc('fail_daily_job', { p_edition: edition, p_owner: owner, p_error: error, p_refund: refund })) as boolean;
    },
    async recentHashes(limit) {
      const rows = must(await sb.from('daily_puzzles').select('art_hash').eq('status', 'ready').order('edition', { ascending: false }).limit(limit)) as { art_hash: string }[];
      return rows.map((r) => r.art_hash);
    },
  };
}

export function supabaseArtStorage(sb: SupabaseClient): ArtStorage {
  return {
    async upload(path, bytes) {
      must(await sb.storage.from(BUCKET).upload(path, bytes, { contentType: 'image/jpeg', upsert: false }));
    },
    async remove(path) {
      must(await sb.storage.from(BUCKET).remove([path]));
    },
  };
}
