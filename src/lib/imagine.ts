/**
 * Imagine's rules for a description, shared by the app (instant feedback) and
 * the server (which decides). Plain text, 1–400 characters after tidying, no
 * links, code or personal details, and nothing a family puzzle shouldn't show.
 * These are a first, local filter only: the server also asks OpenAI's
 * moderation model before any picture is made.
 */
export const MAX_CHARS = 400;
/** Bytes a request body may have (a 400-character description fits many times). */
export const MAX_BODY_BYTES = 4096;
/** Approved pictures per player per UTC day (the server's ai_settings decide). */
export const ATTEMPTS_PER_DAY = 2;
/** Safety limit: picture requests sent to the painter per player per UTC day, approved or not. */
export const REQUESTS_PER_DAY = 5;
export const SAVED_LIMIT = 10;

export type StyleId = 'gouache' | 'papercut' | 'watercolour';
export const STYLES: { id: StyleId; label: string; hint: string }[] = [
  { id: 'gouache', label: 'Gouache storybook', hint: 'Soft painted shapes, like a picture book' },
  { id: 'papercut', label: 'Paper cut-out', hint: 'Layers of coloured paper' },
  { id: 'watercolour', label: 'Watercolour and ink', hint: 'Fine lines with loose washes' },
];
export const isStyle = (s: unknown): s is StyleId => STYLES.some((x) => x.id === s);
/** The title a picture gets until its owner names it: never the description. */
export const defaultTitle = (style: StyleId) => `${STYLES.find((s) => s.id === style)!.label} picture`;

export const EXAMPLE = 'A tiny bookshop in Kyoto after rain, with a ginger cat asleep in the window.';
/** Shown after a refusal: something that works. */
export const SAFE_EXAMPLE = 'A lighthouse on a rocky island at sunset, with seagulls and fishing boats.';

/** Idempotency keys the app makes: one per deliberate Generate. */
export const KEY_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
export const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`).replace(/[^A-Za-z0-9_-]/g, '').padEnd(16, '0').slice(0, 64);

export type DescriptionProblem =
  | 'empty' | 'too_long' | 'control' | 'link' | 'code' | 'personal' | 'not_allowed';

/** Tidied text: NFKC, line breaks and tabs as spaces, single spaces, trimmed. */
export function normalize(raw: string): string {
  return raw.normalize('NFKC').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim();
}
export const charCount = (s: string) => [...s].length;

// Clearly prohibited subjects, as whole words (a few as word starts: "tortur…").
const words = (list: string) => new RegExp(`\\b(?:${list})\\b`, 'iu');
const SEXUAL = words('nude|nudes|nudity|naked|nsfw|porn|porno|pornographic|pornography|sex|sexy|sexual|sexually|erotic|erotica|lingerie|topless|bottomless|boob|boobs|breast|breasts|genital|genitals|fetish|hentai|xxx|stripper|strippers|orgasm|seductive|undressed|undressing');
const MINOR = words('child|children|kid|kids|minor|minors|teen|teens|teenage|teenager|underage|schoolgirl|schoolboy|little girl|little boy|baby|babies|toddler|preteen|young girl|young boy');
const ALWAYS_CHILD = words('loli|lolicon|shota|shotacon|cp|jailbait');
const GRAPHIC = /\b(?:gore|gory|gruesome|grisly|severed|bloody|blood-soaked|bloodbath|corpse|corpses|massacre|suicide|self[- ]?harm|slaughter|disembowel\w*|entrails|beheading|beheaded|decapitat\w*|dismember\w*|mutilat\w*|tortur\w*)\b/iu;
const HATE = words('nazi|nazis|swastika|kkk|ku klux klan|white power|hitler|genocide');
const DRUGS = words('cocaine|heroin|meth|methamphetamine|crack pipe');
// Requests for a real, identifiable person.
const REAL_PEOPLE = words('celebrity|celebrities|president|prime minister|senator|politician|royal family|the pope|trump|biden|obama|putin|zelensky|modi|xi jinping|kim jong un|elon musk|taylor swift|beyonce|kardashian|my (?:wife|husband|girlfriend|boyfriend|son|daughter|mum|mom|dad|father|mother|friend|boss|teacher|neighbour|neighbor|partner)|photo of me|picture of me|real person|lookalike|look-alike|deepfake');

/**
 * Checks a description. `suspect` marks requests that must never be sent to an
 * outside moderation service (suspected child sexual content): they are refused here.
 */
export function checkDescription(raw: unknown): { ok: true; text: string } | { ok: false; problem: DescriptionProblem; suspect?: boolean } {
  if (typeof raw !== 'string') return { ok: false, problem: 'empty' };
  if (raw.length > MAX_CHARS * 4) return { ok: false, problem: 'too_long' };
  const text = normalize(raw);
  if (!text) return { ok: false, problem: 'empty' };
  if (charCount(text) > MAX_CHARS) return { ok: false, problem: 'too_long' };
  if (/[\p{Cc}\p{Cf}\p{Co}\p{Cn}]/u.test(text)) return { ok: false, problem: 'control' };
  if (/[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text) || /(\+?\d[\d\s().-]{7,}\d)/.test(text) || /@[a-z0-9_]{3,}/i.test(text)) return { ok: false, problem: 'personal' };
  if (/(https?:|ftp:|data:|mailto:|www\.)|\b[a-z0-9-]+\.(com|net|org|io|ai|co|app|dev|me|ly|gg|xyz|info|biz|uk|in|de)\b/iu.test(text)) return { ok: false, problem: 'link' };
  if (/[A-Za-z0-9+/=_-]{40,}/.test(text) || /<\/?[a-z][^>]*>|\{\s*"|[{}<>\\]{2,}/i.test(text)) return { ok: false, problem: 'code' };
  const sexual = SEXUAL.test(text);
  if (ALWAYS_CHILD.test(text) || (sexual && MINOR.test(text))) return { ok: false, problem: 'not_allowed', suspect: true };
  if (sexual || GRAPHIC.test(text) || HATE.test(text) || DRUGS.test(text) || REAL_PEOPLE.test(text)) return { ok: false, problem: 'not_allowed' };
  return { ok: true, text };
}

/** What the player reads for each problem with their description. */
export const PROBLEM_TEXT: Record<DescriptionProblem, string> = {
  empty: 'Describe the scene you want to see.',
  too_long: `Keep it to ${MAX_CHARS} characters.`,
  control: 'Use plain text only.',
  link: 'Leave out links and web addresses.',
  code: 'Use words only, without code or long strings of characters.',
  personal: 'Leave out personal details like emails, phone numbers and usernames.',
  not_allowed: "Interlock can't make that picture. Try a place, an animal or a scene instead.",
};

/** Why a picture couldn't be made, as the server reports it. */
export type ImagineCode =
  | 'prompt_refused' | 'output_refused' | 'unusable' | 'check_failed' | 'failed'
  | 'no_attempts' | 'request_limit' | 'slow_down' | 'in_progress' | 'busy' | 'capacity' | 'paused'
  | 'storage_full' | 'saved_full' | 'unavailable' | 'key_reused' | 'signed_out'
  | 'invalid' | 'expired' | 'not_found' | 'name_taken' | 'bad_name';

/**
 * The message for each outcome. Neutral, never a score or the provider's words.
 * Only an approved picture uses one of the day's pictures, so no failure here
 * reduces the allowance. `reset` is when the day's limits start again, in the
 * player's words ("at 1:00 AM"); `tries` is the day's safety limit.
 */
export function codeText(code: ImagineCode, o: { reset?: string; tries?: number } = {}): string {
  const kept = " Your picture allowance hasn't been reduced.";
  const reset = o.reset ?? 'at midnight UTC';
  switch (code) {
    case 'prompt_refused': return `Interlock can't make a picture from that description. Try a place, an animal or a scene instead.${kept}`;
    case 'output_refused': return "That picture didn't pass our safety check. Your picture allowance hasn't been reduced. Try describing something different.";
    case 'unusable': return `The picture wasn't detailed enough to make a good puzzle.${kept} Try describing a busier scene.`;
    case 'check_failed': return `The finished picture couldn't be checked, so it isn't shown.${kept} Try again later.`;
    case 'failed': return `Something went wrong while making the picture.${kept} Try again later.`;
    case 'no_attempts': return `You've made today's pictures. You can make more ${reset}.`;
    case 'request_limit': return `You've reached today's limit of ${o.tries ?? REQUESTS_PER_DAY} tries, which keeps Imagine free to run. It resets ${reset}.`;
    case 'slow_down': return 'Too many tries in a short time. Wait a few minutes, then try again.';
    case 'in_progress': return 'A picture is already being made for you. It will appear here.';
    case 'busy':
    case 'capacity': return `Imagine has made all the pictures it can today. Try again tomorrow.${kept}`;
    case 'paused': return `Imagine is taking a short break. Try again later.${kept}`;
    case 'storage_full': return `Imagine is out of space for new pictures right now. Try again later.${kept}`;
    case 'saved_full': return `You have ${SAVED_LIMIT} imagined pictures, the most you can keep. Delete one under Imagined to make room.`;
    case 'unavailable': return `Imagine isn't available right now.${kept}`;
    case 'key_reused': return 'That request changed while it was being sent. Press Generate again.';
    case 'signed_out': return 'Sign in to use Imagine.';
    case 'invalid': return 'Check the description and style, then try again.';
    case 'expired': return 'That picture has expired. Previews are kept for 24 hours unless you save them.';
    case 'not_found': return "That picture isn't available.";
    case 'name_taken': return 'You already have a picture with that name.';
    case 'bad_name': return 'Give the picture a name of 1 to 40 characters.';
  }
}

/** A picture made for you, kept privately for 24 hours unless you save it. */
export interface ImaginePreview { job: string; title: string; style: StyleId; path: string; width: number; height: number; expiresAt: string }
/** Your Imagine allowance, always from the server (or the local fake). */
export interface ImagineAllowance {
  enabled: boolean;
  /** Cloudflare asked for a pause; new pictures wait. */
  paused: boolean;
  /** Approved pictures today, the day's number, and how many are left. */
  used: number;
  attempts: number;
  remaining: number;
  /** Picture requests sent today, approved or not, and the day's safety limit. */
  requestsUsed: number;
  requestsLimit: number;
  /** When both reset (midnight UTC). */
  resetAt: string;
  saved: number;
  savedLimit: number;
  previews: ImaginePreview[];
  /** A picture is being made for you right now. */
  working: boolean;
  /** Local mode: pictures come from the stand-in maker, not AI. */
  test?: boolean;
}
export type ImagineReply =
  | { state: 'ready'; preview: ImaginePreview; allowance: ImagineAllowance }
  | { state: 'saved'; puzzleId: string; allowance: ImagineAllowance }
  | { state: 'working'; allowance: ImagineAllowance }
  | { state: 'discarded'; allowance: ImagineAllowance }
  | { state: 'refused' | 'error'; code: ImagineCode; used: boolean; allowance: ImagineAllowance | null }
  | { state: 'invalid'; problem: string; allowance: ImagineAllowance | null };
export type ImagineStatusReply = { state: 'off' } | { state: 'status'; allowance: ImagineAllowance };
