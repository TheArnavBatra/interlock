/**
 * Fill the first seven Daily pictures (run once, at least a day before launch):
 *   npm run daily:init              make them (uses Cloudflare's free allocation)
 *   npm run daily:init -- --dry-run show the plans; no calls, no writes, no keys needed
 * Safe to run again: editions already ready are skipped.
 */
import { dailyPlan } from '../server/daily/plan';
import { jobDeps, missing } from '../server/daily/env';
import { runDailyArt, windowAt } from '../server/daily/run';
import { loadLocalEnv } from '../server/daily/local-env';
import { editionDate } from '../src/lib/daily';

const dry = process.argv.includes('--dry-run');
const env = loadLocalEnv();

if (dry) {
  const w = windowAt(Date.now());
  console.log(`Dry run: editions #${w.first}–#${w.last} (by this computer's clock). Nothing is called or saved.\n`);
  for (let e = w.first; e <= w.last; e++) {
    const p = dailyPlan(e);
    console.log(`#${e} · ${editionDate(e)} · ${p.theme.place} · ${p.theme.style}\n  ${p.title}\n  Clue: ${p.clue}\n  Prompt (${p.prompt.length} characters): ${p.prompt}\n`);
  }
  process.exit(0);
}

const gaps = missing(env);
if (gaps.length) {
  console.error(`Missing settings: ${gaps.join(', ')}. Put them in .env.local (see docs/daily-art-setup.md).`);
  process.exit(1);
}
// Up to 12 pictures (today's cap), so a rejected picture or two can be tried again.
const report = await runDailyArt({ ...jobDeps(env, 'init'), limits: { perRun: 12 }, log: (l) => console.log(l) });
console.log(`\nMade ${report.made.length}: ${report.made.map((e) => `#${e}`).join(', ') || 'none'}.`);
if (report.rejected.length) console.log(`Rejected: ${report.rejected.map((r) => `#${r.edition} (${r.reason})`).join(', ')}.`);
if (report.stopped) console.log(`Stopped early: ${report.stopped}. Run it again later.`);
console.log('Preview them with: npm run daily:admin');
