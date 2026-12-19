import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithTimeout, supabaseLimit } from './timeout';

/** A fetch that never answers until its signal aborts, like a dead connection. */
const hanging: typeof fetch = (_input, init) => new Promise((_ok, fail) => {
  init?.signal?.addEventListener('abort', () => fail(init.signal!.reason));
});

describe('requests with a time limit', () => {
  afterEach(() => vi.useRealTimers());

  it('gives up on a request that hangs', async () => {
    vi.useFakeTimers();
    const f = fetchWithTimeout(() => 20_000, hanging);
    const res = f('https://x.supabase.co/rest/v1/pieces', { method: 'POST' });
    const caught = res.catch((e) => e);
    await vi.advanceTimersByTimeAsync(19_999);
    let settled = false;
    void res.catch(() => {}).finally(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await caught).name).toBe('TimeoutError');
  });

  it("passes a quick answer through and keeps the caller's own abort", async () => {
    const ok = fetchWithTimeout(() => 1000, async () => new Response('fine'));
    expect(await (await ok('https://x')).text()).toBe('fine');
    const ctrl = new AbortController();
    const res = fetchWithTimeout(() => 60_000, hanging)('https://x', { signal: ctrl.signal }).catch((e) => e);
    ctrl.abort(new Error('caller stopped'));
    expect(((await res) as Error).message).toBe('caller stopped');
  });

  it('gives photo uploads longer than other calls', () => {
    expect(supabaseLimit('https://x.supabase.co/storage/v1/object/puzzle-images/u/a.jpg', 'POST')).toBe(120_000);
    expect(supabaseLimit('https://x.supabase.co/storage/v1/object/puzzle-images/u/a.jpg', 'GET')).toBe(20_000);
    expect(supabaseLimit('https://x.supabase.co/rest/v1/pieces', 'POST')).toBe(20_000);
  });
});
