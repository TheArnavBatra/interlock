/**
 * Run the Daily cron job once, the way Vercel Cron does in production:
 *   npm run daily:cron
 * It calls GET /api/cron/daily-art on the local dev server (start it first with
 * `npm run dev`) with `Authorization: Bearer $CRON_SECRET` from .env.local. The job
 * makes any missing pictures for the next seven days (one Cloudflare call each,
 * within the shared daily budget) and clears expired Imagine previews. Safe to run
 * any number of times: days already ready are skipped.
 * The secret is sent only to localhost and never printed.
 */
import { loadLocalEnv } from '../server/daily/local-env';

const env = loadLocalEnv();
const secret = env.CRON_SECRET;
if (!secret || secret.length < 16) {
  console.error('CRON_SECRET is missing or shorter than 16 characters. Put it in .env.local (see docs/daily-art-setup.md).');
  process.exit(1);
}
const base = process.argv.find((a) => a.startsWith('--url='))?.slice(6) ?? 'http://localhost:5173';
if (!/^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(base)) {
  console.error('This script only calls a local server (http://localhost:PORT).');
  process.exit(1);
}
let res: Response;
try {
  res = await fetch(`${base}/api/cron/daily-art`, { headers: { Authorization: `Bearer ${secret}` } });
} catch {
  console.error(`Nothing answered at ${base}. Start the app with: npm run dev`);
  process.exit(1);
}
const body = await res.text();
console.log(`${res.status} ${res.statusText}`);
console.log(body);
process.exit(res.ok ? 0 : 1);
