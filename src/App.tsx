import { useState } from 'react';
import { Home } from './components/Home';
import { Game } from './components/Game';
import { randomSeed } from './lib/rng';

interface Session {
  image: HTMLCanvasElement;
  count: number;
  seed: number;
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  if (!session) {
    return <Home onStart={(image, count) => setSession({ image, count, seed: randomSeed() })} />;
  }
  return <Game {...session} onExit={() => setSession(null)} />;
}
