import { randomUUID } from 'node:crypto';
import { MODEL, generateImage } from './cloudflare';
import { serverClient, supabaseArtStorage, supabaseDailyDb } from './store';
import type { RunDeps } from './run';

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
    generate: (prompt, seed) => generateImage({ accountId: env.CLOUDFLARE_ACCOUNT_ID!, token: env.CLOUDFLARE_API_TOKEN!, prompt, seed }),
  };
}
