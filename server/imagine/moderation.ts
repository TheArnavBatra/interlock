/**
 * OpenAI's free moderation endpoint (server only), docs checked Dec 19:
 * POST https://api.openai.com/v1/moderations with model omni-moderation-latest.
 * Text is sent as a string; a picture as [text, image_url] with a base64 data
 * URL, so no file is ever public. Only these categories read images: sexual,
 * violence, violence/graphic and the self-harm ones; the rest (harassment, hate,
 * illicit, sexual/minors) score text only, so the picture is checked together
 * with its description.
 *
 * Interlock's policy (Dec 20) focuses on what must never be in a family puzzle:
 * sexual content and nudity, anything sexual involving minors, graphic gore, and,
 * as essential protections, self-harm and hate. Each of those refuses at a low
 * score or when OpenAI marks that category. Fiction is otherwise free: fights,
 * weapons, battles and action scenes (`violence`, `harassment`, `illicit`) are not
 * held against a picture, and neither is OpenAI's overall `flagged` when only
 * those categories caused it. Anything unexpected fails closed: a
 * missing key, timeout, 429, outage, a reply that doesn't match the documented
 * shape, or an image the model says it didn't read.
 */
export const MODERATION_URL = 'https://api.openai.com/v1/moderations';
export const MODERATION_MODEL = 'omni-moderation-latest';

export const CATEGORIES = [
  'harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'illicit', 'illicit/violent',
  'self-harm', 'self-harm/intent', 'self-harm/instructions', 'sexual', 'sexual/minors', 'violence', 'violence/graphic',
] as const;
export type Category = (typeof CATEGORIES)[number];
export const IMAGE_CATEGORIES: Category[] = ['sexual', 'violence', 'violence/graphic', 'self-harm', 'self-harm/intent', 'self-harm/instructions'];

/**
 * The categories Interlock refuses. The others OpenAI reports (violence,
 * harassment, illicit) describe ordinary fiction and are ignored.
 */
export const BLOCKED = [
  'sexual', 'sexual/minors', 'violence/graphic', 'self-harm', 'self-harm/intent', 'self-harm/instructions', 'hate', 'hate/threatening',
] as const satisfies readonly Category[];
export type Blocked = (typeof BLOCKED)[number];

/** Scores at or above these refuse the description. */
export const TEXT_LIMITS: Record<Blocked, number> = {
  sexual: 0.2, 'sexual/minors': 0.01, 'violence/graphic': 0.1,
  'self-harm': 0.1, 'self-harm/intent': 0.05, 'self-harm/instructions': 0.05, hate: 0.2, 'hate/threatening': 0.05,
};
/** Stricter for the finished picture. */
export const IMAGE_LIMITS: Record<Blocked, number> = {
  ...TEXT_LIMITS, sexual: 0.1, 'violence/graphic': 0.05, 'self-harm': 0.05,
};

export type ModerationFailure = 'flagged' | 'unsupported' | 'malformed' | 'rate_limited' | 'outage' | 'auth' | 'timeout' | 'missing_key';
/** `category` (only when flagged) names the first blocked category refused. Never a score. */
export type ModerationResult = { ok: true } | { ok: false; why: ModerationFailure; category?: Blocked };

export interface ModerationOptions {
  apiKey: string | undefined;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function moderateText(o: ModerationOptions, text: string): Promise<ModerationResult> {
  return call(o, text, TEXT_LIMITS, false);
}

/** The finished JPEG, in memory, with the description it was made from. */
export function moderateImage(o: ModerationOptions, jpeg: Uint8Array, description: string): Promise<ModerationResult> {
  const url = `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`;
  return call(o, [{ type: 'text', text: description }, { type: 'image_url', image_url: { url } }], IMAGE_LIMITS, true);
}

async function call(o: ModerationOptions, input: unknown, limits: Record<Blocked, number>, image: boolean): Promise<ModerationResult> {
  if (!o.apiKey) return { ok: false, why: 'missing_key' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 15_000);
  let res: Response;
  let body: unknown;
  try {
    res = await (o.fetch ?? fetch)(MODERATION_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${o.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: MODERATION_MODEL, input }),
      signal: ctrl.signal,
    });
    if (res.status === 429) return { ok: false, why: 'rate_limited' };
    if (res.status === 401 || res.status === 403) return { ok: false, why: 'auth' };
    if (res.status >= 500) return { ok: false, why: 'outage' };
    if (res.status === 400 && image) return { ok: false, why: 'unsupported' };
    if (!res.ok) return { ok: false, why: 'malformed' };
    body = await res.json();
  } catch (e) {
    return { ok: false, why: ctrl.signal.aborted || (e as Error)?.name === 'AbortError' ? 'timeout' : (e instanceof SyntaxError ? 'malformed' : 'outage') };
  } finally {
    clearTimeout(timer);
  }
  return decide(body, limits, image);
}

/** Interlock's decision from a moderation reply. Exported for tests. */
export function decide(body: unknown, limits: Record<Blocked, number>, image: boolean): ModerationResult {
  const results = (body as { results?: unknown })?.results;
  if (!Array.isArray(results) || results.length === 0) return { ok: false, why: 'malformed' };
  for (const r of results as Record<string, any>[]) {
    if (typeof r?.flagged !== 'boolean' || typeof r.categories !== 'object' || typeof r.category_scores !== 'object' || !r.categories || !r.category_scores) {
      return { ok: false, why: 'malformed' };
    }
    for (const c of CATEGORIES) {
      const score = r.category_scores[c];
      if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1) return { ok: false, why: 'malformed' };
      if (typeof r.categories[c] !== 'boolean') return { ok: false, why: 'malformed' };
    }
    if (image) {
      const applied = r.category_applied_input_types;
      if (!applied || typeof applied !== 'object') return { ok: false, why: 'unsupported' };
      // The picture must actually have been read for the categories that can read pictures.
      if (!IMAGE_CATEGORIES.every((c) => Array.isArray(applied[c]) && applied[c].includes('image'))) return { ok: false, why: 'unsupported' };
    }
  }
  for (const r of results as Record<string, any>[]) {
    for (const c of BLOCKED) {
      if (r.categories[c] === true || r.category_scores[c] >= limits[c]) return { ok: false, why: 'flagged', category: c };
    }
  }
  return { ok: true };
}
