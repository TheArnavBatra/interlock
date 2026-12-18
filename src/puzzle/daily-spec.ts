import { mulberry32 } from '../lib/rng';

/**
 * Which picture each Daily edition gets. Pure data, no drawing, so it can be
 * tested and fingerprinted.
 *
 * An edition is a scene (the background), a subject (the thing in focus), a
 * palette and a composition (where the subject sits, how high the horizon is,
 * how big the subject is). Picks avoid recent repeats: a scene not within 4 days,
 * a subject not within 7, a palette not within 3, and never the same scene and
 * subject pair within 30 days (there are 37 pairs, so 30 is as long as it can be).
 *
 * STABILITY: once an edition has been played its picture must never change.
 *  - ERAS lists which lists of scenes, subjects and palettes apply from which
 *    edition. Never edit an era that has started. To add art, add an era that
 *    starts at a future edition (and new drawing code beside the old, never in
 *    place of it).
 *  - OVERRIDES pins chosen editions to exact parts. Only add one for an edition
 *    that hasn't been published yet: it also shifts the repeat checks of the days
 *    after it.
 *  - The fingerprint test (daily.test.ts) fails if any of the first 60 editions
 *    changes.
 */

export type SceneId = 'sill' | 'hills' | 'harbour' | 'table' | 'garden' | 'street' | 'beach' | 'roofs';
export type SubjectId =
  | 'moon' | 'kite' | 'boat' | 'teapot' | 'cat' | 'tree' | 'lighthouse' | 'house'
  | 'flower' | 'umbrella' | 'balloon' | 'bird' | 'lemons' | 'vase' | 'windmill';

export interface Palette {
  name: string;
  sky: [string, string];
  ground: [string, string];
  accent: string;
  accent2: string;
  dark: string;
  light: string;
}

export interface Composition {
  /** Where the subject sits across, 0–1. */
  x: number;
  /** Where the horizon or table edge sits down the picture, 0–1. */
  horizon: number;
  /** Size of the subject, around 1. */
  size: number;
}

export interface DailySpec {
  edition: number;
  era: string;
  scene: SceneId;
  subject: SubjectId;
  palette: string;
  comp: Composition;
  /** Shown before solving: hints at the subject without naming it. */
  clue: string;
  /** Shown once solved. */
  title: string;
  /** Drives the small details in the drawing and the cut. */
  seed: number;
}

export const PALETTES: Palette[] = [
  { name: 'apricot', sky: ['#f6c89f', '#fbe7cf'], ground: ['#5d7a4e', '#2f4a33'], accent: '#d1495b', accent2: '#edae49', dark: '#2b2622', light: '#fdf6ec' },
  { name: 'harbour blue', sky: ['#9cc5d9', '#e3f0f2'], ground: ['#2c5d73', '#143b4b'], accent: '#e76f51', accent2: '#f4a261', dark: '#1d2b33', light: '#f7f4ea' },
  { name: 'plum dusk', sky: ['#4a3060', '#c46d8b'], ground: ['#2e1f3d', '#170f22'], accent: '#f2c14e', accent2: '#f78154', dark: '#120b18', light: '#fbe3c4' },
  { name: 'sage', sky: ['#cfe0c3', '#f2f5e7'], ground: ['#7a9d6a', '#46613f'], accent: '#b5523b', accent2: '#e0b04f', dark: '#2a2f25', light: '#fbfaf2' },
  { name: 'terracotta', sky: ['#f1d6b8', '#fbefe1'], ground: ['#b5653e', '#7d3b22'], accent: '#2a6f6a', accent2: '#e9c46a', dark: '#3a2418', light: '#fff8ef' },
  { name: 'night teal', sky: ['#0f2d3a', '#245a63'], ground: ['#0b1e26', '#06121a'], accent: '#f6d06f', accent2: '#e98a6b', dark: '#050c10', light: '#e8f1ef' },
  { name: 'lemon sorbet', sky: ['#fff1a8', '#fffbe0'], ground: ['#8cc084', '#4f8a5b'], accent: '#e8505b', accent2: '#3a86ff', dark: '#2d3142', light: '#fffdf4' },
  { name: 'rose clay', sky: ['#f4c6c3', '#fdeceb'], ground: ['#9e5f6a', '#5e3640'], accent: '#3f7d6e', accent2: '#f0b35e', dark: '#2e1d22', light: '#fff6f4' },
  { name: 'storm', sky: ['#7d8ca3', '#cdd6e0'], ground: ['#4b5d67', '#29353c'], accent: '#ffb703', accent2: '#fb8500', dark: '#1b2329', light: '#f2f4f6' },
  { name: 'meadow', sky: ['#a8dadc', '#eef8f4'], ground: ['#a3b85a', '#5f7a2e'], accent: '#e63946', accent2: '#f1c453', dark: '#22301b', light: '#fbfdf5' },
];

/** Subjects each scene can hold, and whether a subject stands on the ground or flies. */
export const SCENE_SUBJECTS: Record<SceneId, SubjectId[]> = {
  sill: ['cat', 'teapot', 'vase', 'lemons', 'flower', 'bird'],
  hills: ['tree', 'house', 'windmill', 'balloon', 'kite'],
  harbour: ['boat', 'lighthouse', 'bird', 'moon'],
  table: ['teapot', 'vase', 'lemons', 'cat'],
  garden: ['flower', 'tree', 'bird', 'cat', 'umbrella'],
  street: ['moon', 'cat', 'house', 'balloon'],
  beach: ['umbrella', 'kite', 'boat', 'lighthouse', 'bird'],
  roofs: ['moon', 'kite', 'bird', 'balloon', 'cat'],
};

/** "Cat on the rooftops", "Moon over the rooftops": where a standing or flying subject is. */
export const SCENE_WHERE: Record<SceneId, { ground: string; sky: string }> = {
  sill: { ground: 'by the window', sky: 'by the window' },
  hills: { ground: 'in the hills', sky: 'over the hills' },
  harbour: { ground: 'in the harbour', sky: 'over the harbour' },
  table: { ground: 'on the table', sky: 'on the table' },
  garden: { ground: 'in the garden', sky: 'over the garden' },
  street: { ground: 'on the street', sky: 'over the street' },
  beach: { ground: 'at the beach', sky: 'over the beach' },
  roofs: { ground: 'on the rooftops', sky: 'over the rooftops' },
};

export const SUBJECT_NAME: Record<SubjectId, string> = {
  moon: 'Moon', kite: 'Kite', boat: 'Sailboat', teapot: 'Teapot', cat: 'Cat', tree: 'Old tree',
  lighthouse: 'Lighthouse', house: 'Little house', flower: 'Sunflower', umbrella: 'Parasol',
  balloon: 'Hot-air balloon', bird: 'Songbird', lemons: 'Lemons', vase: 'Blue vase', windmill: 'Windmill',
};

/** Clue lines: they point at the subject without naming it. */
export const CLUES: Record<SubjectId, string[]> = {
  moon: ['Something round keeps watch tonight.', 'A pale light hangs above it all.', 'Look up: it grows and shrinks each month.'],
  kite: ['Something is tugging on a string.', 'It rides the wind with a long tail.', 'Someone below is holding on tight.'],
  boat: ['Something is waiting for the breeze.', 'A sail is catching the wind.', 'It floats, and it has somewhere to be.'],
  teapot: ['Something is ready to pour.', 'A spout, a lid and a handle.', 'Steam is on its way.'],
  cat: ['Someone is keeping an eye on things.', 'Whiskers, and not a care in the world.', 'A quiet visitor with a long tail.'],
  tree: ['Something has been growing here for years.', 'Leaves catch the light.', 'It gives the best shade around.'],
  lighthouse: ['Something stands guard by the water.', 'Its light turns all night.', 'Tall, striped and watchful.'],
  house: ['Someone lives just here.', 'A door, a roof and a chimney.', 'The windows are warm.'],
  flower: ['Something is in full bloom.', 'Petals turn toward the light.', 'A bee would like this spot.'],
  umbrella: ['Shade is open for business.', 'Something is opened against the sky.', 'It folds away when the day is done.'],
  balloon: ['Something is drifting up and away.', 'A basket hangs below it.', 'It rises on warm air.'],
  bird: ['Someone has stopped for a rest.', 'Feathers, and a song.', 'It could fly off any moment.'],
  lemons: ['Something sour is shining bright.', 'A little sunshine you can hold.', 'Squeeze them for a drink.'],
  vase: ['Something is holding a bouquet.', 'It keeps the stems standing.', 'Fill it with water and flowers.'],
  windmill: ['Something turns when the wind does.', 'Four arms against the sky.', 'It used to grind the grain.'],
};

/** Dark palettes suit evening scenes only; daylight scenes would turn into large dark areas. */
const DARK_PALETTES = new Set(['night teal', 'plum dusk']);
const EVENING_SCENES = new Set<SceneId>(['street', 'roofs', 'harbour']);

/** Subjects drawn in the sky rather than standing on something. */
export const FLYING = new Set<SubjectId>(['moon', 'kite', 'balloon']);

export interface Era {
  from: number;
  name: string;
  scenes: SceneId[];
  palettes: string[];
}

/** Eras in order. Never change one that has started; add a new one instead. */
export const ERAS: Era[] = [
  {
    from: 1,
    name: 'v1',
    scenes: ['sill', 'hills', 'harbour', 'table', 'garden', 'street', 'beach', 'roofs'],
    palettes: PALETTES.map((p) => p.name),
  },
];

/** Hand-picked editions. Only for editions not published yet (see STABILITY above). */
export const OVERRIDES: Record<number, Partial<Pick<DailySpec, 'scene' | 'subject' | 'palette' | 'comp' | 'clue'>>> = {};

const NO_REPEAT = { scene: 4, subject: 7, palette: 3, pair: 30 };
const XS = [0.3, 0.5, 0.7];
const HORIZONS = [0.5, 0.58, 0.66];
const SIZES = [0.85, 1, 1.15];

const pick = <T,>(rng: () => number, list: T[]) => list[Math.floor(rng() * list.length)];

type Overrides = typeof OVERRIDES;

/** Next edition after `built` (which holds editions 1…n in order) under given eras and overrides. */
function next(built: DailySpec[], eras: Era[], overrides: Overrides): DailySpec {
  const edition = built.length + 1;
  const era = [...eras].reverse().find((e) => edition >= e.from) ?? eras[0];
  const seed = Math.imul(edition, 2654435761) ^ 0x5eed;
  const rng = mulberry32(seed >>> 0);
  const recent = (n: number) => built.slice(Math.max(0, edition - 1 - n), edition - 1);
  const o = overrides[edition] ?? {};

  const usedScenes = new Set(recent(NO_REPEAT.scene).map((s) => s.scene));
  const usedSubjects = new Set(recent(NO_REPEAT.subject).map((s) => s.subject));
  const pairs = new Set(recent(NO_REPEAT.pair).map((s) => `${s.scene}/${s.subject}`));
  // Subjects a scene could take today without breaking a repeat rule.
  const freshIn = (scene: SceneId) => SCENE_SUBJECTS[scene].filter((s) => !usedSubjects.has(s) && !pairs.has(`${scene}/${s}`));
  const yesterday = built[edition - 2];
  // When the rules can't all be met, they give way in this order: the scene rule
  // first (down to "not yesterday's"), then the pair rule. A day never repeats yesterday.
  const sceneTiers = [
    era.scenes.filter((s) => !usedScenes.has(s) && freshIn(s).length),
    era.scenes.filter((s) => s !== yesterday?.scene && freshIn(s).length),
    era.scenes.filter((s) => !usedScenes.has(s)),
    era.scenes.filter((s) => s !== yesterday?.scene),
    era.scenes,
  ];
  const scene = o.scene ?? pick(rng, sceneTiers.find((t) => t.length)!);
  const fallback = SCENE_SUBJECTS[scene].filter((s) => !usedSubjects.has(s));
  const subject = o.subject ?? pick(rng, freshIn(scene).length ? freshIn(scene) : fallback.length ? fallback : SCENE_SUBJECTS[scene]);
  const usedPalettes = new Set(recent(NO_REPEAT.palette).map((s) => s.palette));
  // The moon comes out with evening palettes only; dark palettes only suit evening scenes.
  const suits = subject === 'moon'
    ? era.palettes.filter((p) => DARK_PALETTES.has(p) || p === 'storm')
    : era.palettes.filter((p) => EVENING_SCENES.has(scene) || !DARK_PALETTES.has(p));
  const paletteTiers = [
    suits.filter((p) => !usedPalettes.has(p)),
    suits.filter((p) => p !== yesterday?.palette),
    suits,
  ];
  const palette = o.palette ?? pick(rng, paletteTiers.find((t) => t.length)!);
  const comp = o.comp ?? { x: pick(rng, XS), horizon: pick(rng, HORIZONS), size: pick(rng, SIZES) };
  const clue = o.clue ?? pick(rng, CLUES[subject]);
  return {
    edition, era: era.name, scene, subject, palette, comp, clue,
    title: `${SUBJECT_NAME[subject]} ${SCENE_WHERE[scene][FLYING.has(subject) ? 'sky' : 'ground']}`,
    seed: seed >>> 0,
  };
}

/** Editions 1…n under given eras and overrides. For tests of what adding art does. */
export function buildEditions(n: number, eras: Era[] = ERAS, overrides: Overrides = OVERRIDES): DailySpec[] {
  const out: DailySpec[] = [];
  while (out.length < n) out.push(next(out, eras, overrides));
  return out;
}

/** Edition specs are built in order (each looks back at the days before it), so keep them. */
const built: DailySpec[] = [];

/** The spec for an edition (1 and up). */
export function dailySpec(edition: number): DailySpec {
  if (!Number.isInteger(edition) || edition < 1) throw new Error('bad_edition');
  while (built.length < edition) built.push(next(built, ERAS, OVERRIDES));
  return built[edition - 1];
}

export const paletteByName = (name: string) => PALETTES.find((p) => p.name === name) ?? PALETTES[0];
