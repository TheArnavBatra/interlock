import { createHash } from 'node:crypto';
import { GenError, STEPS } from '../daily/cloudflare.js';
import { ImageRejected, prepare } from '../daily/image.js';
import { COMPOSITION, RULES, STYLES as PROMPT_STYLES } from '../daily/plan.js';
import { checkDescription, defaultTitle, isStyle, KEY_PATTERN, type ImagineAllowance, type ImagineCode, type ImaginePreview, type ImagineReply, type StyleId } from '../../src/lib/imagine.js';
import type { ModerationResult } from './moderation.js';

/**
 * One Imagine submission, in this order, and never otherwise:
 *  1. local checks on the description (free; suspected child sexual content is
 *     refused here and never sent anywhere);
 *  2. admit: idempotency key, the day's attempts, rate limits (database, before
 *     any outside call; a repeat returns the job as it stands);
 *  3. moderate the description (OpenAI); refused or unchecked: no attempt used;
 *  4. reserve: a place among the day's pictures and tries, the shared
 *     Cloudflare budget and storage (one transaction);
 *  5. dispatch (owned by this worker), then one Cloudflare call, no retries;
 *  6. check and crop the picture, then moderate the exact final picture;
 *  7. only then store it as a private preview.
 * Only an approved picture uses one of the day's pictures (0019). From step 5 on
 * the call counts toward the day's tries whatever happens. Unapproved pictures
 * stay in memory and are dropped. Nothing logs the description or the picture;
 * a refusal is noted for administrators by stage and category only.
 */
export interface ImagineDb {
  status(user: string): Promise<StatusRow>;
  admit(user: string, network: string | null, key: string, hash: string, style: StyleId): Promise<{ job: string | null; status: string | null; code: string }>;
  job(user: string, job: string): Promise<JobRow | null>;
  closeUnchecked(job: string, status: 'blocked' | 'abandoned', reason: string): Promise<boolean>;
  reserve(job: string, owner: string): Promise<string>;
  /** For administrators: which check refused, and the moderation category. Nothing else. */
  noteRejection(stage: 'prompt' | 'image', category: string, style: StyleId | null): Promise<void>;
  dispatch(job: string, owner: string): Promise<boolean>;
  refund(job: string, owner: string, reason: string): Promise<boolean>;
  finish(job: string, owner: string, path: string, bytes: number, width: number, height: number, title: string): Promise<boolean>;
  fail(job: string, owner: string, reason: string): Promise<boolean>;
  imageCheck(): Promise<boolean>;
  pause(seconds: number): Promise<void>;
  save(job: string, user: string, name: string, puzzleId: string): Promise<{ puzzleId: string | null; code: string }>;
  discard(job: string, user: string): Promise<string | null>;
  cleanup(limit: number): Promise<string[]>;
}
export type StatusRow = Omit<ImagineAllowance, 'remaining' | 'test'>;
export type Preview = ImaginePreview;
export interface JobRow {
  id: string; status: string; reason: string | null; charged: boolean; title: string | null; style: StyleId;
  preview_path: string | null; width: number | null; height: number | null; expires_at: string | null; puzzle_id: string | null;
  /** By the database's clock. */
  expired: boolean;
}
export interface ImagineStorage {
  putPreview(path: string, jpeg: Uint8Array): Promise<void>;
  removePreview(path: string): Promise<void>;
  /** Copies a preview into the owner's photo folder; returns the puzzle id. Overwrites, so it can be repeated. */
  keep(previewPath: string, user: string, job: string): Promise<string>;
  removeKept(user: string, job: string): Promise<void>;
}
export interface ImagineDeps {
  db: ImagineDb;
  storage: ImagineStorage;
  generate(prompt: string): Promise<Uint8Array>;
  moderateText(text: string): Promise<ModerationResult>;
  moderateImage(jpeg: Uint8Array, text: string): Promise<ModerationResult>;
  owner: string;
}

export type Allowance = ImagineAllowance;
export type Reply = ImagineReply;

/**
 * Steers every picture toward family-friendly entertainment while keeping the
 * player's subject. Fights, weapons and battles are welcome, drawn like an
 * animated superhero film: stylized, energetic and bloodless. Phrased mostly as what to show, which
 * image models follow better than a list of things to leave out.
 */
export const WHOLESOME =
  'Make it family-friendly, like a scene from an animated film for all ages: everyone is fully clothed. ' +
  'Any action is bright, stylized and playful, with dynamic poses, energy bursts, sparks and swooshes, ' +
  'and nobody is shown hurt: no blood, wounds or gore.';

/** The words sent to Cloudflare: style and rules around the player's description. */
export function imaginePrompt(text: string, style: StyleId): string {
  const s = PROMPT_STYLES[style];
  const p = `${s.lead} of this scene: ${text.replace(/[.!?\s]+$/, '')}. ${WHOLESOME} ${s.finish[0].toUpperCase()}${s.finish.slice(1)}. ${COMPOSITION} ${RULES} No real or identifiable people.`;
  if (p.length > 2048) throw new Error('prompt_too_long');
  return p;
}

/** Recognises a retry of the same request without storing the description. */
export const requestHash = (user: string, style: string, text: string) =>
  createHash('sha256').update(`${user}\n${style}\n${text}`).digest('hex');

export async function allowance(db: ImagineDb, user: string): Promise<Allowance> {
  const s = await db.status(user);
  return { ...s, remaining: Math.max(0, s.attempts - s.used) };
}

/** Notes a refusal for administrators; never fails or slows the request's answer. */
async function note(d: ImagineDeps, stage: 'prompt' | 'image', category: string | undefined, style: StyleId | null) {
  await d.db.noteRejection(stage, category ?? 'flagged', style).catch(() => {});
}

const DENIED: Record<string, ImagineCode> = {
  no_attempts: 'no_attempts', capacity: 'capacity', paused: 'paused', storage_full: 'storage_full',
  saved_full: 'saved_full', disabled: 'unavailable', slow_down: 'slow_down', busy: 'busy', in_progress: 'in_progress',
  request_limit: 'request_limit',
};

/** Tidies stale jobs and old previews a few at a time; never fails the request. */
async function tidy(d: ImagineDeps) {
  try {
    for (const p of await d.db.cleanup(5)) await d.storage.removePreview(p).catch(() => {});
  } catch { /* the next request or the daily cron tries again */ }
}

export async function imagine(d: ImagineDeps, user: string, network: string | null, input: { key?: unknown; prompt?: unknown; style?: unknown }): Promise<Reply> {
  if (typeof input.key !== 'string' || !KEY_PATTERN.test(input.key)) return { state: 'invalid', problem: 'key', allowance: null };
  if (!isStyle(input.style)) return { state: 'invalid', problem: 'style', allowance: null };
  const style = input.style;
  const checked = checkDescription(input.prompt);
  await tidy(d);
  if (!checked.ok) {
    // Refused locally: nothing leaves the server, no attempt used.
    if (checked.problem === 'not_allowed') {
      await note(d, 'prompt', 'local_rules', style);
      return { state: 'refused', code: 'prompt_refused', used: false, allowance: await allowance(d.db, user) };
    }
    return { state: 'invalid', problem: checked.problem, allowance: await allowance(d.db, user) };
  }
  const text = checked.text;

  const a = await d.db.admit(user, network, input.key, requestHash(user, style, text), style);
  if (a.code === 'existing') return replyFor(d, user, a.job!);
  if (a.code === 'key_reused') return { state: 'error', code: 'key_reused', used: false, allowance: await allowance(d.db, user) };
  if (a.code !== 'admitted') return { state: 'error', code: DENIED[a.code] ?? 'unavailable', used: false, allowance: await allowance(d.db, user) };
  const job = a.job!;

  const verdict = await d.moderateText(text);
  if (!verdict.ok) {
    if (verdict.why === 'flagged') {
      await d.db.closeUnchecked(job, 'blocked', 'prompt_refused');
      await note(d, 'prompt', verdict.category, style);
      return { state: 'refused', code: 'prompt_refused', used: false, allowance: await allowance(d.db, user) };
    }
    // Couldn't be checked: fail closed, no attempt used, never generate.
    await d.db.closeUnchecked(job, 'abandoned', `moderation_${verdict.why}`);
    return { state: 'error', code: 'unavailable', used: false, allowance: await allowance(d.db, user) };
  }

  const r = await d.db.reserve(job, d.owner);
  if (r !== 'ok') return { state: 'error', code: DENIED[r] ?? 'unavailable', used: false, allowance: await allowance(d.db, user) };
  if (!(await d.db.dispatch(job, d.owner))) {
    await d.db.refund(job, d.owner, 'not_dispatched');
    return { state: 'error', code: 'failed', used: false, allowance: await allowance(d.db, user) };
  }

  // Dispatched: from here the call counts as one of the day's tries, and nothing is
  // sent again. Only an approved picture uses one of the day's pictures.
  const fail = async (code: ImagineCode, reason: string): Promise<Reply> => {
    await d.db.fail(job, d.owner, reason);
    return { state: code === 'output_refused' ? 'refused' : 'error', code, used: false, allowance: await allowance(d.db, user) };
  };
  let raw: Uint8Array;
  try {
    raw = await d.generate(imaginePrompt(text, style));
  } catch (e) {
    if (e instanceof GenError && e.kind === 'rate_limited') {
      await d.db.pause(e.retryAfter ?? 900).catch(() => {});
      return fail('paused', 'provider_rate_limited');
    }
    return fail('failed', e instanceof GenError ? `provider_${e.kind}` : 'provider_error');
  }
  let art;
  try {
    if (raw.length > 6 * 1024 * 1024) throw new ImageRejected('unreadable', 'too big');
    art = prepare(raw, [], { maxMegapixels: 4.2 });
  } catch (e) {
    return fail('unusable', e instanceof ImageRejected ? `image_${e.reason}` : 'image_error');
  } finally {
    raw = new Uint8Array(0);
  }
  if (!(await d.db.imageCheck())) return fail('check_failed', 'moderation_capacity');
  const seen = await d.moderateImage(art.jpeg, text);
  if (!seen.ok) {
    if (seen.why !== 'flagged') return fail('check_failed', `moderation_${seen.why}`);
    await note(d, 'image', seen.category, style);
    return fail('output_refused', 'output_refused');
  }

  const path = `${user}/${job}.jpg`;
  try {
    await d.storage.putPreview(path, art.jpeg);
  } catch {
    return fail('failed', 'storage');
  }
  if (!(await d.db.finish(job, d.owner, path, art.jpeg.length, art.width, art.height, defaultTitle(style)))) {
    // Cleaned up or taken over meanwhile: this late picture is not kept.
    await d.storage.removePreview(path).catch(() => {});
    return replyFor(d, user, job);
  }
  return replyFor(d, user, job);
}

/** The reply for a job as the database has it (used for repeats and after finishing). */
export async function replyFor(d: ImagineDeps, user: string, job: string): Promise<Reply> {
  const [j, al] = await Promise.all([d.db.job(user, job), allowance(d.db, user)]);
  if (!j) return { state: 'error', code: 'not_found', used: false, allowance: al };
  switch (j.status) {
    case 'checking': case 'reserved': case 'dispatched': return { state: 'working', allowance: al };
    case 'ready':
      if (j.expired) return { state: 'error', code: 'expired', used: true, allowance: al };
      return { state: 'ready', allowance: al, preview: { job: j.id, title: j.title!, style: j.style, path: j.preview_path!, width: j.width!, height: j.height!, expiresAt: j.expires_at! } };
    case 'saved': return { state: 'saved', puzzleId: j.puzzle_id!, allowance: al };
    case 'blocked': return { state: 'refused', code: 'prompt_refused', used: false, allowance: al };
    case 'denied': return { state: 'error', code: DENIED[j.reason ?? ''] ?? 'unavailable', used: false, allowance: al };
    case 'abandoned': case 'refunded': return { state: 'error', code: 'unavailable', used: false, allowance: al };
    case 'rejected': case 'lost': {
      const r = j.reason ?? '';
      const code: ImagineCode = r === 'output_refused' ? 'output_refused' : r.startsWith('image_') ? 'unusable'
        : r.startsWith('moderation_') ? 'check_failed' : r === 'provider_rate_limited' ? 'paused' : 'failed';
      return { state: code === 'output_refused' ? 'refused' : 'error', code, used: false, allowance: al };
    }
    default: return { state: 'error', code: 'expired', used: true, allowance: al };
  }
}

/** Keep a preview as one of the player's pictures. Repeating it is safe. */
export async function save(d: ImagineDeps, user: string, input: { job?: unknown; name?: unknown }): Promise<Reply> {
  const al = () => allowance(d.db, user);
  if (typeof input.job !== 'string' || !/^[0-9a-f-]{36}$/.test(input.job)) return { state: 'invalid', problem: 'job', allowance: null };
  const name = typeof input.name === 'string' ? input.name.normalize('NFKC').replace(/\s+/g, ' ').trim() : '';
  if (!name || [...name].length > 40 || /[\p{Cc}\p{Cf}]/u.test(name)) return { state: 'error', code: 'bad_name', used: false, allowance: await al() };
  const j = await d.db.job(user, input.job);
  if (!j) return { state: 'error', code: 'not_found', used: false, allowance: await al() };
  if (j.status === 'saved') return { state: 'saved', puzzleId: j.puzzle_id!, allowance: await al() };
  if (j.status !== 'ready' || !j.preview_path || j.expired) return { state: 'error', code: 'expired', used: true, allowance: await al() };
  let puzzleId: string;
  try {
    puzzleId = await d.storage.keep(j.preview_path, user, j.id);
  } catch {
    return { state: 'error', code: 'failed', used: true, allowance: await al() };
  }
  const r = await d.db.save(j.id, user, name, puzzleId);
  if (r.code !== 'ok') {
    // Not saved: take the copy away again, so nothing is left behind.
    await d.storage.removeKept(user, j.id).catch(() => {});
    const code = (['name_taken', 'saved_full', 'expired', 'not_found', 'bad_name'] as const).find((c) => c === r.code) ?? 'failed';
    return { state: 'error', code, used: true, allowance: await al() };
  }
  return { state: 'saved', puzzleId: r.puzzleId!, allowance: await al() };
}

export async function discard(d: ImagineDeps, user: string, input: { job?: unknown }): Promise<Reply> {
  if (typeof input.job !== 'string' || !/^[0-9a-f-]{36}$/.test(input.job)) return { state: 'invalid', problem: 'job', allowance: null };
  const path = await d.db.discard(input.job, user);
  if (path) await d.storage.removePreview(path).catch(() => {});
  return { state: 'discarded', allowance: await allowance(d.db, user) };
}

export { STEPS };
