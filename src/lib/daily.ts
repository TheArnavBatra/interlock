/**
 * Interlock Daily: one puzzle a day, the same for everyone, changing at midnight UTC.
 *
 * Edition #1 is DAILY_LAUNCH. Every day after it is the next edition, so the
 * number never depends on the player's time zone. The database has the same date
 * in `daily_edition()` (migration 0015); a test checks the two agree.
 *
 * Before deploying: set DAILY_LAUNCH (here and in the migration) to the launch day.
 * Until then it is a placeholder in the past so the Daily works in development.
 */
export const DAILY_LAUNCH = '2026-12-19';

const DAY = 86_400_000;
const launchDay = Math.floor(Date.parse(`${DAILY_LAUNCH}T00:00:00Z`) / DAY);

/** Whole UTC days since 1970 for a moment. */
export const utcDay = (t: Date | number) => Math.floor((typeof t === 'number' ? t : t.getTime()) / DAY);

/** The edition on sale at a moment (UTC). 0 or less means before launch. */
export const editionAt = (t: Date | number) => utcDay(t) - launchDay + 1;

/** Midnight UTC that starts an edition. */
export const editionStart = (edition: number) => new Date((launchDay + edition - 1) * DAY);

/** Midnight UTC that ends it: the deadline for counting it. */
export const editionEnd = (edition: number) => new Date((launchDay + edition) * DAY);

/** The edition's date as YYYY-MM-DD (UTC). */
export const editionDate = (edition: number) => editionStart(edition).toISOString().slice(0, 10);

/** Milliseconds until the next edition. Never 0: at exactly midnight the new day has a full day left. */
export const msToReset = (t: Date | number) => {
  const now = typeof t === 'number' ? t : t.getTime();
  return (utcDay(now) + 1) * DAY - now;
};

/** "7 h 12 min", "40 min", "under a minute": rounded down, so it never promises more time than there is. */
export function resetPhrase(ms: number): string {
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return 'under a minute';
  const h = Math.floor(mins / 60), m = mins % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export interface Streak {
  /** Consecutive solved editions ending today, or ending yesterday while today is still open. */
  current: number;
  best: number;
}

/** Streaks from the editions a player earned (any order, duplicates ignored). */
export function streakOf(earned: Iterable<number>, today: number): Streak {
  const set = new Set(earned);
  const sorted = [...set].filter((e) => e <= today).sort((a, b) => a - b);
  let best = 0, run = 0, prev = -Infinity;
  for (const e of sorted) {
    run = e === prev + 1 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = e;
  }
  let end = set.has(today) ? today : today - 1;
  let current = 0;
  while (set.has(end)) { current++; end--; }
  return { current, best };
}

/** Monday to Sunday (UTC) of the week holding `today`: one edition number per day. */
export function weekOf(today: number): number[] {
  const weekday = (editionStart(today).getUTCDay() + 6) % 7; // Monday = 0
  return Array.from({ length: 7 }, (_, i) => today - weekday + i);
}

/** The puzzle id for an edition: "daily:42". */
export const dailyId = (edition: number) => `daily:${edition}`;
export const isDailyId = (id: string) => /^daily:[1-9]\d*$/.test(id);
export const editionOfId = (id: string) => (isDailyId(id) ? Number(id.slice(6)) : null);

/** The Daily's fixed shape: 24 pieces, no turning. */
export const DAILY_GRID = { cols: 6, rows: 4 } as const;

/** What players call it. Edition numbers stay internal (tracking, streaks); players see dates. */
export const DAILY_NAME = 'Daily Challenge';

/** An edition's UTC day as players see it: "19 Dec 2026", or "19 Dec" without the year. */
export function dailyDate(edition: number, withYear = true): string {
  return new Date(`${editionDate(edition)}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC',
  });
}

/** The public share line. No picture, room code, names or links to a private room. */
export function shareText(opts: { edition: number; placed: number; together: boolean; streak: number; url: string }): string {
  const run = opts.streak > 1 ? ` · ${opts.streak} days in a row` : '';
  return `Interlock ${DAILY_NAME} · ${dailyDate(opts.edition)} · ${opts.placed}/24 · ${opts.together ? 'Together' : 'Solo'}${run}\n${opts.url}`;
}

/** The room seed for an edition's Daily room: the same cut and start for everyone. Matches daily_room_seed() in SQL. */
export const dailyRoomSeed = (edition: number) => (Math.imul(edition, 2654435761) ^ 0x5eed) | 0;
