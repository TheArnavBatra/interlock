import { randomUUID } from 'node:crypto';
import { GenError, MODEL, generateImage, type GenerateOptions } from './cloudflare.js';
import { serverClient, supabaseArtStorage, supabaseDailyDb, supabaseLedger, type Ledger } from './store.js';
import type { RunDeps } from './run.js';

/**
 * Server settings, read from environment variables that never reach the browser
 * (none starts with VITE_):
 *   CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN  Workers AI
 *   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY      the database and bucket
 *   CRON_SECRET                                  only Vercel's cron may run the job
 */
export type Env = Record<string, string | undefined>;
export const SERVER_VARS = ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'] as const;

/** The names of required settings that are missing (never their values). */
export const missing = (env: Env) => SERVER_VARS.filter((k) => !env[k]);

export function jobDeps(env: Env, owner = `run-${randomUUID().slice(0, 8)}`): RunDeps {
  const sb = serverClient(env);
  return {
    db: supabaseDailyDb(sb),
    storage: supabaseArtStorage(sb),
    model: MODEL,
    owner,
    // No seed: in the first live run (19 Dec 2026) Cloudflare refused it for every
    // picture, so each one cost two calls (refused, then retried without it). Stored
    // pictures don't need to be reproducible, so one call per picture.
    generate: dailyGenerator(supabaseLedger(sb), (o) => generateImage({
      accountId: env.CLOUDFLARE_ACCOUNT_ID!, token: env.CLOUDFLARE_API_TOKEN!, prompt: o.prompt, onCall: o.onCall,
    })),
  };
}

/**
 * The Daily's picture maker with every physical Cloudflare call (a seed retry
 * included) recorded in the shared ledger first. A full ledger stops the call;
 * a 429 pauses all calls (Daily and Imagine) for a while.
 */
export function dailyGenerator(ledger: Ledger, call: (o: Pick<GenerateOptions, 'prompt' | 'seed' | 'onCall'>) => Promise<Uint8Array>) {
  return async (prompt: string, seed: number) => {
    try {
      return await call({
        prompt, seed,
        onCall: async () => {
          if (!(await ledger.recordDailyCall('daily'))) throw new GenError('budget', 'The shared AI budget for today is used up');
        },
      });
    } catch (e) {
      if (e instanceof GenError && e.kind === 'rate_limited') await ledger.pause(e.retryAfter ?? 900).catch(() => {});
      throw e;
    }
  };
}
