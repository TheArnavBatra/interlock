import { useState } from 'react';
import { Home } from './components/Home';
import { Game } from './components/Game';
import { Showcase } from './pages/Showcase';
import { randomSeed } from './lib/rng';

interface Session {
  image: HTMLCanvasElement;
  count: number;
  seed: number;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  // Spec checklist step 1: component showcase. Real routing arrives with step 2's screens.
  if (window.location.pathname === '/components') return <Showcase />;
  if (!session) {
    return <Home onStart={(image, count) => setSession({ image, count, seed: randomSeed() })} />;
  }
  return <Game {...session} onExit={() => setSession(null)} />;
}
