import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { backend } from '../net';
import { DAILY_NAME, dailyDate } from '../lib/daily';
import { Button, Card } from '../ui/components';
import { TopNav } from '../ui/TopNav';
import './daily.css';

/**
 * True once an unfinished Daily room's day is over, by the server's clock: the room
 * is locked (0020). Turns true at midnight UTC on a page left open.
 */
export function useDailyOver(edition: number | null, status: string | undefined): boolean {
  const [over, setOver] = useState(false);
  useEffect(() => {
    setOver(false);
    if (!edition || status === 'finished') return;
    let timer = 0;
    let live = true;
    backend.dailyToday().then((t) => {
      if (!live) return;
      if (edition < t.edition) { setOver(true); return; }
      const wait = t.resetAt - t.serverNow + 500;
      timer = window.setTimeout(() => { if (live) setOver(true); }, Math.min(Math.max(wait, 1000), 2 ** 31 - 1));
    }).catch(() => {});
    return () => { live = false; window.clearTimeout(timer); };
  }, [edition, status]);
  return over;
}

/** Shown instead of the lobby or board of a Daily whose day has ended. */
export function DailyEnded({ edition }: { edition: number }) {
  const navigate = useNavigate();
  return (
    <div className="il-root page">
      <TopNav />
      <main className="daily-page">
        <Card className="daily-card">
          <div className="daily-body">
            <h1 className="daily-title">This Daily has ended</h1>
            <p className="muted">
              The {DAILY_NAME} for {dailyDate(edition, false)} closed at midnight (UTC). Each day's puzzle can only be
              played on its day.
            </p>
            <div className="daily-ended-actions">
              <Button onClick={() => navigate('/daily')}>Play today's Daily</Button>
              <Button variant="secondary" onClick={() => navigate('/puzzles')}>My puzzles</Button>
            </div>
          </div>
        </Card>
      </main>
    </div>
  );
}
