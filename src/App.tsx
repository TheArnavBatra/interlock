import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { Home } from './pages/Home';
import { Lobby } from './pages/Lobby';
import { Play } from './pages/Play';
import { Finish } from './pages/Finish';
import { Showcase } from './pages/Showcase';
import { DailySheet } from './pages/DailySheet';
import { DailyPage } from './pages/DailyPage';
import { SignIn } from './pages/SignIn';
import { Profile } from './pages/Profile';
import { MyPuzzles } from './pages/MyPuzzles';
import { Terms } from './pages/Terms';
import { useAccount } from './net/account';
import { isLocalMode } from './net/mode';
import { useSettings } from './settings';
import { ChangePuzzle, NewPuzzle } from './pages/NewPuzzle';

export function App() {
  const [settings] = useSettings();

  // Reduce motion setting (defaults to the OS) drives every motion rule in CSS.
  useEffect(() => {
    document.documentElement.dataset.motion = settings.reduceMotion ? 'reduce' : 'full';
  }, [settings.reduceMotion]);

  return (
    <BrowserRouter>
      <ScrollToTop />
      <Routes>
        <Route path="/sign-in" element={<SignIn />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="/" element={<Gate><Home /></Gate>} />
        <Route path="/new" element={<Gate><NewPuzzle /></Gate>} />
        <Route path="/r/:code" element={<Gate><Lobby /></Gate>} />
        <Route path="/r/:code/puzzle" element={<Gate><ChangePuzzle /></Gate>} />
        <Route path="/r/:code/play" element={<Gate><Play /></Gate>} />
        <Route path="/r/:code/finish" element={<Gate><Finish /></Gate>} />
        <Route path="/profile" element={<Gate><Profile /></Gate>} />
        <Route path="/puzzles" element={<Gate><MyPuzzles /></Gate>} />
        <Route path="/daily" element={<Gate><DailyPage /></Gate>} />
        <Route path="/components" element={<Showcase />} />
        {import.meta.env.DEV && <Route path="/daily-sheet" element={<DailySheet />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

/** Every screen needs a signed-in player; others go to /sign-in and come back after. */
function Gate({ children }: { children: ReactNode }) {
  const { ready, account } = useAccount();
  const { pathname, search, hash } = useLocation();
  if (isLocalMode) return <>{children}</>;
  if (!ready) return null;
  // The hash too, so Library (/#library) lands on its section after sign-in.
  if (!account) return <Navigate to={`/sign-in?next=${encodeURIComponent(pathname + search + hash)}`} replace />;
  return <>{children}</>;
}

/** New screens open at the top (in-page anchors like /#library still jump). */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}
