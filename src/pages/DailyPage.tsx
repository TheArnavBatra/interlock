import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Button, ToastRegion, useToast } from '../ui/components';
import { TopNav } from '../ui/TopNav';
import { SettingsDialog } from '../ui/SettingsDialog';
import { DailyCard, WeekStrip, shareDaily } from './DailyCard';
import { useDaily, usePlayDaily } from './useDaily';
import { DAILY_NAME, dailyDate } from '../lib/daily';
import './daily.css';

/** /daily: today's Daily, your result once it's solved, and the week. */
export function DailyPage() {
  const toast = useToast();
  const { state, failed, reload } = useDaily();
  const { play, busy } = usePlayDaily(toast.show);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // Sent by the board after a Daily finish; if that edition earned nothing, it finished after its day.
  const finished = (useLocation().state as { finishedEdition?: number } | null)?.finishedEdition;
  const late = state && finished && !state.results.some((r) => r.edition === finished);

  const share = async () => {
    if (!state) return;
    const how = await shareDaily(state);
    if (how === 'copied') toast.show('Result copied. Paste it anywhere.');
    if (how === 'failed') toast.show("Couldn't share from this browser.");
  };

  return (
    <div className="il-root page">
      <TopNav active="daily" onSettings={() => setSettingsOpen(true)} />
      <main className="daily-page">
        {late && (
          <p className="daily-note" role="status">
            You finished the {DAILY_NAME} for {dailyDate(finished, false)} after midnight (UTC), so it counts as practice.
          </p>
        )}
        {state ? (
          <>
            <DailyCard state={state} busy={busy} onPlay={play} onShare={share} />
            <WeekStrip state={state} />
          </>
        ) : failed ? (
          <div className="daily-failed" role="alert">
            <p>Couldn't load today's puzzle. Check your connection.</p>
            <Button onClick={reload}>Try again</Button>
          </div>
        ) : (
          <p className="muted" role="status">Loading today's puzzle…</p>
        )}
      </main>
      <ToastRegion message={toast.message} />
      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
