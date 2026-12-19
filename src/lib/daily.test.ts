import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  DAILY_LAUNCH, dailyId, editionAt, editionDate, editionEnd, editionOfId, editionStart, isDailyId,
  msToReset, resetPhrase, shareText, streakOf, weekOf,
} from './daily';
import { buildEditions, dailySpec, ERAS, PALETTES, SCENE_SUBJECTS, type Era } from '../puzzle/daily-spec';

const at = (iso: string) => new Date(iso);

describe('the Daily clock', () => {
  it('numbers editions from the launch day, at midnight UTC', () => {
    expect(editionAt(at(`${DAILY_LAUNCH}T00:00:00Z`))).toBe(1);
    expect(editionAt(at(`${DAILY_LAUNCH}T23:59:59.999Z`))).toBe(1);
    expect(editionAt(editionEnd(1))).toBe(2);
    expect(editionAt(new Date(editionStart(1).getTime() - 1))).toBe(0);
    expect(editionDate(1)).toBe(DAILY_LAUNCH);
  });

  it('gives the same edition everywhere at the same moment, whatever the time zone', () => {
    // One moment written in four zones.
    const same = ['2027-03-14T09:30:00Z', '2027-03-14T01:30:00-08:00', '2027-03-14T18:30:00+09:00', '2027-03-14T15:00:00+05:30'];
    expect(new Set(same.map((s) => editionAt(at(s)))).size).toBe(1);
  });

  it("isn't thrown by daylight saving changes", () => {
    // US clocks jump forward at 2am local on 14 March 2027; Europe's go back on 31 October 2027.
    expect(editionAt(at('2027-03-14T01:59:00-08:00')) + 0).toBe(editionAt(at('2027-03-14T03:01:00-07:00')));
    expect(editionAt(at('2027-10-31T00:30:00+01:00'))).toBe(editionAt(at('2027-10-30T23:30:00Z')));
    expect(editionAt(at('2027-10-31T00:30:00Z'))).toBe(editionAt(at('2027-10-30T23:30:00Z')) + 1);
  });

  it('counts a leap day as its own edition', () => {
    const e28 = editionAt(at('2028-02-28T12:00:00Z'));
    expect(editionAt(at('2028-02-29T12:00:00Z'))).toBe(e28 + 1);
    expect(editionAt(at('2028-03-01T12:00:00Z'))).toBe(e28 + 2);
    expect(editionDate(e28 + 1)).toBe('2028-02-29');
  });

  it('counts down to the next midnight UTC, never past it', () => {
    expect(msToReset(at('2027-01-05T23:00:00Z'))).toBe(3_600_000);
    expect(msToReset(at('2027-01-05T00:00:00Z'))).toBe(86_400_000);
    expect(msToReset(at('2027-01-05T23:59:59.500Z'))).toBe(500);
    expect(resetPhrase(500)).toBe('under a minute');
    expect(resetPhrase(59_999)).toBe('under a minute');
    expect(resetPhrase(60_000)).toBe('1 min');
    expect(resetPhrase(3_600_000)).toBe('1 h');
    expect(resetPhrase(7 * 3_600_000 + 12 * 60_000 + 59_000)).toBe('7 h 12 min'); // rounds down
  });

  it('matches the database: migration 0015 uses the same launch date', () => {
    const sql = readFileSync('supabase/migrations/0015_daily.sql', 'utf8');
    expect(sql).toContain(`date '${DAILY_LAUNCH}'`);
  });

  it('recomputes on refocus: a tab left open past midnight sees the new edition', () => {
    const before = at('2027-01-05T23:59:30Z'), after = at('2027-01-06T00:00:30Z');
    expect(editionAt(after)).toBe(editionAt(before) + 1);
    expect(msToReset(after)).toBe(86_400_000 - 30_000);
  });

});

describe('streaks', () => {
  it('counts days in a row ending today', () => {
    expect(streakOf([8, 9, 10], 10)).toEqual({ current: 3, best: 3 });
  });
  it('stays alive while today is open, if yesterday was solved', () => {
    expect(streakOf([8, 9], 10)).toEqual({ current: 2, best: 2 });
  });
  it('breaks on a missed day', () => {
    expect(streakOf([5, 6, 7, 9], 10)).toEqual({ current: 1, best: 3 });
    expect(streakOf([5, 6, 7], 10)).toEqual({ current: 0, best: 3 });
  });
  it('ignores duplicates and order', () => {
    expect(streakOf([10, 9, 9, 8, 10], 10)).toEqual({ current: 3, best: 3 });
  });
  it('ignores results from the future', () => {
    expect(streakOf([10, 11, 12], 10)).toEqual({ current: 1, best: 1 });
  });
  it('is zero with nothing solved', () => {
    expect(streakOf([], 10)).toEqual({ current: 0, best: 0 });
  });
});

describe('the week strip', () => {
  it('runs Monday to Sunday (UTC) around today', () => {
    // 14 January 2027 is a Thursday.
    const today = editionAt(at('2027-01-14T10:00:00Z'));
    const week = weekOf(today);
    expect(week).toHaveLength(7);
    expect(editionDate(week[0])).toBe('2027-01-11');
    expect(editionDate(week[6])).toBe('2027-01-17');
    expect(week.indexOf(today)).toBe(3);
  });
});

describe('Daily ids and sharing', () => {
  it('reads and writes ids', () => {
    expect(dailyId(42)).toBe('daily:42');
    expect(editionOfId('daily:42')).toBe(42);
    for (const bad of ['daily:0', 'daily:-1', 'daily:4.2', 'daily:', 'harbour-dusk', 'upload:daily:4']) {
      expect(isDailyId(bad)).toBe(false);
      expect(editionOfId(bad)).toBeNull();
    }
  });

  it('shares the result without the picture, room code, names or a private link', () => {
    const text = shareText({ edition: 42, placed: 24, together: true, streak: 6, url: 'https://x.vercel.app/daily' });
    expect(text).toBe('Interlock Daily Challenge · 29 Jan 2027 · 24/24 · Together · 6 days in a row\nhttps://x.vercel.app/daily');
    expect(text).not.toMatch(/#\d/); // no edition numbers
    const spec = dailySpec(42);
    expect(text).not.toContain(spec.title);
    expect(text.toLowerCase()).not.toContain(spec.subject);
    expect(text).not.toMatch(/\/r\//);
    expect(shareText({ edition: 3, placed: 24, together: false, streak: 1, url: 'u' })).toBe('Interlock Daily Challenge · 21 Dec 2026 · 24/24 · Solo\nu');
  });
});

describe('Daily pictures', () => {
  it('are the same for everyone: the spec depends only on the edition', () => {
    expect(buildEditions(40)[39]).toEqual(dailySpec(40));
    expect(dailySpec(40)).toEqual(dailySpec(40));
  });

  it("haven't changed for editions 1–60 (published editions must never change)", () => {
    const locked = JSON.parse(readFileSync('src/puzzle/__fixtures__/daily-v1-first-60.json', 'utf8'));
    expect(buildEditions(60)).toEqual(locked);
  });

  it('keep past editions when new art is added for later ones', () => {
    const v2: Era = { from: 61, name: 'v2', scenes: ['beach', 'roofs'], palettes: [PALETTES[0].name, PALETTES[1].name, PALETTES[2].name, PALETTES[3].name] };
    const withNew = buildEditions(80, [...ERAS, v2]);
    expect(withNew.slice(0, 60)).toEqual(buildEditions(60));
    expect(withNew.slice(60).every((s) => s.era === 'v2' && ['beach', 'roofs'].includes(s.scene))).toBe(true);
  });

  it('vary scene, subject and palette from day to day', () => {
    const list = buildEditions(365);
    let sceneBreaks = 0;
    list.forEach((s, i) => {
      const back = (n: number) => list.slice(Math.max(0, i - n), i);
      // The 4-day scene rule may give way (rarely) to keep the pair rule; never to repeat yesterday.
      expect(back(1).map((b) => b.scene)).not.toContain(s.scene);
      if (back(3).some((b) => b.scene === s.scene)) sceneBreaks++;
      expect(back(6).map((b) => b.subject)).not.toContain(s.subject);
      expect(back(2).map((b) => b.palette)).not.toContain(s.palette);
      expect(back(30).map((b) => `${b.scene}/${b.subject}`)).not.toContain(`${s.scene}/${s.subject}`);
      expect(SCENE_SUBJECTS[s.scene]).toContain(s.subject);
    });
    expect(sceneBreaks).toBeLessThanOrEqual(4);
    // 37 scene/subject pairs × 10 palettes = 370 at most; composition varies on top.
    const kinds = new Set(list.map((s) => `${s.scene}/${s.subject}/${s.palette}`));
    expect(kinds.size).toBeGreaterThan(210); // moons only get evening palettes
    const whole = new Set(list.map((s) => `${s.scene}/${s.subject}/${s.palette}/${s.comp.x}/${s.comp.horizon}/${s.comp.size}`));
    expect(whole.size).toBeGreaterThanOrEqual(355);
    expect(new Set(list.map((s) => s.scene)).size).toBe(8);
    expect(new Set(list.map((s) => s.palette)).size).toBe(PALETTES.length);
  });

  it('never name the subject in the clue', () => {
    for (const s of buildEditions(120)) expect(s.clue.toLowerCase()).not.toContain(s.subject === 'lemons' ? 'lemon' : s.subject);
  });

  it('work for days far past the calendar, with no upkeep', () => {
    const s = dailySpec(3000);
    expect(s).toMatchObject({ edition: 3000, era: 'v1' });
    expect(dailySpec(3000)).toBe(s);
  });

  it('refuse editions before #1', () => {
    expect(() => dailySpec(0)).toThrow('bad_edition');
  });
});
