import { useCallback, useSyncExternalStore } from 'react';

/** Player settings (spec §3.5). Saved to localStorage; to the profile once accounts exist. */
export interface Settings {
  sound: boolean;
  haptics: boolean;
  reduceMotion: boolean;
  snap: 'gentle' | 'normal' | 'strong';
  partnerCursor: boolean;
  pings: boolean;
  boldEdges: boolean;
  /** How the last new puzzle was played: on your own (a private Solo room) or with someone. */
  playMode: 'duo' | 'solo';
}

/** Snap tolerance as a fraction of piece size. */
export const SNAP_TOLERANCE = { gentle: 0.18, normal: 0.28, strong: 0.4 } as const;

const KEY = 'interlock:settings';
const listeners = new Set<() => void>();

function osReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function defaults(): Settings {
  return {
    sound: true,
    haptics: true,
    reduceMotion: osReducedMotion(),
    snap: 'normal',
    partnerCursor: true,
    pings: true,
    boldEdges: false,
    playMode: 'duo',
  };
}

let cached: Settings | null = null;
let rawCached: string | null = null;

/** Only settings the player changed are saved, so untouched ones keep following their defaults. */
function saved(): Partial<Settings> {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; }
}

function read(): Settings {
  const raw = localStorage.getItem(KEY);
  if (cached && raw === rawCached) return cached;
  rawCached = raw;
  cached = { ...defaults(), ...saved() };
  return cached;
}

/** Current settings outside React (sound and haptics). */
export const getSettings = read;

function subscribe(fn: () => void) {
  listeners.add(fn);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) fn(); };
  // Reduce motion follows the OS at runtime until the player sets it (spec §3.5, §5).
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onMotion = () => { cached = null; fn(); };
  window.addEventListener('storage', onStorage);
  mq.addEventListener('change', onMotion);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', onStorage);
    mq.removeEventListener('change', onMotion);
  };
}

export function useSettings(): [Settings, (patch: Partial<Settings>) => void] {
  const settings = useSyncExternalStore(subscribe, read);
  const update = useCallback((patch: Partial<Settings>) => {
    localStorage.setItem(KEY, JSON.stringify({ ...saved(), ...patch }));
    listeners.forEach((l) => l());
  }, []);
  return [settings, update];
}
