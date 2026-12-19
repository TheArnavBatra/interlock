import { vi } from 'vitest';
import type { ImagineDb, ImagineStorage, JobRow } from '../run';
import { statusFromRow } from '../store';
import type { Row } from '../../daily/testing/pg';

/** Tests only: Imagine's database through the same SQL functions the server calls. */
type Q = (sql: string, params?: unknown[]) => Promise<Row[]>;

export const imagineDb = (q: Q): ImagineDb => ({
  async status(user) { return statusFromRow((await q(`select * from imagine_status($1)`, [user]))[0]); },
  async admit(user, network, key, hash, style) {
    const [r] = await q(`select * from imagine_admit($1, $2, $3, $4, $5)`, [user, network, key, hash, style]);
    return { job: r.job, status: r.status, code: r.code };
  },
  async job(user, job) {
    const [j] = await q(`select id, status, reason, charged, title, style, preview_path, width, height, expires_at, puzzle_id,
                          coalesce(expires_at <= daily_now(), false) as expired
                         from imagine_jobs where id = $1 and user_id = $2`, [job, user]);
    return (j ? { ...j, expires_at: j.expires_at ? new Date(j.expires_at).toISOString() : null } : null) as JobRow | null;
  },
  async closeUnchecked(job, status, reason) { return (await q(`select imagine_close_unchecked($1, $2, $3) as ok`, [job, status, reason]))[0].ok; },
  async reserve(job, owner) { return (await q(`select imagine_reserve($1, $2) as r`, [job, owner]))[0].r; },
  async noteRejection(stage, category, style) { await q(`select imagine_note_rejection($1, $2, $3)`, [stage, category, style]); },
  async dispatch(job, owner) { return (await q(`select imagine_dispatch($1, $2) as ok`, [job, owner]))[0].ok; },
  async refund(job, owner, reason) { return (await q(`select imagine_refund($1, $2, $3) as ok`, [job, owner, reason]))[0].ok; },
  async finish(job, owner, path, bytes, w, h, title) {
    return (await q(`select imagine_finish($1, $2, $3, $4, $5, $6, $7) as ok`, [job, owner, path, bytes, w, h, title]))[0].ok;
  },
  async fail(job, owner, reason) { return (await q(`select imagine_fail($1, $2, $3) as ok`, [job, owner, reason]))[0].ok; },
  async imageCheck() { return (await q(`select imagine_image_check() as ok`))[0].ok; },
  async pause(seconds) { await q(`select ai_pause($1)`, [Math.round(seconds)]); },
  async save(job, user, name, puzzleId) {
    const [r] = await q(`select * from imagine_save($1, $2, $3, $4)`, [job, user, name, puzzleId]);
    return { puzzleId: r.puzzle_id, code: r.code };
  },
  async discard(job, user) { return (await q(`select imagine_discard($1, $2) as p`, [job, user]))[0].p; },
  async cleanup(limit) { return (await q(`select imagine_cleanup($1) as p`, [limit])).map((r) => r.p); },
});

/** Previews and kept pictures in memory. */
export function memImagineStorage(failing: { put?: boolean; keep?: boolean } = {}) {
  const previews = new Map<string, Uint8Array>();
  const photos = new Map<string, Uint8Array>();
  const storage: ImagineStorage = {
    async putPreview(path, jpeg) {
      if (failing.put) throw new Error('bucket unavailable');
      if (previews.has(path)) throw new Error('exists');
      previews.set(path, jpeg);
    },
    async removePreview(path) { previews.delete(path); },
    async keep(path, user, job) {
      if (failing.keep) throw new Error('bucket unavailable');
      const f = previews.get(path);
      if (!f) throw new Error('Object not found');
      photos.set(`${user}/imagined-${job}.jpg`, f);
      return `upload:https://x.supabase.co/storage/v1/object/public/puzzle-images/${user}/imagined-${job}.jpg`;
    },
    async removeKept(user, job) { photos.delete(`${user}/imagined-${job}.jpg`); },
  };
  return { storage, previews, photos };
}

/** Fails the test if anything tries to reach the network. */
export function noNetwork() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    throw new Error(`Unexpected network request in a test: ${String(url).slice(0, 80)}`);
  });
}

/** A moderation reply in the documented shape. */
export function moderationReply(scores: Partial<Record<string, number>> = {}, o: { flagged?: boolean; image?: boolean } = {}) {
  const cats = ['harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'illicit', 'illicit/violent', 'self-harm',
    'self-harm/intent', 'self-harm/instructions', 'sexual', 'sexual/minors', 'violence', 'violence/graphic'];
  const imageCats = ['sexual', 'violence', 'violence/graphic', 'self-harm', 'self-harm/intent', 'self-harm/instructions'];
  return {
    id: 'modr-test', model: 'omni-moderation-latest',
    results: [{
      flagged: o.flagged ?? false,
      categories: Object.fromEntries(cats.map((c) => [c, false])),
      category_scores: Object.fromEntries(cats.map((c) => [c, scores[c] ?? 0.0001])),
      category_applied_input_types: Object.fromEntries(cats.map((c) => [c, o.image && imageCats.includes(c) ? ['text', 'image'] : ['text']])),
    }],
  };
}
