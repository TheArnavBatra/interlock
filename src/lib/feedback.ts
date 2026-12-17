import { getSettings } from '../settings';

/**
 * Sound and haptics (spec §5). The more often something happens, the quieter it is:
 * dragging is silent, a snap is a small reward, only the finish is a big moment.
 */
let ctx: AudioContext | null = null;
let master: GainNode | null = null;

/** The AudioContext starts on the first user gesture. */
export function unlockAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = 0.12; // master volume stays low
  master.connect(ctx.destination);
}

function tone(freq: number, at: number, dur: number, type: OscillatorType = 'sine', vol = 1) {
  if (!ctx || !master || !getSettings().sound) return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(master);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function vibrate(pattern: number | number[]) {
  if (getSettings().haptics && 'vibrate' in navigator) navigator.vibrate(pattern);
}

export const feedback = {
  pickUp() { tone(260, 0, 0.06, 'triangle', 0.3); vibrate(10); },
  mySnap() { tone(520, 0, 0.12); tone(780, 0.05, 0.32); vibrate(12); },
  partnerSnap() { tone(390, 0, 0.12, 'sine', 0.5); tone(585, 0.05, 0.32, 'sine', 0.5); },
  ping(received: boolean) { tone(780, 0, 0.3, 'sine', 0.5); if (received) vibrate(10); },
  react() { tone(1040, 0, 0.15, 'sine', 0.5); },
  finish() {
    [0, 4, 7, 12, 16].forEach((semi, i) => tone(520 * 2 ** (semi / 12), i * 0.11, 0.42, 'sine', 0.7));
    vibrate([12, 60, 12, 60, 30]);
  },
};
