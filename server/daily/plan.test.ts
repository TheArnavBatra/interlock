import { describe, expect, it } from 'vitest';
import { NO_REPEAT, PALETTES, STYLES, bannedFor, dailyPlan, redoPlan } from './plan';
import { PLACES } from './places';

const plans = Array.from({ length: 365 }, (_, i) => dailyPlan(i + 1));

describe('Daily AI plans', () => {
  it('are the same every time for an edition', () => {
    expect(dailyPlan(42)).toEqual(dailyPlan(42));
    expect(JSON.parse(JSON.stringify(dailyPlan(42)))).toEqual(dailyPlan(42));
    expect(() => dailyPlan(0)).toThrow('bad_edition');
  });

  it('fit the database limits: prompt ≤ 2048, title ≤ 80, clue ≤ 140, a positive 31-bit seed', () => {
    for (const p of plans) {
      expect(p.prompt.length).toBeLessThanOrEqual(2048);
      expect(p.title.length).toBeLessThanOrEqual(80);
      expect(p.clue.length).toBeLessThanOrEqual(140);
      expect(p.clue).toMatch(/^[A-Z].*\.$/);
      expect(Number.isInteger(p.seed) && p.seed >= 0 && p.seed < 2 ** 31).toBe(true);
    }
  });

  it("don't repeat a place within 30 days, a style two days running or a palette within 2 days", () => {
    for (let i = 1; i < plans.length; i++) {
      const before = plans.slice(Math.max(0, i - NO_REPEAT.place), i);
      expect(before.map((p) => p.theme.place)).not.toContain(plans[i].theme.place);
      expect(plans[i].theme.style).not.toBe(plans[i - 1].theme.style);
      expect(plans.slice(Math.max(0, i - NO_REPEAT.palette), i).map((p) => p.theme.palette)).not.toContain(plans[i].theme.palette);
    }
  });

  it('use every place, style and palette over a year', () => {
    expect(new Set(plans.map((p) => p.theme.place)).size).toBe(PLACES.length);
    expect(new Set(plans.map((p) => p.theme.style))).toEqual(new Set(Object.keys(STYLES)));
    expect(new Set(plans.map((p) => p.theme.palette)).size).toBe(PALETTES.length);
    // The same full prompt (with its own seed) at most once in any half year.
    for (let i = 0; i < plans.length; i++) {
      expect(plans.slice(Math.max(0, i - 180), i).map((p) => p.prompt)).not.toContain(plans[i].prompt);
    }
  });

  it('give clues that never name the place, and never use the title', () => {
    for (const p of plans) {
      const clue = p.clue.toLowerCase();
      for (const word of bannedFor(p.theme.place)) expect(clue, `${p.theme.place}: ${p.clue}`).not.toContain(word);
      expect(clue).not.toContain(p.title.toLowerCase());
    }
    // Every hint of every place, not just the ones picked this year.
    for (const place of PLACES) for (const h of place.hints) for (const w of place.banned) expect(h.toLowerCase(), `${place.id}: ${h}`).not.toContain(w);
  });

  it('ask for a full, detailed 3:2 frame with no text, and keep seasons to places that suit them', () => {
    for (const p of plans) {
      expect(p.prompt).toMatch(/no large plain or empty areas/);
      expect(p.prompt).toMatch(/No text, letters/);
      expect(p.prompt).toMatch(/3:2/);
      const place = PLACES.find((x) => x.id === p.theme.place)!;
      if (!place.outdoor || place.seasons === 'none') expect(p.theme.season).toBeNull();
      else if (place.seasons) expect(place.seasons).toContain(p.theme.season);
      expect(place.times).toContain(p.theme.time);
    }
  });

  it('a redo picks a different place, still deterministically', () => {
    for (const e of [3, 40, 200]) {
      const redo = redoPlan(e, 1);
      expect(redo.theme.place).not.toBe(dailyPlan(e).theme.place);
      expect(redo.theme.variant).toBe(1);
      expect(redoPlan(e, 1)).toEqual(redo);
      expect(redoPlan(e, 2).theme.place).not.toBe(redo.theme.place);
      expect(redo.seed).not.toBe(dailyPlan(e).seed);
    }
  });
});
