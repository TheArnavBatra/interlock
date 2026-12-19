/**
 * Cloudflare Workers AI, text to image, through the REST API (server only: the
 * token never reaches the browser). Docs checked Dec 19: the model takes `prompt`
 * (≤ 2048 characters) and `steps` (≤ 8, default 4) and returns one base64 JPEG
 * in `image`. `seed` appears in Cloudflare's examples but not its parameter list,
 * so a request that is refused with a seed is tried once more without one (the
 * Daily only: Imagine sends no seed and never retries).
 *
 * `onCall` runs before every physical request, so each one is counted in the
 * shared ledger (ai_calls) before it is sent; it throws to stop the call.
 */
export const MODEL = '@cf/black-forest-labs/flux-1-schnell';
export const STEPS = 4;

/** Why a call failed. `outage` kinds give the attempt back and end the run. */
export type GenErrorKind = 'rate_limited' | 'budget' | 'auth' | 'timeout' | 'server' | 'bad_response' | 'refused';
export class GenError extends Error {
  constructor(public kind: GenErrorKind, message: string, public retryAfter: number | null = null) {
    super(message);
    this.name = 'GenError';
  }
  /** Not the picture's fault: try again on a later run without counting it. */
  get outage() { return this.kind !== 'refused' && this.kind !== 'bad_response'; }
}

export interface GenerateOptions {
  accountId: string;
  token: string;
  prompt: string;
  seed?: number;
  steps?: number;
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Called before each physical request; throw to stop it. */
  onCall?: () => Promise<void>;
  /** Try once more without the seed if Cloudflare refuses it (default true). */
  retryWithoutSeed?: boolean;
}

export async function generateImage(o: GenerateOptions): Promise<Uint8Array> {
  if (!o.accountId || !o.token) throw new GenError('auth', 'Cloudflare account ID or token missing');
  const body: Record<string, unknown> = { prompt: o.prompt, steps: Math.min(8, o.steps ?? STEPS) };
  if (o.seed != null) body.seed = o.seed;
  const first = await call(o, body);
  if (first.retryWithoutSeed && o.seed != null && o.retryWithoutSeed !== false) {
    delete body.seed;
    const second = await call(o, body);
    if (second.bytes) return second.bytes;
    throw second.error!;
  }
  if (first.bytes) return first.bytes;
  throw first.error!;
}

async function call(o: GenerateOptions, body: Record<string, unknown>): Promise<{ bytes?: Uint8Array; error?: GenError; retryWithoutSeed?: boolean }> {
  await o.onCall?.();
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(o.accountId)}/ai/run/${MODEL}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), o.timeoutMs ?? 60_000);
  let res: Response;
  try {
    res = await (o.fetch ?? fetch)(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${o.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    const aborted = ctrl.signal.aborted || (e as Error)?.name === 'AbortError';
    return { error: new GenError(aborted ? 'timeout' : 'server', aborted ? 'Cloudflare took too long' : `Network error: ${(e as Error)?.message}`) };
  }
  let text = '';
  try {
    text = await res.text();
  } catch {
    clearTimeout(timer);
    return { error: new GenError(ctrl.signal.aborted ? 'timeout' : 'server', 'Response cut off') };
  }
  clearTimeout(timer);
  const detail = errorText(text);
  if (res.status === 429) {
    const after = Number(res.headers.get('retry-after'));
    return { error: new GenError('rate_limited', `Rate limited or out of free allocation: ${detail}`, Number.isFinite(after) && after > 0 ? after : null) };
  }
  if (res.status === 401 || res.status === 403) return { error: new GenError('auth', `Token refused (${res.status}): ${detail}`) };
  if (res.status >= 500) return { error: new GenError('server', `Cloudflare error ${res.status}: ${detail}`) };
  if (res.status >= 400) {
    return { error: new GenError('refused', `Request refused (${res.status}): ${detail}`), retryWithoutSeed: 'seed' in body && /seed/i.test(detail) };
  }
  let json: any;
  try { json = JSON.parse(text); } catch { return { error: new GenError('bad_response', 'Response was not JSON') }; }
  const b64: unknown = json?.result?.image ?? json?.image;
  if (json?.success === false || typeof b64 !== 'string' || !b64) return { error: new GenError('bad_response', `No image in response: ${detail}`) };
  const bytes = Uint8Array.from(Buffer.from(b64, 'base64'));
  if (!bytes.length) return { error: new GenError('bad_response', 'Empty image') };
  return { bytes };
}

/** Cloudflare's error messages, short, never echoing the request. */
function errorText(text: string): string {
  try {
    const j = JSON.parse(text);
    const msgs = (j?.errors ?? []).map((e: any) => `${e?.code ?? ''} ${e?.message ?? ''}`.trim()).filter(Boolean);
    if (msgs.length) return msgs.join('; ').slice(0, 300);
  } catch { /* not JSON */ }
  return text.slice(0, 200);
}
