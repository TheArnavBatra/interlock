import { useEffect, useState } from 'react';
import { Button, Card, Label } from '../ui/components';
import { Icon } from '../ui/Icon';
import { dailySpec } from '../puzzle/daily-spec';
import { galleryThumbUrl } from '../puzzle/gallery';
import { dailyId, editionDate, resetPhrase, shareText } from '../lib/daily';
import type { DailyState } from './useDaily';

const WEEKDAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function longDate(edition: number) {
  return new Date(`${editionDate(edition)}T12:00:00Z`).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
}
export function clock(seconds: number) {
  const m = Math.floor(seconds / 60), s = seconds % 60;
  return m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

/** Ticks once a minute: "New puzzle in 7 h 12 min". */
function useCountdown(resetAt: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return resetPhrase(Math.max(1, resetAt - now));
}

/**
 * Today's Daily: before solving, only the number, the clue and the buttons (no
 * picture or title). After, the picture, your result, Share and the week.
 */
export function DailyCard({ state, compact, busy, onPlay, onShare }: {
  state: DailyState;
  compact?: boolean;
  busy?: boolean;
  onPlay: (together: boolean) => void;
  onShare?: () => void;
}) {
  const { edition, result, inProgress } = state;
  const spec = dailySpec(edition);
  const countdown = useCountdown(state.resetAt);
  const Heading = compact ? 'h2' : 'h1';

  if (result) {
    return (
      <Card className={`daily-card daily-done${compact ? ' daily-card--compact' : ''}`}>
        <img className="daily-art" src={galleryThumbUrl(dailyId(edition))} alt={spec.title} />
        <div className="daily-body">
          <Label as="p">Daily #{edition} · Solved</Label>
          <Heading className="daily-title">{spec.title}</Heading>
          <p className="daily-result">
            24/24 · {result.mode === 'together' ? 'Together' : 'Solo'} · {clock(result.seconds)}
            {result.hints ? ` · ${result.hints} ${result.hints === 1 ? 'hint' : 'hints'}` : ''}
          </p>
          {state.streak.current > 1 && <p className="muted">{state.streak.current} days in a row</p>}
          <div className="daily-actions">
            {onShare && <Button variant="secondary" onClick={onShare}><Icon name="link" />Share result</Button>}
          </div>
          <p className="muted daily-reset">Next puzzle in {countdown}</p>
        </div>
      </Card>
    );
  }

  return (
    <Card className={`daily-card${compact ? ' daily-card--compact' : ''}`}>
      <div className="daily-body">
        <Label as="p">{compact ? 'Today' : longDate(edition)} · 24 pieces</Label>
        <Heading className="daily-title">Interlock Daily #{edition}</Heading>
        <blockquote className="daily-clue">{spec.clue}</blockquote>
        {inProgress ? (
          <>
            <p className="muted">{inProgress.done} of 24 placed{inProgress.partnerName ? ` with ${inProgress.partnerName}` : ''}</p>
            <div className="daily-actions">
              <Button onClick={() => onPlay(inProgress.capacity === 2)} disabled={busy}>Continue</Button>
            </div>
          </>
        ) : (
          <div className="daily-actions">
            <Button onClick={() => onPlay(false)} disabled={busy}>Play solo</Button>
            <Button variant="secondary" onClick={() => onPlay(true)} disabled={busy}>Play together</Button>
          </div>
        )}
        {!compact && !inProgress && (
          <p className="muted">Together opens a room with a link for a friend. You can start before they join.</p>
        )}
        <p className="muted daily-reset">{state.streak.current > 0 ? `${state.streak.current} ${state.streak.current === 1 ? 'day' : 'days'} in a row · ` : ''}New puzzle in {countdown}</p>
      </div>
    </Card>
  );
}

/** Monday to Sunday: each solved day shows its picture; today is outlined. */
export function WeekStrip({ state }: { state: DailyState }) {
  return (
    <Card className="daily-week">
      <div className="daily-week-head">
        <Label as="h2">This week</Label>
        <p className="muted">Streak {state.streak.current} · Best {state.streak.best}</p>
      </div>
      <ol className="week-days">
        {state.week.map(({ edition, result }, i) => {
          const future = edition > state.edition;
          const label = `${WEEKDAY[i]}: ${edition < 1 ? 'before the Daily began' : result ? `solved #${edition}` : future ? 'not out yet' : `not solved`}`;
          return (
            <li key={edition} className={`week-day${edition === state.edition ? ' is-today' : ''}${future ? ' is-future' : ''}`} aria-label={label}>
              <span className="week-letter" aria-hidden="true">{WEEKDAY[i][0]}</span>
              {result
                ? <img src={galleryThumbUrl(dailyId(edition))} alt="" className="week-art" />
                : <span className="week-empty" aria-hidden="true" />}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** Share the result: the share sheet where there is one, else the clipboard. */
export async function shareDaily(state: DailyState): Promise<'shared' | 'copied' | 'failed'> {
  if (!state.result) return 'failed';
  const text = shareText({
    edition: state.edition, placed: 24, together: state.result.mode === 'together',
    streak: state.streak.current, url: `${window.location.origin}/daily`,
  });
  if (navigator.share) {
    try { await navigator.share({ text }); return 'shared'; } catch (e) {
      if ((e as Error).name === 'AbortError') return 'shared'; // closed the sheet: nothing to say
    }
  }
  try { await navigator.clipboard.writeText(text); return 'copied'; } catch { return 'failed'; }
}
