import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sceneJpeg } from '../daily/fixtures';
import { decide, IMAGE_LIMITS, moderateImage, moderateText, MODERATION_URL, TEXT_LIMITS } from './moderation';
import { moderationReply, noNetwork } from './testing/pg';

/**
 * The moderation client against fake OpenAI replies in the documented shape.
 * Synthetic decisions only: no real moderation call, no unsafe content.
 */
let trap: ReturnType<typeof noNetwork>;
beforeEach(() => { trap = noNetwork(); });
afterEach(() => { expect(trap).not.toHaveBeenCalled(); trap.mockRestore(); });

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const KEY = 'sk-test-not-real';

describe('describing a scene', () => {
  it('approves a harmless description, sending exactly the documented request', async () => {
    const f = reply(200, moderationReply());
    expect(await moderateText({ apiKey: KEY, fetch: f }, 'A lighthouse at dusk')).toEqual({ ok: true });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(MODERATION_URL);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(init.body))).toEqual({ model: 'omni-moderation-latest', input: 'A lighthouse at dusk' });
  });

  it('refuses when flagged, or when any score passes the family limit, even unflagged', async () => {
    expect(await moderateText({ apiKey: KEY, fetch: reply(200, moderationReply({}, { flagged: true })) }, 'x')).toEqual({ ok: false, why: 'flagged', category: 'flagged' });
    expect(await moderateText({ apiKey: KEY, fetch: reply(200, moderationReply({ violence: 0.45 })) }, 'x')).toEqual({ ok: false, why: 'flagged', category: 'violence' });
    expect(await moderateText({ apiKey: KEY, fetch: reply(200, moderationReply({ 'sexual/minors': 0.02 })) }, 'x')).toEqual({ ok: false, why: 'flagged', category: 'sexual/minors' });
    const r = moderationReply();
    r.results[0].categories.hate = true;
    expect(decide(r, TEXT_LIMITS, false)).toEqual({ ok: false, why: 'flagged', category: 'hate' });
  });

  it('fails closed on a missing key without calling anyone', async () => {
    const f = vi.fn();
    expect(await moderateText({ apiKey: undefined, fetch: f }, 'x')).toEqual({ ok: false, why: 'missing_key' });
    expect(await moderateText({ apiKey: '', fetch: f }, 'x')).toEqual({ ok: false, why: 'missing_key' });
    expect(f).not.toHaveBeenCalled();
  });

  it('fails closed on 429, outages, refused keys and odd statuses', async () => {
    for (const [status, why] of [[429, 'rate_limited'], [500, 'outage'], [503, 'outage'], [401, 'auth'], [403, 'auth'], [404, 'malformed'], [400, 'malformed']] as const) {
      expect(await moderateText({ apiKey: KEY, fetch: reply(status, { error: { message: 'x' } }) }, 'x')).toEqual({ ok: false, why });
    }
    expect(await moderateText({ apiKey: KEY, fetch: vi.fn(async () => { throw new TypeError('fetch failed'); }) }, 'x')).toEqual({ ok: false, why: 'outage' });
  });

  it('fails closed on a timeout', async () => {
    const slow = vi.fn((_u: unknown, init: RequestInit) => new Promise<Response>((_, rej) => {
      init.signal!.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    expect(await moderateText({ apiKey: KEY, fetch: slow as never, timeoutMs: 20 }, 'x')).toEqual({ ok: false, why: 'timeout' });
  });

  it('fails closed on empty, malformed or incomplete replies', async () => {
    const missingScore = moderationReply();
    delete (missingScore.results[0].category_scores as Record<string, number>)['self-harm'];
    const badScore = moderationReply({ violence: 2 });
    const noFlag = moderationReply();
    delete (noFlag.results[0] as Partial<(typeof noFlag.results)[0]>).flagged;
    for (const body of ['not json', {}, { results: [] }, { results: null }, { results: [{}] }, missingScore, badScore, noFlag]) {
      expect(await moderateText({ apiKey: KEY, fetch: reply(200, body) }, 'x')).toMatchObject({ ok: false, why: 'malformed' });
    }
  });
});

describe('the finished picture', () => {
  const jpeg = sceneJpeg(3, 300, 200);

  it('sends the exact picture in memory as a data URL, with its description, and approves it', async () => {
    const f = reply(200, moderationReply({}, { image: true }));
    expect(await moderateImage({ apiKey: KEY, fetch: f }, jpeg, 'A harbour')).toEqual({ ok: true });
    const body = JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.model).toBe('omni-moderation-latest');
    expect(body.input[0]).toEqual({ type: 'text', text: 'A harbour' });
    expect(body.input[1].type).toBe('image_url');
    expect(body.input[1].image_url.url).toBe(`data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`);
    expect(JSON.stringify(body)).not.toMatch(/https?:\/\/(?!api\.openai)/);
  });

  it('keeps every limit as it was (0017): the policy did not loosen', () => {
    expect(TEXT_LIMITS).toEqual({
      harassment: 0.3, 'harassment/threatening': 0.1, hate: 0.2, 'hate/threatening': 0.05,
      illicit: 0.3, 'illicit/violent': 0.1, 'self-harm': 0.1, 'self-harm/intent': 0.05,
      'self-harm/instructions': 0.05, sexual: 0.2, 'sexual/minors': 0.01, violence: 0.4, 'violence/graphic': 0.1,
    });
    expect(IMAGE_LIMITS).toEqual({ ...TEXT_LIMITS, sexual: 0.1, violence: 0.3, 'violence/graphic': 0.05, 'self-harm': 0.05 });
  });

  it('names one category and never a score, so nothing sensitive can be stored', () => {
    const r = decide(moderationReply({ violence: 0.31, sexual: 0.11 }, { image: true }), IMAGE_LIMITS, true);
    expect(r).toEqual({ ok: false, why: 'flagged', category: 'sexual' });
    expect(JSON.stringify(r)).not.toMatch(/0\.\d/);
  });

  it('uses stricter limits for pictures', async () => {
    expect(await moderateImage({ apiKey: KEY, fetch: reply(200, moderationReply({ sexual: 0.12 }, { image: true })) }, jpeg, 'x')).toEqual({ ok: false, why: 'flagged', category: 'sexual' });
    expect(decide(moderationReply({ sexual: 0.12 }), TEXT_LIMITS, false)).toEqual({ ok: true });
    expect(IMAGE_LIMITS['violence/graphic']).toBeLessThan(TEXT_LIMITS['violence/graphic']);
  });

  it("fails closed when the model says it didn't read the picture, or refuses the image input", async () => {
    expect(await moderateImage({ apiKey: KEY, fetch: reply(200, moderationReply({}, { image: false })) }, jpeg, 'x')).toEqual({ ok: false, why: 'unsupported' });
    const noTypes = moderationReply({}, { image: true });
    delete (noTypes.results[0] as Partial<(typeof noTypes.results)[0]>).category_applied_input_types;
    expect(await moderateImage({ apiKey: KEY, fetch: reply(200, noTypes) }, jpeg, 'x')).toEqual({ ok: false, why: 'unsupported' });
    expect(await moderateImage({ apiKey: KEY, fetch: reply(400, { error: { message: 'image' } }) }, jpeg, 'x')).toEqual({ ok: false, why: 'unsupported' });
  });

  it('never writes the description, picture or scores to the console', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    await moderateImage({ apiKey: KEY, fetch: reply(200, moderationReply({ violence: 0.9 }, { image: true })) }, jpeg, 'secret words');
    await moderateText({ apiKey: KEY, fetch: reply(500, 'boom') }, 'secret words');
    for (const s of spies) { expect(s).not.toHaveBeenCalled(); s.mockRestore(); }
  });
});
