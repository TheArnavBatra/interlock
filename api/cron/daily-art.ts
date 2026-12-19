import { timingSafeEqual } from 'node:crypto';
import { jobDeps, missing, type Env } from '../../server/daily/env';
import { runDailyArt, type RunDeps } from '../../server/daily/run';

/**
 * Vercel Cron calls this once a day (vercel.json) to keep the next seven Daily
 * pictures ready. Only Vercel's cron may run it: Vercel sends
 * `Authorization: Bearer <CRON_SECRET>`. Anything else gets 401 and costs nothing.
 */
export async function handleCron(request: Request, env: Env, deps?: (env: Env) => RunDeps): Promise<Response> {
  if (request.method !== 'GET') return json(405, { error: 'method_not_allowed' });
  const secret = env.CRON_SECRET ?? '';
  // Without a proper secret the job never runs, even for a correct-looking request.
  if (secret.length < 16) return json(503, { error: 'not_configured' });
  if (!sameSecret(request.headers.get('authorization') ?? '', `Bearer ${secret}`)) return json(401, { error: 'unauthorized' });
  const gaps = missing(env);
  if (gaps.length && !deps) return json(503, { error: 'not_configured', missing: gaps });
  try {
    const report = await runDailyArt((deps ?? jobDeps)(env));
    return json(200, report);
  } catch (e) {
    // The database or bucket is unreachable: nothing was made, the next run tries again.
    return json(500, { error: 'run_failed', message: (e as Error)?.message?.slice(0, 200) ?? 'unknown' });
  }
}

function sameSecret(got: string, want: string): boolean {
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

export function GET(request: Request) {
  return handleCron(request, process.env);
}
