import { dailyPlan, type DailyPlan } from './plan.js';
import { GenError } from './cloudflare.js';
import { ImageRejected, prepare } from './image.js';
import { editionAt } from '../../src/lib/daily.js';

/**
 * One run of the Daily art job (the cron endpoint and `npm run daily:init`):
 * plan the next seven editions, then make pictures for those not ready, within
 * strict limits. Safe to run twice at once: the database hands each edition to
 * one run (reserve_daily_job). Generation never happens anywhere else.
 */

export interface Job { edition: number; prompt: string; seed: number; attempts: number }

/** The database side (supabaseDailyDb in store.ts; a PGlite one in the tests). */
export interface DailyDb {
  window(): Promise<{ first: number; last: number }>;
  plan(rows: DailyPlan[]): Promise<number>;
  reserve(owner: string, limits: RunLimits): Promise<Job | null>;
  complete(edition: number, owner: string, art: { path: string; hash: string; width: number; height: number; model: string }): Promise<boolean>;
  fail(edition: number, owner: string, error: string, refund: boolean): Promise<boolean>;
  recentHashes(limit: number): Promise<string[]>;
}
export interface ArtStorage {
  upload(path: string, bytes: Uint8Array): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface RunLimits {
  /** Pictures asked for per run (cron: 3; init: 7). */
  perRun: number;
  /** Tries per edition before it stays procedural. */
  maxAttempts: number;
  /** Calls per UTC day across all runs (counted in the database). */
  dailyCap: number;
  leaseSeconds: number;
  /** Stop starting new pictures after this long (Vercel Hobby functions get 300 s). */
  budgetMs: number;
  recentHashes: number;
}
export const CRON_LIMITS: RunLimits = { perRun: 3, maxAttempts: 4, dailyCap: 12, leaseSeconds: 300, budgetMs: 200_000, recentHashes: 60 };

export interface RunReport {
  planned: number;
  made: number[];
  rejected: { edition: number; reason: string }[];
  calls: number;
  stopped: string | null;
}

export interface RunDeps {
  db: DailyDb;
  storage: ArtStorage;
  generate(prompt: string, seed: number): Promise<Uint8Array>;
  model: string;
  owner: string;
  limits?: Partial<RunLimits>;
  clock?: () => number;
  log?: (line: string) => void;
}

/** A different seed on each try, so a retry isn't the same picture again. */
export const seedFor = (job: Job) => (job.seed + (job.attempts - 1) * 7919) % 2147483647;

export async function runDailyArt(deps: RunDeps): Promise<RunReport> {
  const limits = { ...CRON_LIMITS, ...deps.limits };
  const clock = deps.clock ?? Date.now;
  const log = deps.log ?? (() => {});
  const started = clock();
  const report: RunReport = { planned: 0, made: [], rejected: [], calls: 0, stopped: null };

  const w = await deps.db.window();
  const plans: DailyPlan[] = [];
  for (let e = w.first; e <= w.last; e++) plans.push(dailyPlan(e));
  report.planned = await deps.db.plan(plans);
  log(`Window #${w.first}–#${w.last}: planned ${report.planned} new.`);

  while (report.calls < limits.perRun) {
    if (clock() - started > limits.budgetMs) { report.stopped = 'time'; break; }
    const job = await deps.db.reserve(deps.owner, limits);
    if (!job) break;
    report.calls++;
    log(`#${job.edition}: making a picture (try ${job.attempts}).`);
    let path: string | null = null;
    try {
      const raw = await deps.generate(job.prompt, seedFor(job));
      const art = prepare(raw, await deps.db.recentHashes(limits.recentHashes));
      path = `${job.edition}/${art.sha}.jpg`;
      try {
        await deps.storage.upload(path, art.jpeg);
      } catch (e) {
        path = null;
        throw new StorageError((e as Error)?.message ?? String(e));
      }
      const ok = await deps.db.complete(job.edition, deps.owner, { path, hash: art.hash, width: art.width, height: art.height, model: deps.model });
      if (!ok) {
        // The edition came out or another run took over: this picture is not used.
        await deps.storage.remove(path).catch(() => {});
        report.rejected.push({ edition: job.edition, reason: 'too_late' });
        log(`#${job.edition}: finished too late, not used.`);
        continue;
      }
      report.made.push(job.edition);
      log(`#${job.edition}: ready.`);
    } catch (e) {
      if (e instanceof ImageRejected) {
        await deps.db.fail(job.edition, deps.owner, `rejected: ${e.message}`, false);
        report.rejected.push({ edition: job.edition, reason: e.reason });
        log(`#${job.edition}: picture rejected (${e.reason}).`);
        continue;
      }
      const outage = e instanceof StorageError || (e instanceof GenError && e.outage);
      const message = e instanceof Error ? e.message : String(e);
      await deps.db.fail(job.edition, deps.owner, message, outage);
      if (outage) {
        report.stopped = e instanceof GenError ? e.kind : 'storage';
        log(`#${job.edition}: ${report.stopped}, stopping until the next run (${message}).`);
        break;
      }
      report.rejected.push({ edition: job.edition, reason: e instanceof GenError ? e.kind : 'error' });
      log(`#${job.edition}: ${message}`);
    }
  }
  return report;
}

export class StorageError extends Error {
  constructor(message: string) {
    super(`Storage: ${message}`);
    this.name = 'StorageError';
  }
}

/** The planning window by this machine's clock (the dry run); the database's is what counts. */
export function windowAt(now: number) {
  const first = Math.max(1, editionAt(now) + 1);
  return { first, last: first + 6 };
}
