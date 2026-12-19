import { galleryImage } from '../puzzle/gallery';
import { dailyId } from '../lib/daily';
import {
  ATTEMPTS_PER_DAY, checkDescription, defaultTitle, isStyle, KEY_PATTERN, REQUESTS_PER_DAY, SAVED_LIMIT,
  type ImagineAllowance, type ImagineCode, type ImaginePreview, type ImagineReply, type StyleId,
} from '../lib/imagine';

/**
 * Imagine in local mode: a stand-in picture maker with the server's rules (two
 * approved pictures per player per UTC day, at most five picture requests a day
 * whatever happens to them, one at a time, idempotent keys, refusals, 24-hour
 * previews, ten saved pictures). It never contacts Cloudflare or OpenAI,
 * whatever keys are in .env. Pictures are drawn here from the built-in Daily
 * drawings and labelled as test pictures.
 *
 * Tests can force the next outcome: localStorage 'interlock:local:imagine-fake'
 * = { next: 'output_refused' | 'unusable' | 'failed' | 'check_failed' | 'paused' |
 * 'capacity' | 'unavailable' | 'prompt_refused', delayMs: number }.
 */
export const IMAGINE_JOBS = 'interlock:local:imagine';
export const IMAGINE_FAKE = 'interlock:local:imagine-fake';
const PREVIEW = 'interlock:local:imagine-preview:';

type Job = {
  id: string; user: string; key: string; hash: string; style: StyleId;
  status: 'working' | 'ready' | 'refused' | 'error' | 'saved' | 'discarded';
  charged: boolean; day: string; code?: ImagineCode; title: string; expiresAt?: string; puzzleId?: string; at: number;
};
type State = { jobs: Job[]; pausedUntil?: number };
type Photo = { puzzleId: string; owner: string; name: string; at: number; deleted?: boolean; source?: 'upload' | 'imagined' };

export interface LocalImagineEnv {
  myId(): string;
  read<T>(key: string, fallback: T): T;
  write(key: string, v: unknown): void;
  photosKey: string;
  uploadKey: string;
}

const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10);
const resetAt = (t = Date.now()) => new Date(Date.UTC(new Date(t).getUTCFullYear(), new Date(t).getUTCMonth(), new Date(t).getUTCDate() + 1)).toISOString();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hashOf = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0; return h.toString(16); };

/** A stand-in picture: one of the Daily drawings, chosen by the description. */
function drawPicture(seed: string): string {
  try {
    const n = 1 + (parseInt(hashOf(seed), 16) % 60);
    const src = galleryImage(dailyId(n));
    const c = document.createElement('canvas');
    c.width = 900; c.height = 600;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    // Test environments without a canvas: a tiny grey picture.
    return 'data:image/gif;base64,R0lGODlhAQABAIAAAMzMzAAAACH5BAAAAAAALAAAAAABAAEAAAICRAEAOw==';
  }
}

export function localImagine(env: LocalImagineEnv) {
  const state = (): State => env.read<State>(IMAGINE_JOBS, { jobs: [] });
  const save = (s: State) => env.write(IMAGINE_JOBS, s);
  const fake = () => env.read<{ next?: string; delayMs?: number }>(IMAGINE_FAKE, {});
  const mine = (s: State) => s.jobs.filter((j) => j.user === env.myId());
  const myPhotos = () => env.read<Photo[]>(env.photosKey, []).filter((p) => p.owner === env.myId() && !p.deleted);

  function allowance(s = state()): ImagineAllowance {
    const now = Date.now();
    const today = mine(s).filter((j) => j.charged && j.day === utcDay(now));
    // Approved pictures: shown to the player (kept, discarded or expired since).
    const used = today.filter((j) => j.status === 'ready' || j.status === 'saved' || j.status === 'discarded').length;
    const previews: ImaginePreview[] = mine(s)
      .filter((j) => j.status === 'ready' && j.expiresAt && Date.parse(j.expiresAt) > now)
      .sort((a, b) => b.at - a.at)
      .map((j) => ({ job: j.id, title: j.title, style: j.style, path: PREVIEW + j.id, width: 900, height: 600, expiresAt: j.expiresAt! }));
    return {
      enabled: true, paused: !!s.pausedUntil && s.pausedUntil > now, used, attempts: ATTEMPTS_PER_DAY,
      remaining: Math.max(0, ATTEMPTS_PER_DAY - used), resetAt: resetAt(now),
      requestsUsed: today.length, requestsLimit: REQUESTS_PER_DAY,
      saved: myPhotos().filter((p) => p.source === 'imagined').length, savedLimit: SAVED_LIMIT,
      previews, working: mine(s).some((j) => j.status === 'working'), test: true,
    };
  }

  function replyFor(j: Job): ImagineReply {
    const al = allowance();
    if (j.status === 'working') return { state: 'working', allowance: al };
    if (j.status === 'ready') {
      if (!j.expiresAt || Date.parse(j.expiresAt) <= Date.now()) return { state: 'error', code: 'expired', used: true, allowance: al };
      return { state: 'ready', allowance: al, preview: { job: j.id, title: j.title, style: j.style, path: PREVIEW + j.id, width: 900, height: 600, expiresAt: j.expiresAt } };
    }
    if (j.status === 'saved') return { state: 'saved', puzzleId: j.puzzleId!, allowance: al };
    if (j.status === 'discarded') return { state: 'error', code: 'expired', used: true, allowance: al };
    // A refused or failed picture never uses one of the day's pictures.
    return { state: j.status, code: j.code ?? 'failed', used: false, allowance: al };
  }

  const update = (id: string, patch: Partial<Job>) => {
    const s = state();
    save({ ...s, jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) });
  };

  return {
    async imagineStatus() {
      return { state: 'status' as const, allowance: allowance() };
    },

    async imagine(req: { key: string; prompt: string; style: StyleId }): Promise<ImagineReply> {
      if (!KEY_PATTERN.test(req.key ?? '')) return { state: 'invalid', problem: 'key', allowance: null };
      if (!isStyle(req.style)) return { state: 'invalid', problem: 'style', allowance: null };
      const checked = checkDescription(req.prompt);
      if (!checked.ok) {
        if (checked.problem === 'not_allowed') return { state: 'refused', code: 'prompt_refused', used: false, allowance: allowance() };
        return { state: 'invalid', problem: checked.problem, allowance: allowance() };
      }
      const hash = hashOf(`${req.style}\n${checked.text}`);
      let s = state();
      const existing = mine(s).find((j) => j.key === req.key);
      if (existing) {
        if (existing.hash !== hash) return { state: 'error', code: 'key_reused', used: false, allowance: allowance() };
        return replyFor(existing);
      }
      const al = allowance(s);
      if (al.remaining <= 0) return { state: 'error', code: 'no_attempts', used: false, allowance: al };
      if (al.requestsUsed >= al.requestsLimit) return { state: 'error', code: 'request_limit', used: false, allowance: al };
      if (al.working) return { state: 'error', code: 'in_progress', used: false, allowance: al };
      if (al.paused) return { state: 'error', code: 'paused', used: false, allowance: al };
      const f = fake();
      if (f.next) env.write(IMAGINE_FAKE, { ...f, next: undefined });
      const next = f.next as ImagineCode | undefined;
      if (next === 'prompt_refused' || next === 'capacity' || next === 'unavailable') {
        return { state: next === 'prompt_refused' ? 'refused' : 'error', code: next, used: false, allowance: al };
      }
      if (al.saved >= al.savedLimit) return { state: 'error', code: 'saved_full', used: false, allowance: al };

      const job: Job = {
        id: crypto.randomUUID(), user: env.myId(), key: req.key, hash, style: req.style, status: 'working',
        charged: true, day: utcDay(), title: defaultTitle(req.style), at: Date.now(),
      };
      s = state();
      save({ ...s, jobs: [...s.jobs, job] });
      await sleep(f.delayMs ?? 700);

      if (next === 'paused') {
        const st = state();
        save({ ...st, pausedUntil: Date.now() + 10 * 60_000 });
        update(job.id, { status: 'error', code: 'paused' });
      } else if (next === 'output_refused') {
        update(job.id, { status: 'refused', code: 'output_refused' });
      } else if (next === 'unusable' || next === 'failed' || next === 'check_failed') {
        update(job.id, { status: 'error', code: next });
      } else {
        try {
          localStorage.setItem(PREVIEW + job.id, drawPicture(`${req.style}:${checked.text}`));
          update(job.id, { status: 'ready', expiresAt: new Date(Date.now() + 24 * 3_600_000).toISOString() });
        } catch {
          update(job.id, { status: 'error', code: 'storage_full' });
        }
      }
      return replyFor(state().jobs.find((j) => j.id === job.id)!);
    },

    async imagineSave(jobId: string, name: string): Promise<ImagineReply> {
      const j = mine(state()).find((x) => x.id === jobId);
      if (!j) return { state: 'error', code: 'not_found', used: false, allowance: allowance() };
      if (j.status === 'saved') return replyFor(j);
      if (j.status !== 'ready' || !j.expiresAt || Date.parse(j.expiresAt) <= Date.now()) return { state: 'error', code: 'expired', used: true, allowance: allowance() };
      const clean = name.normalize('NFKC').replace(/\s+/g, ' ').trim();
      if (!clean || [...clean].length > 40) return { state: 'error', code: 'bad_name', used: true, allowance: allowance() };
      const photos = env.read<Photo[]>(env.photosKey, []);
      if (photos.some((p) => p.owner === env.myId() && !p.deleted && p.name.trim().toLowerCase() === clean.toLowerCase())) {
        return { state: 'error', code: 'name_taken', used: true, allowance: allowance() };
      }
      if (allowance().saved >= SAVED_LIMIT) return { state: 'error', code: 'saved_full', used: true, allowance: allowance() };
      const id = `imagined-${j.id.slice(0, 8)}`;
      try {
        localStorage.setItem(env.uploadKey + id, localStorage.getItem(PREVIEW + j.id) ?? '');
      } catch {
        return { state: 'error', code: 'storage_full', used: true, allowance: allowance() };
      }
      const puzzleId = `upload:local:${id}`;
      env.write(env.photosKey, [{ puzzleId, owner: env.myId(), name: clean, at: Date.now(), source: 'imagined' }, ...photos]);
      localStorage.removeItem(PREVIEW + j.id);
      update(j.id, { status: 'saved', puzzleId });
      return { state: 'saved', puzzleId, allowance: allowance() };
    },

    async imagineDiscard(jobId: string): Promise<ImagineReply> {
      const j = mine(state()).find((x) => x.id === jobId && x.status === 'ready');
      if (j) {
        localStorage.removeItem(PREVIEW + j.id);
        update(j.id, { status: 'discarded' });
      }
      return { state: 'discarded', allowance: allowance() };
    },

    async imaginePreviewUrl(path: string) {
      const id = path.slice(PREVIEW.length);
      if (!path.startsWith(PREVIEW) || !mine(state()).some((j) => j.id === id)) throw new Error('not_yours');
      const url = localStorage.getItem(path);
      if (!url) throw new Error('art_gone');
      return url;
    },
  };
}
