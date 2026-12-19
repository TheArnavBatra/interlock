import type { ImagineDb, ImagineStorage } from './run.js';

/**
 * Bounded tidy-up, run by the daily cron (and a few rows on every Imagine
 * request): frees stale jobs and deletes expired previews and previews already
 * copied into saved pictures. Saved pictures are never touched.
 */
export async function cleanupImagine(db: Pick<ImagineDb, 'cleanup'>, storage: Pick<ImagineStorage, 'removePreview'>, limit = 100): Promise<number> {
  const paths = await db.cleanup(limit);
  for (const p of paths) await storage.removePreview(p).catch(() => {});
  return paths.length;
}
