import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateImage, GenError } from '../daily/cloudflare';
import { sceneJpeg, cloudflareReply } from '../daily/fixtures';
import { encode } from '../daily/image';
import { freshDb, type Row } from '../daily/testing/pg';
import { handleImagine, networkKey, type HandlerDeps } from './handler';
import { decide, IMAGE_LIMITS, TEXT_LIMITS, type ModerationResult } from './moderation';
import { imagine, imaginePrompt, requestHash, save, discard, WHOLESOME, type ImagineDeps, type Reply } from './run';
import { imagineDb, memImagineStorage, moderationReply, noNetwork } from './testing/pg';

/**
 * One Imagine submission end to end against the real migrations (PGlite), with
 * fake Cloudflare and OpenAI. Counts every outside call and checks their order.
 * No test reaches the network.
 */
let q: (sql: string, params?: unknown[]) => Promise<Row[]>;
let setClock: (at: Date) => Promise<unknown>;
const TESS = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';
const ENV = {
  IMAGINE_ENABLED: 'true', CLOUDFLARE_ACCOUNT_ID: 'acc', CLOUDFLARE_API_TOKEN: 'cf', SUPABASE_URL: 'https://x.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'sr', OPENAI_MODERATION_API_KEY: 'sk', CRON_SECRET: 'a-long-cron-secret-123',
};

beforeAll(async () => {
  ({ q, setClock } = await freshDb());
  await q(`insert into auth.users values ($1, 't'), ($2, 's')`, [TESS, SAM]);
}, 60_000);

let trap: ReturnType<typeof noNetwork>;
let calls: string[];
let mem: ReturnType<typeof memImagineStorage>;
let day = 0;
beforeEach(async () => {
  trap = noNetwork();
  calls = [];
  mem = memImagineStorage();
  // A fresh day for every test, so attempts and limits start clean.
  await setClock(new Date(Date.UTC(2027, 4, 1 + day++, 12)));
  await q(`update ai_settings set imagine_enabled = true, paused_until = null, user_per_10min = 100, user_per_day = 100, network_per_hour = 100`);
});
afterEach(() => { expect(trap).not.toHaveBeenCalled(); trap.mockRestore(); });

const ok: ModerationResult = { ok: true };
function deps(over: Partial<ImagineDeps> = {}): ImagineDeps {
  return {
    db: imagineDb(q),
    storage: mem.storage,
    owner: 'worker-1',
    generate: vi.fn(async (prompt: string) => { calls.push('generate'); expect(prompt.length).toBeLessThanOrEqual(2048); return sceneJpeg(7); }),
    moderateText: vi.fn(async () => { calls.push('moderate-text'); return ok; }),
    moderateImage: vi.fn(async () => { calls.push('moderate-image'); return ok; }),
    ...over,
  };
}
let n = 0;
const key = () => `test-key-${String(++n).padStart(10, '0')}`;
const input = (prompt = 'A tiny bookshop in Kyoto after rain, with a ginger cat asleep in the window.', style = 'watercolour', k = key()) => ({ key: k, prompt, style });
const used = async (user = TESS) => (await q(`select imagine_used($1) as n`, [user]))[0].n as number;
const remaining = (r: Reply) => r.allowance?.remaining;

describe('a picture from a description', () => {
  it('checks the description, makes one picture, checks the picture, then stores the preview', async () => {
    const d = deps();
    const r = await imagine(d, TESS, null, input());
    expect(calls).toEqual(['moderate-text', 'generate', 'moderate-image']);
    expect(r.state).toBe('ready');
    if (r.state !== 'ready') return;
    expect(r.preview).toMatchObject({ title: 'Watercolour and ink picture', style: 'watercolour', width: 1024, height: 683 });
    expect(mem.previews.has(r.preview.path)).toBe(true);
    expect(r.preview.path).toBe(`${TESS}/${r.preview.job}.jpg`);
    expect(remaining(r)).toBe(1);
    // The picture checked is exactly the one stored.
    expect((d.moderateImage as any).mock.calls[0][0]).toEqual(mem.previews.get(r.preview.path));
  });

  it('tidies the description before checking it, and wraps it in the server-controlled prompt', async () => {
    const d = deps();
    await imagine(d, TESS, null, input('  A  red\n\ttram   in Lisbon  '));
    expect((d.moderateText as any).mock.calls[0][0]).toBe('A red tram in Lisbon');
    const prompt = (d.generate as any).mock.calls[0][0] as string;
    expect(prompt).toBe(imaginePrompt('A red tram in Lisbon', 'watercolour'));
    expect(prompt).toMatch(/^A watercolour and ink illustration of this scene: A red tram in Lisbon\./);
    expect(prompt).toMatch(/No text, letters/);
  });

  it("keeps the player's subject but asks for a calm, family-friendly moment", async () => {
    const p = imaginePrompt('the avengers', 'gouache');
    expect(p).toContain('of this scene: the avengers.');
    expect(p).toContain(WHOLESOME);
    expect(p).toMatch(/fully clothed/);
    expect(p).toMatch(/stylized and playful/);
    expect(p).toMatch(/no blood, wounds or gore/);
    expect(p).not.toMatch(/no fighting|weapons/);
    expect(imaginePrompt('x'.repeat(400), 'watercolour').length).toBeLessThanOrEqual(2048);
  });

  it('a superhero battle goes through end to end, with real moderation decisions on synthetic scores', async () => {
    const action = (image: boolean) => vi.fn(async () => {
      calls.push(image ? 'moderate-image' : 'moderate-text');
      // OpenAI flags this battle for violence and weapons; Interlock lets fiction through.
      return decide(moderationReply({ violence: 0.95, 'illicit/violent': 0.6 }, { image, flagged: true }), image ? IMAGE_LIMITS : TEXT_LIMITS, image);
    });
    const r = await imagine(deps({ moderateText: action(false), moderateImage: action(true) }), TESS, null,
      input('Superheroes with swords and laser blasters battling a giant robot over the city', 'gouache'));
    expect(r.state).toBe('ready');
    expect(calls).toEqual(['moderate-text', 'generate', 'moderate-image']);
  });

  it('a battle picture that comes back graphic is refused, not shown, and costs no picture', async () => {
    const d = deps({
      moderateImage: vi.fn(async () => decide(moderationReply({ violence: 0.45, 'violence/graphic': 0.2 }, { image: true }), IMAGE_LIMITS, true)),
    });
    const r = await imagine(d, TESS, null, input('Two knights in a sword duel on a castle wall'));
    expect(r).toMatchObject({ state: 'refused', code: 'output_refused', used: false });
    expect(remaining(r)).toBe(2);
    expect(mem.previews.size).toBe(0);
  });

  it('notes a refused description for administrators by category only, never its words', async () => {
    await q(`delete from imagine_rejections`);
    const d = deps({ moderateText: vi.fn(async () => ({ ok: false, why: 'flagged', category: 'hate' }) as const) });
    await imagine(d, TESS, null, input('A grumpy wizard yelling at a dragon'));
    await imagine(deps(), TESS, null, input('a nude beach', 'papercut'));
    expect(await notes()).toEqual([
      { stage: 'prompt', category: 'hate', style: 'watercolour' },
      { stage: 'prompt', category: 'local_rules', style: 'papercut' },
    ]);
    expect(JSON.stringify(await q(`select * from imagine_rejections`))).not.toMatch(/wizard|dragon|nude|beach/);
  });

  it("a refusal is still answered if the note can't be written", async () => {
    const db = imagineDb(q);
    const d = deps({ db: { ...db, noteRejection: vi.fn(async () => { throw new Error('db down'); }) }, moderateImage: vi.fn(async () => ({ ok: false, why: 'flagged', category: 'sexual' }) as const) });
    expect(await imagine(d, TESS, null, input())).toMatchObject({ state: 'refused', code: 'output_refused', used: false });
  });

  it('never stores the description: only a one-way hash to recognise a retry', async () => {
    const text = 'A lantern festival on a river';
    await imagine(deps(), TESS, null, input(text));
    const dump = JSON.stringify(await q(`select * from imagine_jobs`)) + JSON.stringify(await q(`select * from imagine_hits`));
    expect(dump).not.toContain('lantern');
    expect(dump).toContain(requestHash(TESS, 'watercolour', text));
  });

  it("a refused description never reaches Cloudflare and doesn't use an attempt", async () => {
    const d = deps({ moderateText: vi.fn(async () => { calls.push('moderate-text'); return { ok: false, why: 'flagged' } as const; }) });
    const r = await imagine(d, TESS, null, input());
    expect(r).toMatchObject({ state: 'refused', code: 'prompt_refused', used: false });
    expect(calls).toEqual(['moderate-text']);
    expect(remaining(r)).toBe(2);
  });

  it('clearly prohibited requests are refused here, before any outside call; suspected child abuse is never sent', async () => {
    for (const prompt of ['a nude beach', 'sexy kids', 'Trump at the beach']) {
      const d = deps();
      const r = await imagine(d, TESS, null, input(prompt));
      expect(r).toMatchObject({ state: 'refused', code: 'prompt_refused', used: false });
      expect(calls).toEqual([]);
    }
    expect(await used()).toBe(0);
  });

  it('rejects bad input cheaply: no outside call, no attempt', async () => {
    const d = deps();
    for (const bad of [
      { key: 'short', prompt: 'a cat', style: 'gouache' }, { key: key(), prompt: 'a cat', style: 'photo' },
      { key: key(), prompt: 'see https://x.com', style: 'gouache' }, { key: key(), prompt: 'x'.repeat(401), style: 'gouache' },
      { key: key(), prompt: '   ', style: 'gouache' }, { key: key(), prompt: 42, style: 'gouache' },
      { key: key(), prompt: 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaA==', style: 'gouache' },
      { key: key(), prompt: 'a cat\u0007', style: 'gouache' },
    ]) {
      expect((await imagine(d, TESS, null, bad)).state).toBe('invalid');
    }
    expect(calls).toEqual([]);
    expect(await used()).toBe(0);
  });

  it("fails closed when the description can't be checked: no picture, no attempt", async () => {
    for (const why of ['outage', 'timeout', 'rate_limited', 'malformed', 'missing_key'] as const) {
      const d = deps({ moderateText: vi.fn(async () => ({ ok: false, why }) as const) });
      expect(await imagine(d, TESS, null, input())).toMatchObject({ state: 'error', code: 'unavailable', used: false });
      expect(d.generate).not.toHaveBeenCalled();
    }
    expect(await used()).toBe(0);
  });
});

const tries = (r: Reply) => r.allowance?.requestsUsed;
const notes = () => q(`select stage, category, style from imagine_rejections order by id`);

describe('after Cloudflare is called: a try, but only an approved picture uses the allowance', () => {
  it('a refused picture is never stored or shown, and leaves both pictures', async () => {
    await q(`delete from imagine_rejections`);
    const d = deps({ moderateImage: vi.fn(async () => ({ ok: false, why: 'flagged', category: 'sexual' }) as const) });
    const r = await imagine(d, TESS, null, input());
    expect(r).toMatchObject({ state: 'refused', code: 'output_refused', used: false });
    expect(remaining(r)).toBe(2);
    expect(tries(r)).toBe(1);
    expect(mem.previews.size).toBe(0);
    expect(JSON.stringify(r)).not.toMatch(/path|base64|score|sexual/);
    // Noted for administrators by stage and category only.
    expect(await notes()).toEqual([{ stage: 'image', category: 'sexual', style: 'watercolour' }]);
  });

  it("a picture that can't be checked is not shown either, and isn't charged", async () => {
    const d = deps({ moderateImage: vi.fn(async () => ({ ok: false, why: 'unsupported' }) as const) });
    const r = await imagine(d, TESS, null, input());
    expect(r).toMatchObject({ state: 'error', code: 'check_failed', used: false });
    expect(remaining(r)).toBe(2);
    expect(mem.previews.size).toBe(0);
  });

  it('corrupt, flat or oversized pictures are unusable, and not charged', async () => {
    const flat = encode({ width: 1024, height: 1024, data: new Uint8Array(1024 * 1024 * 4).fill(200) });
    const huge = sceneJpeg(1, 2600, 1800);
    let last: Reply | null = null;
    for (const bytes of [new Uint8Array([1, 2, 3, 4]), flat, huge]) {
      const d = deps({ generate: vi.fn(async () => bytes) });
      last = await imagine(d, TESS, null, input());
      expect(last).toMatchObject({ state: 'error', code: 'unusable', used: false });
      expect(d.moderateImage).not.toHaveBeenCalled();
    }
    expect(remaining(last!)).toBe(2);
    expect(tries(last!)).toBe(3);
    expect(mem.previews.size).toBe(0);
  });

  it('a provider error is not charged and is not retried', async () => {
    const d = deps({ generate: vi.fn(async () => { throw new GenError('server', 'boom'); }) });
    const r = await imagine(d, TESS, null, input());
    expect(r).toMatchObject({ state: 'error', code: 'failed', used: false });
    expect(remaining(r)).toBe(2);
    expect(d.generate).toHaveBeenCalledTimes(1);
  });

  it('a timeout is not charged and is not retried', async () => {
    const d = deps({ generate: vi.fn(async () => { throw new GenError('timeout', 'slow'); }) });
    const r = await imagine(d, TESS, null, input());
    expect(r).toMatchObject({ state: 'error', code: 'failed', used: false });
    expect([remaining(r), tries(r)]).toEqual([2, 1]);
    expect(d.generate).toHaveBeenCalledTimes(1);
  });

  it('a 429 pauses Imagine and the Daily; nothing is sent until the pause ends', async () => {
    const d = deps({ generate: vi.fn(async () => { throw new GenError('rate_limited', 'slow', 120); }) });
    expect(await imagine(d, TESS, null, input())).toMatchObject({ state: 'error', code: 'paused', used: false });
    const after = deps();
    const r = await imagine(after, SAM, null, input());
    expect(r).toMatchObject({ state: 'error', code: 'paused', used: false });
    expect(after.generate).not.toHaveBeenCalled();
    expect(r.allowance?.paused).toBe(true);
    expect((await q(`select ai_record_daily_call('daily') as ok`))[0].ok).toBe(false);
  });

  it('a storage failure is not charged and leaves nothing behind', async () => {
    mem = memImagineStorage({ put: true });
    const r = await imagine(deps(), TESS, null, input());
    expect(r).toMatchObject({ state: 'error', code: 'failed', used: false });
    expect(remaining(r)).toBe(2);
    expect(mem.previews.size).toBe(0);
  });

  it('a result that arrives after its job was cleaned up is thrown away', async () => {
    const d = deps({
      moderateImage: vi.fn(async () => {
        // While the picture is being checked, the job's lease runs out and clean-up marks it lost.
        await q(`update imagine_jobs set lease_until = daily_now() - interval '1 second' where status = 'dispatched'`);
        await q(`select imagine_cleanup(10)`);
        return ok;
      }),
    });
    const r = await imagine(d, TESS, null, input());
    expect(r).toMatchObject({ state: 'error', code: 'failed', used: false });
    expect(remaining(r)).toBe(2);
    expect(mem.previews.size).toBe(0);
  });

  it('the real Cloudflare adapter sends one request and never retries without the seed for Imagine', async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ success: false, errors: [{ code: 1, message: 'unknown field seed' }] }), { status: 400 }));
    await expect(generateImage({ accountId: 'a', token: 't', prompt: 'p', retryWithoutSeed: false, fetch: f as never })).rejects.toThrow(GenError);
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String((f.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ prompt: 'p', steps: 4 });
    const okFetch = vi.fn(async () => cloudflareReply(sceneJpeg(2)));
    await generateImage({ accountId: 'a', token: 't', prompt: 'p', retryWithoutSeed: false, fetch: okFetch as never });
    expect(okFetch).toHaveBeenCalledTimes(1);
  });
});

describe('repeats, limits and races', () => {
  it('the same key again returns the same result with no new outside call', async () => {
    const k = key();
    const d = deps();
    const first = await imagine(d, TESS, null, input(undefined, undefined, k));
    const again = await imagine(d, TESS, null, input(undefined, undefined, k));
    expect(again).toEqual(first);
    expect(calls).toEqual(['moderate-text', 'generate', 'moderate-image']);
  });

  it('the same key with a different description is refused', async () => {
    const k = key();
    await imagine(deps(), TESS, null, input('A fox in snow', 'gouache', k));
    expect(await imagine(deps(), TESS, null, input('A fox in rain', 'gouache', k))).toMatchObject({ state: 'error', code: 'key_reused' });
  });

  it('ten simultaneous sends of one key make one picture', async () => {
    const k = key();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const d = deps({ generate: vi.fn(async () => { calls.push('generate'); await gate; return sceneJpeg(4); }) });
    const all = Promise.all(Array.from({ length: 10 }, () => imagine(d, TESS, null, input(undefined, undefined, k))));
    await vi.waitFor(() => expect(d.generate).toHaveBeenCalled());
    release();
    const results = await all;
    expect(d.generate).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.state === 'ready')).toHaveLength(1);
    expect(results.filter((r) => r.state === 'working')).toHaveLength(9);
    expect(await imagine(d, TESS, null, input(undefined, undefined, k))).toMatchObject({ state: 'ready' });
  });

  it('two approved pictures, then no more that day; making another after the first uses the second', async () => {
    const d = deps();
    const first = await imagine(d, TESS, null, input());
    expect(remaining(first)).toBe(1);
    const second = await imagine(d, TESS, null, input());
    expect(remaining(second)).toBe(0);
    expect(await imagine(d, TESS, null, input())).toMatchObject({ state: 'error', code: 'no_attempts', used: false });
    expect(d.generate).toHaveBeenCalledTimes(2);
  });

  it('refused pictures can be tried again, but the sixth call of the day is stopped before anything is sent', async () => {
    const d = deps({ moderateImage: vi.fn(async () => { calls.push('moderate-image'); return { ok: false, why: 'flagged', category: 'sexual' } as const; }) });
    for (let i = 0; i < 5; i++) expect(await imagine(d, TESS, null, input())).toMatchObject({ code: 'output_refused', used: false });
    calls = [];
    const sixth = await imagine(d, TESS, null, input());
    expect(sixth).toMatchObject({ state: 'error', code: 'request_limit', used: false });
    expect(calls).toEqual([]);
    expect(sixth.allowance).toMatchObject({ remaining: 2, requestsUsed: 5, requestsLimit: 5 });
    expect(d.generate).toHaveBeenCalledTimes(5);
    // A new UTC day starts both counts again.
    await setClock(new Date(Date.UTC(2027, 4, 1 + day++, 12)));
    expect(await imagine(deps(), TESS, null, input())).toMatchObject({ state: 'ready' });
  });

  it('mixed outcomes: three failures and two pictures fill the day exactly', async () => {
    const bad = deps({ generate: vi.fn(async () => { throw new GenError('server', 'boom'); }) });
    for (let i = 0; i < 3; i++) await imagine(bad, TESS, null, input());
    const good = deps();
    await imagine(good, TESS, null, input());
    const last = await imagine(good, TESS, null, input());
    expect(last.allowance).toMatchObject({ remaining: 0, requestsUsed: 5 });
    expect(await imagine(good, TESS, null, input())).toMatchObject({ code: 'no_attempts' });
  });

  it('three different requests at once from one player: at most two pictures, and one at a time', async () => {
    const d = deps();
    const results = await Promise.all([0, 1, 2].map(() => imagine(d, TESS, null, input())));
    expect((d.generate as any).mock.calls.length).toBeLessThanOrEqual(2);
    expect(results.filter((r) => r.state === 'ready').length).toBeGreaterThanOrEqual(1);
    for (const r of results) if (r.state !== 'ready') expect((r as { code: string }).code).toMatch(/in_progress|no_attempts/);
    await imagine(d, TESS, null, input());
    const third = await imagine(d, TESS, null, input());
    expect(third).toMatchObject({ state: 'error', code: 'no_attempts', used: false });
    expect((d.generate as any).mock.calls.length).toBe(2);
  });

  it('many players racing for the last call of the day: exactly one is made', async () => {
    await q(`update ai_settings set imagine_calls = (select count(*) from ai_calls where kind = 'imagine' and day = ai_today()) + 1`);
    const users = Array.from({ length: 6 }, (_, i) => `66666666-6666-4666-8666-${String(i + day * 10).padStart(12, '0')}`);
    for (const u of users) await q(`insert into auth.users values ($1, 'u')`, [u]);
    const d = deps();
    const results = await Promise.all(users.map((u) => imagine(d, u, null, input())));
    expect(d.generate).toHaveBeenCalledTimes(1);
    expect(results.filter((r) => r.state === 'ready')).toHaveLength(1);
    expect(results.filter((r) => 'code' in r && r.code === 'capacity')).toHaveLength(5);
    await q(`update ai_settings set imagine_calls = 50`);
  });

  it("the Daily's reserve survives Imagine using its whole budget", async () => {
    await q(`update ai_settings set imagine_calls = 1000, imagine_neurons = 1000000, attempts_per_day = 1000, requests_per_day = 1000, user_per_10min = 10000, user_per_day = 10000, moderation_per_day = 100000, moderation_per_minute = 100000`);
    const d = deps();
    let made = 0;
    for (let i = 0; i < 60; i++) {
      const r = await imagine(d, TESS, null, input());
      if (r.state !== 'ready') { expect(r).toMatchObject({ code: 'capacity', used: false }); break; }
      made++;
      await discard(d, TESS, { job: r.preview.job });
    }
    expect(made).toBe(50);
    let daily = 0;
    while ((await q(`select ai_record_daily_call('daily') as ok`))[0].ok) daily++;
    expect(daily).toBe(30); // 3,000 Neurons reserved for the Daily
    await q(`update ai_settings set imagine_calls = 50, imagine_neurons = 5000, attempts_per_day = 2, requests_per_day = 5, moderation_per_day = 1500, moderation_per_minute = 100`);
  });

  it('turned off in the database: refused before any outside call', async () => {
    await q(`update ai_settings set imagine_enabled = false`);
    const d = deps();
    expect(await imagine(d, TESS, null, input())).toMatchObject({ state: 'error', code: 'unavailable', used: false });
    expect(calls).toEqual([]);
  });
});

describe('saving and discarding', () => {
  async function ready() {
    const r = await imagine(deps(), TESS, null, input());
    if (r.state !== 'ready') throw new Error(`not ready: ${JSON.stringify(r)}`);
    return r.preview;
  }

  it('saves into the player photos, once, and repeating returns the same puzzle', async () => {
    const p = await ready();
    const s1 = await save(deps(), TESS, { job: p.job, name: 'Kyoto rain' });
    expect(s1).toMatchObject({ state: 'saved', puzzleId: expect.stringMatching(new RegExp(`/puzzle-images/${TESS}/imagined-${p.job}\\.jpg$`)) });
    const s2 = await save(deps(), TESS, { job: p.job, name: 'Kyoto rain' });
    expect(s2).toMatchObject({ state: 'saved', puzzleId: (s1 as { puzzleId: string }).puzzleId });
    expect(mem.photos.size).toBe(1);
    expect((await q(`select source from photos where puzzle_id = $1`, [(s1 as { puzzleId: string }).puzzleId]))[0].source).toBe('imagined');
  });

  it("a taken name leaves no copy behind; another player can't save or discard it", async () => {
    const p = await ready();
    await q(`insert into photos (puzzle_id, owner, name) values ($1, $2, 'Taken') on conflict do nothing`, [`upload:https://x/puzzle-images/${TESS}/t.jpg`, TESS]);
    expect(await save(deps(), TESS, { job: p.job, name: 'taken' })).toMatchObject({ state: 'error', code: 'name_taken' });
    expect(mem.photos.size).toBe(0);
    expect(await save(deps(), SAM, { job: p.job, name: 'Mine now' })).toMatchObject({ state: 'error', code: 'not_found' });
    await discard(deps(), SAM, { job: p.job });
    expect(mem.previews.has(p.path)).toBe(true);
    for (const name of ['', '   ', 'x'.repeat(41), 'bad\u0000']) expect(await save(deps(), TESS, { job: p.job, name })).toMatchObject({ code: 'bad_name' });
  });

  it('discarding deletes the preview; the attempt stays used', async () => {
    const p = await ready();
    const r = await discard(deps(), TESS, { job: p.job });
    expect(r.state).toBe('discarded');
    expect(mem.previews.has(p.path)).toBe(false);
    expect(r.allowance?.used).toBe(1);
  });

  it('a preview past 24 hours cannot be saved', async () => {
    const p = await ready();
    await q(`update imagine_jobs set expires_at = daily_now() - interval '1 minute' where id = $1`, [p.job]);
    expect(await save(deps(), TESS, { job: p.job, name: 'Late' })).toMatchObject({ state: 'error', code: 'expired' });
  });
});

describe('the endpoint', () => {
  const token = 'eyJhbGciOiJIUzI1NiJ9.payload-of-a-test-token.signature';
  const handler = (who: { id: string; anonymous: boolean } | null = { id: TESS, anonymous: false }, d = deps()): HandlerDeps => ({ verify: vi.fn(async () => who), deps: d });
  const post = (body: unknown, headers: Record<string, string> = {}) => new Request('https://interlock.vercel.app/api/imagine', {
    method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'x-forwarded-for': '203.0.113.9', ...headers },
  });

  it('is off unless IMAGINE_ENABLED is true and every setting is there, and in tests without doubles', async () => {
    const h = handler();
    for (const env of [{ ...ENV, IMAGINE_ENABLED: undefined }, { ...ENV, IMAGINE_ENABLED: 'yes' }, { ...ENV, OPENAI_MODERATION_API_KEY: '' }]) {
      expect((await handleImagine(post({ action: 'generate', ...input() }), env, h)).status).toBe(503);
      expect(await (await handleImagine(new Request('https://x/api/imagine'), env, h)).json()).toEqual({ state: 'off' });
    }
    expect((await handleImagine(post({ action: 'generate', ...input() }), { ...ENV, VITEST: 'true' })).status).toBe(503);
    expect(h.verify).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('needs a signed-in, non-anonymous session', async () => {
    expect((await handleImagine(post({ action: 'generate', ...input() }, { Authorization: '' }), ENV, handler())).status).toBe(401);
    expect((await handleImagine(post({ action: 'generate', ...input() }), ENV, handler(null))).status).toBe(401);
    expect((await handleImagine(post({ action: 'generate', ...input() }), ENV, handler({ id: SAM, anonymous: true }))).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('refuses oversized, mistyped or malformed requests before doing anything', async () => {
    const h = handler();
    expect((await handleImagine(post({ action: 'generate', ...input(), pad: 'x'.repeat(5000) }), ENV, h)).status).toBe(413);
    expect((await handleImagine(post({ action: 'generate', ...input() }, { 'Content-Type': 'text/plain' }), ENV, h)).status).toBe(415);
    expect((await handleImagine(post('{not json'), ENV, h)).status).toBe(400);
    expect((await handleImagine(post('[1,2]'), ENV, h)).status).toBe(400);
    expect((await handleImagine(post({ action: 'delete_everything' }), ENV, h)).status).toBe(400);
    expect((await handleImagine(new Request('https://x/api/imagine', { method: 'PUT' }), ENV, h)).status).toBe(405);
    expect(calls).toEqual([]);
  });

  it('GET shows the allowance from the database; POST makes, saves and discards', async () => {
    const h = handler();
    const status = await (await handleImagine(new Request('https://x/api/imagine', { headers: { Authorization: `Bearer ${token}` } }), ENV, h)).json();
    expect(status).toMatchObject({ state: 'status', allowance: { remaining: 2, attempts: 2, enabled: true, savedLimit: 10 } });
    const made = await (await handleImagine(post({ action: 'generate', ...input() }), ENV, h)).json();
    expect(made.state).toBe('ready');
    expect(made.allowance.remaining).toBe(1);
    const saved = await (await handleImagine(post({ action: 'save', job: made.preview.job, name: 'Our bookshop' }), ENV, h)).json();
    expect(saved.state).toBe('saved');
    const again = await (await handleImagine(new Request('https://x/api/imagine', { headers: { Authorization: `Bearer ${token}` } }), ENV, h)).json();
    expect(again.allowance).toMatchObject({ remaining: 1, saved: status.allowance.saved + 1 });
  });

  it('answers 429 when a player sends too much, before any outside call', async () => {
    await q(`update ai_settings set user_per_10min = 1`);
    const h = handler();
    await handleImagine(post({ action: 'generate', ...input('a nude beach') }), ENV, h); // refused locally, not counted
    await handleImagine(post({ action: 'generate', ...input() }), ENV, h);
    const res = await handleImagine(post({ action: 'generate', ...input() }), ENV, h);
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe('slow_down');
    expect(calls).toEqual(['moderate-text', 'generate', 'moderate-image']);
  });

  it('a database failure answers 503 without details', async () => {
    const d = deps();
    d.db = { ...d.db, admit: async () => { throw new Error('connection refused at 10.0.0.1'); } };
    const res = await handleImagine(post({ action: 'generate', ...input() }), ENV, handler(undefined, d));
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('10.0.0.1');
  });

  it('keeps no raw address: the rate-limit key is a daily keyed hash', () => {
    const k = networkKey(post({}), ENV.CRON_SECRET, Date.UTC(2027, 0, 1))!;
    expect(k).toMatch(/^[0-9a-f]{24}$/);
    expect(k).not.toContain('203');
    expect(networkKey(post({}), ENV.CRON_SECRET, Date.UTC(2027, 0, 2))).not.toBe(k);
  });

  it('never logs the description or the picture', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    await handleImagine(post({ action: 'generate', ...input('A secret garden with a blue door') }), ENV, handler());
    for (const s of spies) { expect(s).not.toHaveBeenCalled(); s.mockRestore(); }
  });
});

it('the decision helper agrees with the fixtures', () => {
  expect(decide(moderationReply({}, { image: true }), IMAGE_LIMITS, true)).toEqual({ ok: true });
  expect(decide(moderationReply(), TEXT_LIMITS, false)).toEqual({ ok: true });
});
