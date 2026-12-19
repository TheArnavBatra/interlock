import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { backend, type MyRoom } from '../net';
import type { DailyResult } from '../net/types';
import { getName } from '../net/identity';
import { loadArt } from '../engine/art';
import { freshRecords } from '../engine/build';
import { streakOf, weekOf, type Streak } from '../lib/daily';
import { dailyText, getDailyPuzzle } from '../net/daily-puzzle';

export interface DailyState {
  edition: number;
  /** When the next edition starts, by the server's clock, in this device's ms. */
  resetAt: number;
  /** Your result for today, if you've earned it. */
  result: DailyResult | null;
  /** Today's room you started and haven't finished, if any. */
  inProgress: MyRoom | null;
  streak: Streak;
  /** Monday to Sunday (UTC) around today, with your result for each day you solved. */
  week: { edition: number; result: DailyResult | null }[];
  results: DailyResult[];
  /** Today's title (shown once solved) and clue: stored with its picture, or the drawn one's. */
  text: { title: string; clue: string } | null;
}

/**
 * Today's Daily for this player. The server's clock decides the edition; the
 * difference to this device's clock is kept so the countdown and the midnight
 * refresh happen on the server's time. Refreshes at the reset, when the tab comes
 * back into view, and when the connection comes back.
 */
export function useDaily() {
  const [state, setState] = useState<DailyState | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const today = await backend.dailyToday();
      const [results, rooms, puzzle] = await Promise.all([
        backend.myDaily(), backend.myRooms().catch(() => [] as MyRoom[]),
        today.edition >= 1 ? getDailyPuzzle(today.edition) : Promise.resolve(null),
      ]);
      const skew = today.serverNow - Date.now();
      const byEdition = new Map(results.map((r) => [r.edition, r]));
      setState({
        edition: today.edition,
        resetAt: today.resetAt - skew,
        result: byEdition.get(today.edition) ?? null,
        inProgress: rooms.find((r) => r.dailyEdition === today.edition && r.status !== 'finished') ?? null,
        streak: streakOf(results.map((r) => r.edition), today.edition),
        week: weekOf(today.edition).map((e) => ({ edition: e, result: byEdition.get(e) ?? null })),
        results,
        text: puzzle ? dailyText(today.edition, puzzle) : null,
      });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', load);
    window.addEventListener('online', load);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', load);
      window.removeEventListener('online', load);
    };
  }, [load]);

  // At the reset, the next edition: a page left open past midnight moves on by itself.
  useEffect(() => {
    if (!state) return;
    const t = window.setTimeout(load, Math.max(1000, state.resetAt - Date.now() + 500));
    return () => window.clearTimeout(t);
  }, [state?.resetAt, load]); // eslint-disable-line react-hooks/exhaustive-deps

  return { state, failed, reload: load };
}

/**
 * Start (or resume) today's Daily. Alone: straight onto the board. Together: the
 * lobby, where the host can start before the friend arrives.
 */
export function usePlayDaily(onError: (message: string) => void) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const play = async (together: boolean) => {
    setBusy(true);
    try {
      const room = await backend.startDaily(together, getName() || 'Player');
      if (room.status === 'lobby' && room.capacity === 1) {
        const art = await loadArt(room.puzzleId);
        await backend.startRoom(room, freshRecords(art, room));
        navigate(`/r/${room.code}/play`);
      } else {
        navigate(room.status === 'lobby' ? `/r/${room.code}` : `/r/${room.code}/play`);
      }
    } catch {
      onError("Couldn't open today's puzzle. Check your connection and try again.");
      setBusy(false);
    }
  };
  return { play, busy };
}
