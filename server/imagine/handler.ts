import { createHmac, randomUUID } from 'node:crypto';
import { MAX_BODY_BYTES } from '../../src/lib/imagine.js';
import { generateImage } from '../daily/cloudflare.js';
import { serverClient } from '../daily/store.js';
import { moderateImage, moderateText } from './moderation.js';
import { allowance, discard, imagine, save, type ImagineDeps, type Reply } from './run.js';
import { supabaseImagineDb, supabaseImagineStorage, verifyUser } from './store.js';

/**
 * /api/imagine. GET: your allowance and waiting previews. POST {action:
 * 'generate', key, prompt, style} | {action: 'save', job, name} | {action:
 * 'discard', job}. Needs a signed-in (not anonymous) Supabase session.
 *
 * Off unless IMAGINE_ENABLED is 'true' and every setting is present; in tests
 * it never reaches a real service unless test doubles are passed in.
 */
export type Env = Record<string, string | undefined>;
export const IMAGINE_VARS = [
  'CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN', 'SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
  'OPENAI_MODERATION_API_KEY', 'CRON_SECRET',
] as const;

export interface HandlerDeps {
  verify(token: string): Promise<{ id: string; anonymous: boolean } | null>;
  deps: ImagineDeps;
}

export const enabled = (env: Env) => env.IMAGINE_ENABLED === 'true' && IMAGINE_VARS.every((k) => !!env[k]);

export function liveDeps(env: Env): HandlerDeps {
  const sb = serverClient(env);
  const moderation = { apiKey: env.OPENAI_MODERATION_API_KEY };
  return {
    verify: (token) => verifyUser(sb, token),
    deps: {
      db: supabaseImagineDb(sb),
      storage: supabaseImagineStorage(sb),
      owner: `imagine-${randomUUID().slice(0, 8)}`,
      // One call, no seed, no retry: a second physical call would need a second reservation.
      generate: (prompt) => generateImage({ accountId: env.CLOUDFLARE_ACCOUNT_ID!, token: env.CLOUDFLARE_API_TOKEN!, prompt, retryWithoutSeed: false, timeoutMs: 60_000 }),
      moderateText: (text) => moderateText(moderation, text),
      moderateImage: (jpeg, text) => moderateImage(moderation, jpeg, text),
    },
  };
}

/** A keyed hash of the address for one day: rate limits without keeping addresses. */
export function networkKey(request: Request, secret: string, now = Date.now()): string | null {
  const ip = (request.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || request.headers.get('x-real-ip')?.trim() || '';
  if (!ip) return null;
  const day = new Date(now).toISOString().slice(0, 10);
  return createHmac('sha256', secret).update(`imagine-net:${day}:${ip}`).digest('hex').slice(0, 24);
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const STATUS_FOR: Partial<Record<string, number>> = {
  invalid: 400, key_reused: 409, slow_down: 429, unavailable: 503, signed_out: 401,
};
function reply(r: Reply): Response {
  const code = r.state === 'invalid' ? 'invalid' : 'code' in r ? r.code : null;
  return json((code && STATUS_FOR[code]) ?? 200, r);
}

export async function handleImagine(request: Request, env: Env, test?: HandlerDeps): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'POST') return json(405, { error: 'method_not_allowed' });
  // Tests and local runs never reach a real provider by accident.
  const testing = !!(env.VITEST || env.NODE_ENV === 'test');
  if (!enabled(env) || (testing && !test)) {
    return request.method === 'GET' ? json(200, { state: 'off' }) : json(503, { state: 'error', code: 'unavailable', used: false, allowance: null });
  }
  // Only this site's own pages may post (a browser always sends Origin on POST).
  if (request.method === 'POST' && !sameOrigin(request)) return json(403, { state: 'error', code: 'signed_out', used: false, allowance: null });
  const h = test ?? liveDeps(env);

  const auth = request.headers.get('authorization') ?? '';
  const token = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(auth)?.[1];
  if (!token) return json(401, { state: 'error', code: 'signed_out', used: false, allowance: null });
  let who: { id: string; anonymous: boolean } | null;
  try { who = await h.verify(token); } catch { return json(503, { state: 'error', code: 'unavailable', used: false, allowance: null }); }
  if (!who) return json(401, { state: 'error', code: 'signed_out', used: false, allowance: null });
  if (who.anonymous) return json(403, { state: 'error', code: 'signed_out', used: false, allowance: null });

  try {
    if (request.method === 'GET') return json(200, { state: 'status', allowance: await allowance(h.deps.db, who.id) });

    if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) return json(415, { state: 'invalid', problem: 'content_type', allowance: null });
    const declared = Number(request.headers.get('content-length') ?? 0);
    if (declared > MAX_BODY_BYTES) return json(413, { state: 'invalid', problem: 'too_large', allowance: null });
    const raw = await readLimited(request, MAX_BODY_BYTES);
    if (raw === null) return json(413, { state: 'invalid', problem: 'too_large', allowance: null });
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error();
    } catch {
      return json(400, { state: 'invalid', problem: 'json', allowance: null });
    }
    if (body.action === 'generate') return reply(await imagine(h.deps, who.id, networkKey(request, env.CRON_SECRET!), body));
    if (body.action === 'save') return reply(await save(h.deps, who.id, body));
    if (body.action === 'discard') return reply(await discard(h.deps, who.id, body));
    return json(400, { state: 'invalid', problem: 'action', allowance: null });
  } catch {
    // The database or storage failed: say so plainly, never the details.
    return json(503, { state: 'error', code: 'unavailable', used: false, allowance: null });
  }
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return true; // not a browser page (curl, server to server): the session token still decides
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

async function readLimited(request: Request, max: number): Promise<string | null> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}
