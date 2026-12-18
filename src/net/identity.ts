import { useSyncExternalStore } from 'react';
import { isLocalMode } from './mode';

/**
 * The player's display name, asked once and saved on the device (editable in Settings).
 * In local mode each tab is a different player, so the name lives with the tab.
 */
const KEY = 'interlock:name';
const listeners = new Set<() => void>();
const store = () => (isLocalMode ? sessionStorage : localStorage);

export function getName(): string {
  return store().getItem(KEY) ?? '';
}

export function setName(name: string) {
  store().setItem(KEY, name.trim().slice(0, 24));
  listeners.forEach((l) => l());
}

/** Forget the name on this device (on sign-out, or when another account signs in). */
export function clearName() {
  store().removeItem(KEY);
  listeners.forEach((l) => l());
}

/** Called whenever the name changes. */
export function onNameChange(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useName(): string {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getName);
}
