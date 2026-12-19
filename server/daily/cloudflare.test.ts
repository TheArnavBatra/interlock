import { describe, expect, it, vi } from 'vitest';
import { GenError, MODEL, generateImage } from './cloudflare';
import { cloudflareReply, sceneJpeg } from './fixtures';

const jpegBytes = sceneJpeg(11, 64, 64);
const base = { accountId: 'acct', token: 'tok', prompt: 'a bakery', seed: 7 };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const kindOf = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { expect(e).toBeInstanceOf(GenError); return (e as GenError).kind; }
};

describe('Cloudflare image generation (mocked: no real calls)', () => {
  it('posts the prompt, steps and seed to the model with the token, and returns the JPEG', async () => {
    const fetch = vi.fn().mockResolvedValue(cloudflareReply(jpegBytes));
    const out = await generateImage({ ...base, fetch });
    expect(Buffer.from(out).equals(Buffer.from(jpegBytes))).toBe(true);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`https://api.cloudflare.com/client/v4/accounts/acct/ai/run/${MODEL}`);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer tok');
    expect(JSON.parse(init.body)).toEqual({ prompt: 'a bakery', steps: 4, seed: 7 });
  });

  it('also reads an unwrapped { image } reply', async () => {
    const fetch = vi.fn().mockResolvedValue(json(200, { image: Buffer.from(jpegBytes).toString('base64') }));
    expect((await generateImage({ ...base, fetch })).length).toBe(jpegBytes.length);
  });

  it('sorts failures: rate limit, bad token, server error, refusal, bad reply', async () => {
    const cases: [Response, string][] = [
      [json(429, { success: false, errors: [{ code: 3036, message: 'daily free allocation used' }] }), 'rate_limited'],
      [json(401, { success: false, errors: [{ code: 10000, message: 'Authentication error' }] }), 'auth'],
      [json(403, { success: false, errors: [] }), 'auth'],
      [json(503, { success: false }), 'server'],
      [json(400, { success: false, errors: [{ code: 5006, message: 'prompt flagged' }] }), 'refused'],
      [json(200, { success: true, result: {} }), 'bad_response'],
      [json(200, { success: false, result: { image: 'abc' } }), 'bad_response'],
      [new Response('<html>oops</html>', { status: 200 }), 'bad_response'],
    ];
    for (const [res, kind] of cases) expect(await kindOf(generateImage({ ...base, fetch: vi.fn().mockResolvedValue(res) }))).toBe(kind);
  });

  it('marks outages (try again later, not counted) apart from refusals and bad replies', () => {
    expect(new GenError('rate_limited', '').outage).toBe(true);
    expect(new GenError('timeout', '').outage).toBe(true);
    expect(new GenError('server', '').outage).toBe(true);
    expect(new GenError('auth', '').outage).toBe(true);
    expect(new GenError('refused', '').outage).toBe(false);
    expect(new GenError('bad_response', '').outage).toBe(false);
  });

  it('gives up after the timeout', async () => {
    const fetch = vi.fn((_u: string, init: RequestInit) => new Promise<Response>((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    expect(await kindOf(generateImage({ ...base, fetch: fetch as unknown as typeof globalThis.fetch, timeoutMs: 30 }))).toBe('timeout');
  });

  it('treats a network failure as an outage', async () => {
    expect(await kindOf(generateImage({ ...base, fetch: vi.fn().mockRejectedValue(new TypeError('fetch failed')) }))).toBe('server');
  });

  it('tries once more without a seed if the seed is refused', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(400, { success: false, errors: [{ code: 5006, message: 'Unknown property: seed' }] }))
      .mockResolvedValueOnce(cloudflareReply(jpegBytes));
    await generateImage({ ...base, fetch });
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ prompt: 'a bakery', steps: 4 });
  });

  it('never calls out without credentials, and never puts the token in an error', async () => {
    const fetch = vi.fn();
    expect(await kindOf(generateImage({ ...base, token: '', fetch }))).toBe('auth');
    expect(fetch).not.toHaveBeenCalled();
    try {
      await generateImage({ ...base, token: 'secret-token-123', fetch: vi.fn().mockResolvedValue(json(401, { errors: [{ message: 'bad' }] })) });
    } catch (e) { expect(String((e as Error).message)).not.toContain('secret-token-123'); }
  });

  it('caps steps at the model maximum of 8', async () => {
    const fetch = vi.fn().mockResolvedValue(cloudflareReply(jpegBytes));
    await generateImage({ ...base, steps: 50, fetch });
    expect(JSON.parse(fetch.mock.calls[0][1].body).steps).toBe(8);
  });
});
