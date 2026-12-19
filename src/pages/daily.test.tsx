// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { DailyCard, WeekStrip, shareDaily } from './DailyCard';
import { dailySpec } from '../puzzle/daily-spec';
import { dailyDate } from '../lib/daily';
import type { DailyState } from './useDaily';

// Canvas pictures are drawn by the gallery; here they're just a URL.
vi.mock('../puzzle/gallery', () => ({
  galleryThumbUrl: (id: string) => `thumb:${id}`,
  galleryUrl: (id: string) => `full:${id}`,
  findGallery: (id: string) => ({ id, name: id, draw: () => {} }),
  galleryImage: () => { throw new Error('not drawn in these tests'); },
}));

afterEach(cleanup);

// A fixed day well after the start, so edition 10 and the days around it are out.
vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-09T12:00:00Z') });
const E = 10; // out already, so the backend serves it
const base = (over: Partial<DailyState> = {}): DailyState => ({
  edition: E,
  resetAt: Date.now() + (7 * 60 + 12) * 60_000 + 30_000,
  result: null,
  inProgress: null,
  streak: { current: 0, best: 3 },
  week: Array.from({ length: 7 }, (_, i) => ({ edition: E - 3 + i, result: null })),
  results: [],
  text: { title: dailySpec(E).title, clue: dailySpec(E).clue },
  ...over,
});
const solved = { edition: E, roomId: 'r', mode: 'together' as const, placed: 9, seconds: 191, hints: 2, finishedAt: '2027-01-09T10:00:00Z' };

describe('the Daily card before solving', () => {
  it('shows the name, clue and buttons, and no number, picture or title', () => {
    const play = vi.fn();
    render(<DailyCard state={base()} onPlay={play} />);
    expect(screen.getByRole('heading', { name: 'Daily Challenge' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/#\d/);
    expect(screen.getByText(dailySpec(E).clue)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.queryByText(dailySpec(E).title)).toBeNull();
    expect(screen.getByText(/New puzzle in 7 h 12 min/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Play solo' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play together' }));
    expect(play.mock.calls).toEqual([[false], [true]]);
  });

  it('offers Continue for a Daily in progress, in the same mode', () => {
    const play = vi.fn();
    const inProgress = { roomId: 'r', code: 'KQ74HM', puzzleId: `daily:${E}`, status: 'playing' as const, done: 9, total: 24, isHost: true,
      partnerId: 'p', partnerName: 'Jay', lastPlayed: '', finishedAt: null, capacity: 2 as const, dailyEdition: E };
    render(<DailyCard state={base({ inProgress })} onPlay={play} />);
    expect(screen.getByText('9 of 24 placed with Jay')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Play solo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(play).toHaveBeenCalledWith(true);
  });

  it('says a streak is alive', () => {
    render(<DailyCard state={base({ streak: { current: 4, best: 4 } })} onPlay={() => {}} />);
    expect(screen.getByText(/^4 days in a row · New puzzle in/)).toBeTruthy();
  });
});

describe('the Daily card after solving', () => {
  it('reveals the picture and title, with the result and Share', async () => {
    const share = vi.fn();
    render(<DailyCard state={base({ result: solved, streak: { current: 5, best: 5 } })} onPlay={() => {}} onShare={share} />);
    expect(await screen.findByRole('img', { name: dailySpec(E).title })).toBeTruthy();
    expect(screen.getByText('24/24 · Together · 3:11 · 2 hints')).toBeTruthy();
    expect(screen.getByText('5 days in a row')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Play solo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Share result' }));
    expect(share).toHaveBeenCalled();
  });
});

describe('the week strip', () => {
  it('shows pictures only for solved days, and names every day', async () => {
    const week = base().week.map((d) => (d.edition === E - 1 || d.edition === E ? { ...d, result: { ...solved, edition: d.edition } } : d));
    render(<WeekStrip state={base({ week, streak: { current: 2, best: 3 } })} />);
    expect(screen.getByText('Streak 2 · Best 3')).toBeTruthy();
    const days = screen.getAllByRole('listitem');
    expect(days).toHaveLength(7);
    expect(days.map((d) => d.getAttribute('aria-label'))).toEqual([
      'Monday: not solved', 'Tuesday: not solved', 'Wednesday: solved', 'Thursday: solved',
      'Friday: not out yet', 'Saturday: not out yet', 'Sunday: not out yet',
    ]);
    // Pictures only for the two solved days, never for days not solved or not out.
    await waitFor(() => expect(document.querySelectorAll('img.week-art')).toHaveLength(2));
    expect([...document.querySelectorAll('img.week-art')].map((i) => i.getAttribute('src'))).toEqual([`thumb:daily:${E - 1}`, `thumb:daily:${E}`]);
  });
});

describe('sharing', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('uses the share sheet when there is one', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share, clipboard: { writeText: vi.fn() } });
    expect(await shareDaily(base({ result: solved, streak: { current: 6, best: 6 } }))).toBe('shared');
    expect(share.mock.calls[0][0].text).toBe(`Interlock Daily Challenge · ${dailyDate(E)} · 24/24 · Together · 6 days in a row\n${window.location.origin}/daily`);
  });

  it('copies when there is no share sheet, and never includes a room code or name', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText } });
    expect(await shareDaily(base({ result: { ...solved, mode: 'solo' }, streak: { current: 1, best: 1 } }))).toBe('copied');
    const text = writeText.mock.calls[0][0] as string;
    expect(text).not.toMatch(/KQ74HM|Jay|\/r\//);
    expect(text).not.toContain(dailySpec(E).title);
  });

  it('says so when neither works', async () => {
    vi.stubGlobal('navigator', { ...navigator, share: undefined, clipboard: { writeText: vi.fn().mockRejectedValue(new Error('no')) } });
    expect(await shareDaily(base({ result: solved }))).toBe('failed');
  });
});
