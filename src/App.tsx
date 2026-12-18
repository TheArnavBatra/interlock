import { useEffect } from 'react';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { Home } from './pages/Home';
import { Lobby } from './pages/Lobby';
import { Play } from './pages/Play';
import { Finish } from './pages/Finish';
import { Showcase } from './pages/Showcase';
import { SignIn } from './pages/SignIn';
import { useSettings } from './settings';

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
        <Route path="/" element={<Home />} />
        <Route path="/r/:code" element={<Lobby />} />
        <Route path="/r/:code/play" element={<Play />} />
        <Route path="/r/:code/finish" element={<Finish />} />
        <Route path="/sign-in" element={<SignIn />} />
        <Route path="/components" element={<Showcase />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </BrowserRouter>
  );
}

/** New screens open at the top (in-page anchors like /#library still jump). */
function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}
