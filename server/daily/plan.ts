import { mulberry32 } from '../../src/lib/rng.js';
import { editionStart } from '../../src/lib/daily.js';
import { PLACES, TIME_LIGHT, type Place, type Season, type Time } from './places.js';

/**
 * What each Daily edition's AI picture shows, worked out from its number alone:
 * a place and scene, a season and weather, a time and light, a palette and a
 * style. The prompt, title and clue come from fixed templates, so no second AI
 * is needed. Plans are stored in the database when first made (daily_puzzles),
 * so changing these lists only affects editions not planned yet.
 */

export type StyleId = 'gouache' | 'papercut' | 'watercolour';
export type { Season, Time };

export interface DailyPlan {
  edition: number;
  theme: { place: string; scene: number; season: Season | null; weather: string | null; time: Time; palette: string; style: StyleId; variant: number };
  prompt: string;
  title: string;
  clue: string;
  seed: number;
}

/** Styles chosen Dec 19: within Interlock's warm paper look. */
export const STYLES: Record<StyleId, { lead: string; finish: string }> = {
  gouache: {
    lead: 'A gouache storybook illustration',
    finish: 'painted with opaque gouache, soft matte brush texture, rounded shapes, gentle outlines, like a page from a beautiful picture book',
  },
  papercut: {
    lead: 'A layered paper cut-out collage illustration',
    finish: 'made from layers of cut coloured paper with subtle paper grain and soft shadows between layers, crisp hand-cut edges, tactile and dimensional',
  },
  watercolour: {
    lead: 'A watercolour and ink illustration',
    finish: 'fine hand-drawn ink lines with loose transparent watercolour washes, visible paper texture, delicate and detailed',
  },
};

export const PALETTES = [
  'warm terracotta, mustard, sage green and cream',
  'deep teal, coral, ochre and soft ivory',
  'dusty rose, plum, olive and pale gold',
  'cobalt blue, tangerine, leaf green and warm white',
  'forest green, rust red, butter yellow and sky blue',
  'lavender, peach, mint and charcoal',
  'navy, brick red, honey and pale turquoise',
  'cherry red, pine green, wheat and cream',
];

const WEATHER: Record<Season, string[]> = {
  spring: ['with blossom drifting on a light breeze', 'after a spring shower, everything glistening', 'with fresh spring leaves everywhere'],
  summer: ['in high summer, flowers everywhere', 'in warm summer air', 'with summer greenery at its fullest'],
  autumn: ['with falling amber leaves', 'with a soft autumn mist', 'with red and gold leaves all around'],
  winter: ['with a light dusting of snow', 'with frost on every surface', 'with gentle snowflakes falling'],
};
const SEASONS: Season[] = ['spring', 'summer', 'autumn', 'winter'];

const SEASON_OF_MONTH: Season[] = ['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter'];

export const COMPOSITION =
  'The scene fills the whole frame with interesting detail from edge to edge: a detailed foreground, middle and background, ' +
  'every area with its own shapes, textures and colour changes, and no large plain or empty areas. ' +
  'Any sky is a small part of the picture, high and busy with clouds, branches, birds or lights. Wide landscape framing, 3:2.';
export const RULES = 'No text, letters, numbers, signs with writing, logos, signatures, watermarks, borders or frames anywhere in the picture. Wholesome and family-friendly.';

/** How far apart the same place, style and palette may come. */
export const NO_REPEAT = { place: 30, style: 1, palette: 2, prompt: 180 };

const CLUE_MOODS: Record<Time, string[]> = {
  dawn: ['Early', 'Before anyone else is up'],
  morning: ['This morning', 'Bright and early'],
  afternoon: ['This afternoon', 'Somewhere sunny'],
  golden: ['As the day turns gold', 'In the last warm hour'],
  dusk: ['As the lamps come on', 'At the end of the day'],
  night: ['Tonight', 'After dark'],
};

const pick = <T>(rng: () => number, list: readonly T[]) => list[Math.floor(rng() * list.length)];
const hash = (n: number, salt: number) => (Math.imul(n ^ salt, 2654435761) ^ (n >>> 3) ^ 0x9e3779b9) >>> 0;

function choose(edition: number, variant: number, recent: DailyPlan[]): DailyPlan {
  const rng = mulberry32(hash(edition, 0xa17 + variant * 7919));
  const usedPrompts = new Set(recent.slice(-NO_REPEAT.prompt).map((p) => p.prompt));
  const usedPlaces = new Set(recent.slice(-NO_REPEAT.place).map((p) => p.theme.place));
  const lastStyles = new Set(recent.slice(-NO_REPEAT.style).map((p) => p.theme.style));
  const lastPalettes = new Set(recent.slice(-NO_REPEAT.palette).map((p) => p.theme.palette));
  // A redo (variant > 0) also avoids the place it replaces.
  const avoid = variant > 0 ? choose(edition, variant - 1, recent).theme.place : null;
  const places = PLACES.filter((p) => !usedPlaces.has(p.id) && p.id !== avoid);
  // Draw again (a few times at most) if this exact prompt was used in the last half year.
  let place!: Place, scene = 0, time!: Time, style!: StyleId, palette = '', season: Season | null = null, weather: string | null = null, prompt = '';
  for (let tries = 0; tries < 20 && (!prompt || usedPrompts.has(prompt)); tries++) {
    place = pick(rng, places.length ? places : PLACES.filter((p) => p.id !== avoid));
    scene = Math.floor(rng() * place.scenes.length);
    time = pick(rng, place.times);
    const styleIds = (Object.keys(STYLES) as StyleId[]).filter((s) => !lastStyles.has(s));
    style = pick(rng, styleIds);
    palette = pick(rng, PALETTES.filter((p) => !lastPalettes.has(p)));
    // Mostly the real season where most players are (northern hemisphere), when it suits the place.
    const allowed = !place.outdoor || place.seasons === 'none' ? [] : place.seasons ?? SEASONS;
    const now = SEASON_OF_MONTH[editionStart(edition).getUTCMonth()];
    season = !allowed.length ? null : allowed.includes(now) && rng() < 0.65 ? now : pick(rng, allowed);
    weather = season ? pick(rng, WEATHER[season]) : null;
    const light = pick(rng, TIME_LIGHT[time]);
    const s = STYLES[style];
    const where = place.under ? 'deep underwater, lit by shafts of light from far above' : season ? `in ${season}, ${weather}` : '';
    prompt = [
      `${s.lead} of ${place.scenes[scene]}${where ? `, ${where}` : ''}, ${light}.`,
      `Colour palette of ${palette}. ${s.finish[0].toUpperCase()}${s.finish.slice(1)}.`,
      COMPOSITION,
      RULES,
    ].join(' ');
  }
  const hint = pick(rng, place.hints);
  const moods = CLUE_MOODS[time].filter((m) => !place.banned.some((w) => m.toLowerCase().includes(w)));
  const clue = rng() < 0.5 || !moods.length ? `${hint}.` : `${pick(rng, moods)}: ${hint[0].toLowerCase()}${hint.slice(1)}.`;
  return {
    edition,
    theme: { place: place.id, scene, season, weather, time, palette, style, variant },
    prompt,
    title: pick(rng, place.titles),
    clue,
    seed: hash(edition, 0x5eed + variant) % 2147483647,
  };
}

const built: DailyPlan[] = [];

/** The plan for an edition (variant 0), with every earlier edition's choices taken into account. */
export function dailyPlan(edition: number): DailyPlan {
  if (!Number.isInteger(edition) || edition < 1) throw new Error('bad_edition');
  while (built.length < edition) built.push(choose(built.length + 1, 0, built));
  return built[edition - 1];
}

/** Another plan for an edition not out yet ("redo"): a different place and scene. */
export function redoPlan(edition: number, variant: number): DailyPlan {
  dailyPlan(edition);
  return choose(edition, Math.max(1, variant), built.slice(0, edition - 1));
}

/** Words a clue for this place must never contain. */
export const bannedFor = (placeId: string) => PLACES.find((p) => p.id === placeId)?.banned ?? [];
