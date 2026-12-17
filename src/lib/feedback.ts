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

/** Sounds that start on their own (the opening fall) need the page to have had a click or tap first. */
function wake() {
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
  if (!ctx && ua?.hasBeenActive) unlockAudio();
  return !!ctx && ctx.state !== 'closed';
}

let noise: AudioBuffer | null = null;

/** A tiny tap of filtered noise: a cardboard piece landing on the table. */
function tap(at: number, freq: number, vol: number, dur = 0.05) {
  if (!ctx || !master || !getSettings().sound) return;
  if (!noise) {
    noise = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.4), ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = freq;
  bp.Q.value = 1.4;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(bp).connect(g).connect(master);
  src.start(t, Math.random() * 0.3);
  src.stop(t + dur + 0.02);
}

/** At most `max` of the given times (ms), evenly picked, in seconds. */
function sample(times: number[], max: number) {
  const sorted = [...times].sort((a, b) => a - b);
  const step = Math.max(1, sorted.length / max);
  const out: number[] = [];
  for (let i = 0; i < sorted.length; i += step) out.push(sorted[Math.floor(i)] / 1000);
  return out;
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
  /** The picture cracks, then pieces patter into the pile. `landings` in ms from now. */
  fall(crackAt: number, landings: number[]) {
    if (!wake()) return;
    tap(crackAt / 1000, 900, 0.5, 0.09);
    tap(crackAt / 1000 + 0.03, 1500, 0.35, 0.07);
    for (const t of sample(landings, 40)) tap(t, 1600 + Math.random() * 1800, 0.18 + Math.random() * 0.2);
  },
  /** A quick shuffle across the table as pieces are tossed out. */
  spread(landings: number[]) {
    if (!wake()) return;
    for (let i = 0; i < 6; i++) tap(i * 0.035, 700 + i * 160, 0.22, 0.12);
    for (const t of sample(landings, 24)) tap(t, 2000 + Math.random() * 1500, 0.1 + Math.random() * 0.12);
    vibrate(8);
  },
  /** Reduced motion: one soft tap where the clatter would be. */
  settle() { if (wake()) tap(0, 1800, 0.25); },
  finish() {
    [0, 4, 7, 12, 16].forEach((semi, i) => tone(520 * 2 ** (semi / 12), i * 0.11, 0.42, 'sine', 0.7));
    vibrate([12, 60, 12, 60, 30]);
  },
};
