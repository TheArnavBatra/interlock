import type { SupabaseClient } from '@supabase/supabase-js';
import type { ImagineDb, ImagineStorage, JobRow, StatusRow } from './run.js';

/**
 * Imagine's database and storage through Supabase with the service role (server
 * only). The functions it calls are granted to service_role alone (0017).
 */
export const PREVIEWS = 'imagine-previews';
export const PHOTOS = 'puzzle-images';

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

export const statusFromRow = (r: Record<string, any>): StatusRow => ({
  enabled: r.enabled, paused: r.paused, used: r.used, attempts: r.attempts,
  resetAt: new Date(r.reset_at).toISOString(), saved: r.saved, savedLimit: r.saved_limit,
  working: !!r.working,
  // Before 0019 there is no safety limit column: report the 0017 limit (every call counted).
  requestsUsed: r.requests_used ?? r.used, requestsLimit: r.requests_limit ?? r.attempts,
  previews: (typeof r.previews === 'string' ? JSON.parse(r.previews) : r.previews ?? []).map((p: any) => ({ ...p, expiresAt: new Date(p.expiresAt).toISOString() })),
});

export function supabaseImagineDb(sb: SupabaseClient): ImagineDb {
  const rpc = async <T>(fn: string, args: Record<string, unknown>) => must(await sb.rpc(fn, args)) as T;
  return {
    async status(user) { return statusFromRow((await rpc<any[]>('imagine_status', { p_user: user }))[0]); },
    async admit(user, network, key, hash, style) {
      const [r] = await rpc<any[]>('imagine_admit', { p_user: user, p_network: network, p_key: key, p_hash: hash, p_style: style });
      return { job: r.job, status: r.status, code: r.code };
    },
    async job(user, job) {
      const rows = must(await sb.from('imagine_jobs')
        .select('id, status, reason, charged, title, style, preview_path, width, height, expires_at, puzzle_id')
        .eq('id', job).eq('user_id', user).limit(1)) as Omit<JobRow, 'expired'>[];
      const j = rows[0];
      if (!j) return null;
      return { ...j, expired: !!j.expires_at && Date.parse(j.expires_at) <= Date.now() };
    },
    closeUnchecked: (job, status, reason) => rpc('imagine_close_unchecked', { p_job: job, p_status: status, p_reason: reason }),
    reserve: (job, owner) => rpc('imagine_reserve', { p_job: job, p_owner: owner }),
    async noteRejection(stage, category, style) { await rpc('imagine_note_rejection', { p_stage: stage, p_category: category, p_style: style }); },
    dispatch: (job, owner) => rpc('imagine_dispatch', { p_job: job, p_owner: owner }),
    refund: (job, owner, reason) => rpc('imagine_refund', { p_job: job, p_owner: owner, p_reason: reason }),
    finish: (job, owner, path, bytes, width, height, title) =>
      rpc('imagine_finish', { p_job: job, p_owner: owner, p_path: path, p_bytes: bytes, p_width: width, p_height: height, p_title: title }),
    fail: (job, owner, reason) => rpc('imagine_fail', { p_job: job, p_owner: owner, p_reason: reason }),
    imageCheck: () => rpc('imagine_image_check', {}),
    async pause(seconds) { await rpc('ai_pause', { p_seconds: Math.round(seconds) }); },
    async save(job, user, name, puzzleId) {
      const [r] = await rpc<any[]>('imagine_save', { p_job: job, p_user: user, p_name: name, p_puzzle: puzzleId });
      return { puzzleId: r.puzzle_id, code: r.code };
    },
    discard: (job, user) => rpc('imagine_discard', { p_job: job, p_user: user }),
    async cleanup(limit) { return ((await rpc<any>('imagine_cleanup', { p_limit: limit })) ?? []) as string[]; },
  };
}

export function supabaseImagineStorage(sb: SupabaseClient): ImagineStorage {
  const keptPath = (user: string, job: string) => `${user}/imagined-${job}.jpg`;
  return {
    async putPreview(path, jpeg) {
      must(await sb.storage.from(PREVIEWS).upload(path, jpeg, { contentType: 'image/jpeg', upsert: false }));
    },
    async removePreview(path) { must(await sb.storage.from(PREVIEWS).remove([path])); },
    async keep(previewPath, user, job) {
      const blob = must(await sb.storage.from(PREVIEWS).download(previewPath)) as Blob;
      const path = keptPath(user, job);
      must(await sb.storage.from(PHOTOS).upload(path, new Uint8Array(await blob.arrayBuffer()), { contentType: 'image/jpeg', upsert: true }));
      // The same form as a photo the player uploads (src/net/supabase.ts uploadPhoto).
      return `upload:${sb.storage.from(PHOTOS).getPublicUrl(path).data.publicUrl}`;
    },
    async removeKept(user, job) { must(await sb.storage.from(PHOTOS).remove([keptPath(user, job)])); },
  };
}

/** The player behind a session token, checked by Supabase Auth. */
export async function verifyUser(sb: SupabaseClient, token: string): Promise<{ id: string; anonymous: boolean } | null> {
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data?.user) return null;
  return { id: data.user.id, anonymous: !!(data.user as { is_anonymous?: boolean }).is_anonymous };
}
