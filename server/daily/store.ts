import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { ArtStorage, DailyDb, Job, RunLimits } from './run.js';
import type { AdminDb, AdminRow, AdminStorage } from './admin.js';

/**
 * The Daily art job's database and storage, through Supabase with the service
 * role (server only). SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are server
 * environment variables, never VITE_ ones.
 */
export const BUCKET = 'daily-art';

export function serverClient(env: Record<string, string | undefined> = process.env): SupabaseClient {
  const url = env.SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set');
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    // The server never opens realtime. Node 20 (the local dev server) has no
    // WebSocket, and the client refuses to start without one; Vercel's Node 22 has it.
    ...(typeof globalThis.WebSocket === 'undefined' ? { realtime: { transport: NoSocket as never } } : {}),
  });
}

/** Stands in for WebSocket where Node lacks one; using it is a bug. */
class NoSocket {
  constructor() { throw new Error('realtime is not used on the server'); }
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

export function supabaseAdminDb(sb: SupabaseClient): AdminDb {
  return {
    ...supabaseDailyDb(sb),
    async today() {
      // The window starts tomorrow (or at #1 before launch).
      const [w] = must(await sb.rpc('daily_art_window')) as { first_edition: number }[];
      return w.first_edition - 1;
    },
    async rows(first, last) {
      return must(await sb.from('daily_puzzles')
        .select('edition, status, source, title, clue, prompt, theme, art_path, attempts, last_error')
        .gte('edition', first).lte('edition', last).order('edition')) as AdminRow[];
    },
    async redo(edition, p) {
      return must(await sb.rpc('redo_daily_puzzle', { p_edition: edition, p_theme: p.theme, p_prompt: p.prompt, p_title: p.title, p_clue: p.clue, p_seed: p.seed })) as string | null;
    },
    async setArt(edition, a, title, clue) {
      return must(await sb.rpc('set_daily_art', {
        p_edition: edition, p_path: a.path, p_hash: a.hash, p_width: a.width, p_height: a.height, p_title: title ?? '', p_clue: clue ?? '',
      })) as string | null;
    },
  };
}

export function supabaseAdminStorage(sb: SupabaseClient): AdminStorage {
  return {
    ...supabaseArtStorage(sb),
    async download(path) {
      const blob = must(await sb.storage.from(BUCKET).download(path)) as Blob;
      return new Uint8Array(await blob.arrayBuffer());
    },
  };
}

/** The shared Cloudflare ledger (migration 0017). */
export interface Ledger {
  recordDailyCall(ref: string): Promise<boolean>;
  pause(seconds: number): Promise<void>;
}
export function supabaseLedger(sb: SupabaseClient): Ledger {
  return {
    async recordDailyCall(ref) { return must(await sb.rpc('ai_record_daily_call', { p_ref: ref })) as boolean; },
    async pause(seconds) { must(await sb.rpc('ai_pause', { p_seconds: Math.round(seconds) })); },
  };
}
