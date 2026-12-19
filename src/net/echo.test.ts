import { describe, expect, it } from 'vitest';
import { appliesToBoard } from './echo';

describe('which realtime piece rows move a piece on this board', () => {
  it('skips my own saves, claims and releases', () => {
    expect(appliesToBoard({ updated_by: 'me', held_by: null }, 'me')).toBe(false);
    expect(appliesToBoard({ updated_by: 'me', held_by: 'me' }, 'me')).toBe(false);
  });
  it("skips my claim on a database that doesn't record who claimed (before 0018)", () => {
    expect(appliesToBoard({ updated_by: 'host', held_by: 'me' }, 'me')).toBe(false);
  });
  it("skips the partner's claim, which still has the piece where it was before their move", () => {
    expect(appliesToBoard({ updated_by: 'sam', held_by: 'sam' }, 'me')).toBe(false);
  });
  it("applies the partner's move once nobody holds the piece", () => {
    expect(appliesToBoard({ updated_by: 'sam', held_by: null }, 'me')).toBe(true);
  });
});
