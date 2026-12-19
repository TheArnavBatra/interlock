import { beforeEach, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';

/**
 * Imagine (migration 0017) in an in-memory Postgres: the two attempts a day,
 * the shared Cloudflare budget with the Daily's reserve, rate limits, private
 * previews, saving, refunds, clean-up and permissions. The server is the
 * service role; players are 'authenticated'.
 *
 * PGlite has one connection, so "concurrent" calls below run one after another
 * in some order: they prove the rules hold for every interleaving the locks
 * allow, not real parallel transactions (see server/imagine/README in docs).
 */
const DIR = 'supabase/migrations';
const ALL = readdirSync(DIR).filter((f: string) => f.endsWith('.sql')).sort();
const TESS = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';
type Row = Record<string, any>;
let db: PGlite;

async function fresh(files = ALL) {
  db = new PGlite();
  await db.exec(readFileSync('supabase/test/supabase-stub.sql', 'utf8'));
  for (const f of files) await db.exec(readFileSync(`${DIR}/${f}`, 'utf8'));
  await db.exec(`insert into auth.users values ('${TESS}', 'tess@x'), ('${SAM}', 'sam@x') on conflict do nothing`);
}
async function asRole(role: 'authenticated' | 'service_role', uid: string | null, sql: string, params: unknown[] = []): Promise<Row[]> {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? '']);
  await db.exec(`set role ${role}`);
  try { return (await db.query<Row>(sql, params)).rows; } finally { await db.exec('reset role'); }
}
const server = (sql: string, params: unknown[] = []) => asRole('service_role', null, sql, params);
const player = (uid: string, sql: string, params: unknown[] = []) => asRole('authenticated', uid, sql, params);
const admin = async (sql: string, params: unknown[] = []) => (await db.query<Row>(sql, params)).rows;
const at = (iso: string) => admin(`select set_config('interlock.test_now', $1, false)`, [iso]);

let n = 0;
const key = () => `key-${String(++n).padStart(12, '0')}`;
const hash = (s = 'a') => s.repeat(64).slice(0, 64);
const admit = async (user = TESS, k = key(), h = hash(), style = 'gouache', net: string | null = 'net-1') =>
  (await server(`select * from imagine_admit($1, $2, $3, $4, $5)`, [user, net, k, h, style]))[0];
const reserve = async (job: string, owner = 'w1') => (await server(`select imagine_reserve($1, $2) as r`, [job, owner]))[0].r as string;
const dispatch = async (job: string, owner = 'w1') => (await server(`select imagine_dispatch($1, $2) as ok`, [job, owner]))[0].ok as boolean;
const finish = async (job: string, owner = 'w1', bytes = 200_000) =>
  (await server(`select imagine_finish($1, $2, $3, $4, 1024, 683, 'Gouache picture') as ok`, [job, owner, `${TESS}/${job}.jpg`, bytes]))[0].ok as boolean;
const status = async (user = TESS) => (await server(`select * from imagine_status($1)`, [user]))[0];
const job = async (id: string) => (await admin(`select * from imagine_jobs where id = $1`, [id]))[0];
const puzzleFor = (user: string, id: string) => `upload:https://x.supabase.co/storage/v1/object/public/puzzle-images/${user}/imagined-${id}.jpg`;

/** Admit, reserve, dispatch, finish: one used attempt with a preview. */
async function makePicture(user = TESS, owner = 'w1') {
  const a = await admit(user);
  expect(a.code).toBe('admitted');
  expect(await reserve(a.job, owner)).toBe('ok');
  expect(await dispatch(a.job, owner)).toBe(true);
  if (user === TESS) expect(await finish(a.job, owner)).toBe(true);
  else await server(`select imagine_finish($1, $2, $3, 200000, 1024, 683, 'Pic')`, [a.job, owner, `${user}/${a.job}.jpg`]);
  return a.job as string;
}
const relaxLimits = () => admin(`update ai_settings set user_per_10min = 1000, user_per_day = 1000, network_per_hour = 1000`);

beforeEach(async () => {
  await fresh();
  await at('2027-03-10T12:00:00Z');
}, 60_000);

describe('two approved pictures a day', () => {
  it('allows two, refuses the third before any outside call, and resets at midnight UTC', async () => {
    await makePicture();
    await makePicture();
    expect(await status()).toMatchObject({ used: 2, attempts: 2 });
    expect((await admit()).code).toBe('no_attempts');
    expect(Date.parse((await status()).reset_at)).toBe(Date.parse('2027-03-11T00:00:00Z'));
    await at('2027-03-11T00:00:01Z');
    expect(await status()).toMatchObject({ used: 0 });
    await makePicture();
  });

  it('is per account: one player using theirs leaves the other with two', async () => {
    await makePicture(TESS);
    await makePicture(TESS);
    expect((await status(SAM)).used).toBe(0);
    await makePicture(SAM);
    expect((await status(SAM)).used).toBe(1);
  });

  it("doesn't come back by discarding, saving, deleting the photo, or a new device (new keys)", async () => {
    const a = await makePicture();
    expect((await server(`select imagine_discard($1, $2) as p`, [a, TESS]))[0].p).toBe(`${TESS}/${a}.jpg`);
    const b = await makePicture();
    await server(`select * from imagine_save($1, $2, 'Kept', $3)`, [b, TESS, puzzleFor(TESS, b)]);
    await admin(`update photos set deleted_at = now() where puzzle_id = $1`, [puzzleFor(TESS, b)]);
    expect((await status()).used).toBe(2);
    expect((await admit(TESS, 'another-device-key-123')).code).toBe('no_attempts');
  });

  it('a refused description, denied capacity or a refund uses no attempt', async () => {
    const a = await admit();
    await server(`select imagine_close_unchecked($1, 'blocked', 'refused')`, [a.job]);
    await admin(`update ai_settings set imagine_calls = 0`);
    const b = await admit();
    expect(await reserve(b.job)).toBe('capacity');
    await admin(`update ai_settings set imagine_calls = 50`);
    const c = await admit();
    expect(await reserve(c.job)).toBe('ok');
    expect((await server(`select imagine_refund($1, 'w1', 'storage') as ok`, [c.job]))[0].ok).toBe(true);
    expect((await status()).used).toBe(0);
    expect(await admin(`select * from ai_calls`)).toHaveLength(0);
  });

  it('a refused or failed picture, or a worker that vanished, uses no picture but counts as a try', async () => {
    const a = await admit();
    await reserve(a.job);
    await dispatch(a.job);
    expect((await server(`select imagine_refund($1, 'w1', 'x') as ok`, [a.job]))[0].ok).toBe(false);
    expect((await server(`select imagine_fail($1, 'w1', 'output_refused') as ok`, [a.job]))[0].ok).toBe(true);
    const b = await admit();
    await reserve(b.job);
    await dispatch(b.job);
    await server(`select imagine_fail($1, 'w1', 'provider_timeout')`, [b.job]);
    const c = await admit();
    await reserve(c.job);
    await dispatch(c.job);
    await at('2027-03-10T12:10:00Z');
    await server(`select * from imagine_cleanup(10)`);
    expect((await job(c.job)).status).toBe('lost');
    expect(await status()).toMatchObject({ used: 0, attempts: 2, requests_used: 3, requests_limit: 5 });
    await makePicture();
    await makePicture();
    expect(await status()).toMatchObject({ used: 2, requests_used: 5 });
  });

  it('a request crossing midnight counts on the day it was reserved, and is not charged again', async () => {
    await at('2027-03-10T23:59:30Z');
    const k = key();
    const a = await admit(TESS, k);
    await reserve(a.job);
    await dispatch(a.job);
    await at('2027-03-11T00:00:30Z');
    expect(await finish(a.job)).toBe(true);
    expect((await job(a.job)).day).toEqual(new Date('2027-03-10T00:00:00Z'));
    expect((await admit(TESS, k)).code).toBe('existing');
    expect((await status()).used).toBe(0);
  });
});

describe('idempotency', () => {
  it('the same key returns the same job without new work; another request with that key is refused', async () => {
    const k = key();
    const a = await admit(TESS, k);
    const again = await admit(TESS, k);
    expect(again).toMatchObject({ job: a.job, code: 'existing' });
    expect((await admit(TESS, k, hash('b'))).code).toBe('key_reused');
    expect((await admit(TESS, k, hash(), 'watercolour')).code).toBe('key_reused');
    expect(await admin(`select * from imagine_hits where bucket like 'm:%'`)).toHaveLength(1);
  });

  it('ten repeats of one key (any order) make one job and one reservation', async () => {
    const k = key();
    const results = await Promise.all(Array.from({ length: 10 }, () => admit(TESS, k)));
    expect(new Set(results.map((r) => r.job)).size).toBe(1);
    const reserves = await Promise.all(Array.from({ length: 10 }, (_, i) => reserve(results[0].job, `w${i}`)));
    expect(reserves.filter((r) => r === 'ok')).toHaveLength(1);
    const owner = (await job(results[0].job)).owner;
    const dispatches = await Promise.all(Array.from({ length: 10 }, (_, i) => dispatch(results[0].job, `w${i}`)));
    expect(dispatches.filter(Boolean)).toHaveLength(1);
    expect(dispatches[Number(owner.slice(1))]).toBe(true);
    expect(await admin(`select * from ai_calls`)).toHaveLength(1);
  });

  it('three different requests from one player make at most two pictures', async () => {
    await relaxLimits();
    for (let i = 0; i < 3; i++) {
      const a = await admit();
      // A player has one submission in flight at a time.
      expect((await admit()).code).toBe(a.code === 'admitted' ? 'in_progress' : a.code);
      if (a.code === 'admitted') { await reserve(a.job); await dispatch(a.job); await finish(a.job); }
    }
    expect(await admin(`select * from ai_calls where kind = 'imagine'`)).toHaveLength(2);
    expect((await status()).used).toBe(2);
  });

  it('even if checks raced past admission, reserving never allows a third picture', async () => {
    await relaxLimits();
    await makePicture();
    const x = await admit(TESS);
    const y = await admin(`insert into imagine_jobs (user_id, idem_key, request_hash, style, lease_until) values ($1, $2, $3, 'gouache', now() + interval '1 hour') returning id`, [TESS, key(), hash()]);
    const r = await Promise.all([reserve(x.job, 'a'), reserve(y[0].id, 'b')]);
    expect(r.filter((v) => v === 'ok')).toHaveLength(1);
    expect(r).toContain('no_attempts');
  });

  it("a picture still on its way holds its place, so a slow worker finishing late can't make a third", async () => {
    await relaxLimits();
    await makePicture();
    const slow = await admit();
    await reserve(slow.job, 'slow');
    await dispatch(slow.job, 'slow');
    // Its lease runs out before clean-up has run; a new request is admitted.
    await at('2027-03-10T12:05:00Z');
    const next = await admit();
    expect(next.code).toBe('admitted');
    expect(await reserve(next.job, 'fast')).toBe('no_attempts');
    expect(await finish(slow.job, 'slow')).toBe(true);
    expect((await status()).used).toBe(2);
  });

  it('a late result from another worker or after clean-up changes nothing', async () => {
    const a = await admit();
    await reserve(a.job, 'w1');
    await dispatch(a.job, 'w1');
    expect(await finish(a.job, 'w2')).toBe(false);
    await at('2027-03-10T12:10:00Z');
    await server(`select * from imagine_cleanup(10)`);
    expect(await finish(a.job, 'w1')).toBe(false);
    expect((await job(a.job)).status).toBe('lost');
  });
});

describe('the shared Cloudflare budget', () => {
  it('Imagine stops at 50 calls a day across everyone', async () => {
    await relaxLimits();
    const users = Array.from({ length: 30 }, (_, i) => `33333333-3333-4333-8333-${String(i).padStart(12, '0')}`);
    for (const u of users) await admin(`insert into auth.users values ($1, 'u')`, [u]);
    let ok = 0;
    for (const u of users) for (let i = 0; i < 2; i++) {
      const a = await admit(u, key(), hash(), 'gouache', `net-${u}`);
      if (a.code !== 'admitted') continue;
      if (await reserve(a.job) === 'ok') { ok++; await dispatch(a.job); await server(`select imagine_fail($1, 'w1', 'x')`, [a.job]); }
    }
    expect(ok).toBe(50);
    expect((await admin(`select sum(neurons)::int as n from ai_calls`))[0].n).toBe(5000);
  });

  it('many players racing for the last call: exactly one gets it', async () => {
    await admin(`update ai_settings set imagine_calls = 1`);
    const users = Array.from({ length: 8 }, (_, i) => `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`);
    for (const u of users) await admin(`insert into auth.users values ($1, 'u')`, [u]);
    const jobs = await Promise.all(users.map((u) => admit(u, key(), hash(), 'gouache', null)));
    const results = await Promise.all(jobs.map((a) => reserve(a.job)));
    expect(results.filter((r) => r === 'ok')).toHaveLength(1);
    expect(results.filter((r) => r === 'capacity')).toHaveLength(7);
  });

  it("Imagine never takes the Daily's reserve, and the Daily still fits after Imagine is spent", async () => {
    await admin(`update ai_settings set imagine_calls = 1000, imagine_neurons = 100000, user_per_10min = 1000, user_per_day = 1000, network_per_hour = 1000, attempts_per_day = 1000, requests_per_day = 1000, moderation_per_day = 100000, moderation_per_minute = 100000`);
    let ok = 0;
    for (let i = 0; i < 60; i++) {
      const a = await admit();
      if (await reserve(a.job) !== 'ok') break;
      ok++;
      await dispatch(a.job);
      await server(`select imagine_fail($1, 'w1', 'x')`, [a.job]);
    }
    // 10,000 − 2,000 margin − 3,000 Daily reserve = 5,000 Neurons = 50 calls of 100.
    expect(ok).toBe(50);
    let daily = 0;
    while ((await server(`select ai_record_daily_call('daily:1') as ok`))[0].ok) daily++;
    expect(daily).toBe(30);
    expect((await admin(`select sum(neurons)::int as n from ai_calls`))[0].n).toBe(8000);
  });

  it("the Daily's own calls (cron, first fill, retries) count, and shrink what Imagine can use", async () => {
    for (let i = 0; i < 40; i++) expect((await server(`select ai_record_daily_call($1) as ok`, [`daily:${i}`]))[0].ok).toBe(true);
    await admin(`update ai_settings set imagine_calls = 1000, imagine_neurons = 100000, user_per_10min = 1000, user_per_day = 1000, network_per_hour = 1000, attempts_per_day = 1000, requests_per_day = 1000`);
    let ok = 0;
    for (let i = 0; i < 60; i++) {
      const a = await admit();
      if (await reserve(a.job) !== 'ok') break;
      ok++;
      await dispatch(a.job);
      await server(`select imagine_fail($1, 'w1', 'x')`, [a.job]);
    }
    expect(ok).toBe(40); // 8,000 − 4,000 Daily used = 4,000
  });

  it('a 429 pauses every call until the pause ends', async () => {
    await server(`select ai_pause(600)`);
    const a = await admit();
    expect(await reserve(a.job)).toBe('paused');
    expect((await server(`select ai_record_daily_call('d') as ok`))[0].ok).toBe(false);
    expect((await status()).paused).toBe(true);
    await at('2027-03-10T12:11:00Z');
    const b = await admit();
    expect(await reserve(b.job)).toBe('ok');
  });

  it('the off switch stops new work at once', async () => {
    await admin(`update ai_settings set imagine_enabled = false`);
    expect((await admit()).code).toBe('disabled');
    expect((await status()).enabled).toBe(false);
  });
});

/** One Cloudflare call whose picture was refused: a try, but no picture. */
async function refusedPicture(user = TESS) {
  const a = await admit(user);
  expect(a.code).toBe('admitted');
  expect(await reserve(a.job)).toBe('ok');
  expect(await dispatch(a.job)).toBe(true);
  await server(`select imagine_fail($1, 'w1', 'output_refused')`, [a.job]);
  return a.job as string;
}

describe('the safety limit: five Cloudflare calls a day', () => {
  it('refusals count, and the sixth is stopped before any outside call; it resets at midnight UTC', async () => {
    await relaxLimits();
    for (let i = 0; i < 5; i++) await refusedPicture();
    expect(await status()).toMatchObject({ used: 0, requests_used: 5, requests_limit: 5 });
    expect((await admit()).code).toBe('request_limit');
    expect(await admin(`select * from ai_calls where kind = 'imagine'`)).toHaveLength(5);
    await at('2027-03-11T00:00:01Z');
    expect(await status()).toMatchObject({ used: 0, requests_used: 0 });
    await makePicture();
  });

  it('approved pictures count toward it too, and either limit stops a new request', async () => {
    await relaxLimits();
    await refusedPicture();
    await refusedPicture();
    await refusedPicture();
    await makePicture();
    expect(await status()).toMatchObject({ used: 1, requests_used: 4 });
    await refusedPicture();
    expect((await admit()).code).toBe('request_limit');
  });

  it("a description refused or left unchecked, denied capacity, or a refund isn't a try", async () => {
    await relaxLimits();
    for (let i = 0; i < 6; i++) {
      const a = await admit();
      await server(`select imagine_close_unchecked($1, $2, 'x')`, [a.job, i % 2 ? 'blocked' : 'abandoned']);
    }
    const c = await admit();
    expect(await reserve(c.job)).toBe('ok');
    await server(`select imagine_refund($1, 'w1', 'storage')`, [c.job]);
    expect((await status()).requests_used).toBe(0);
  });

  it('is enforced again when reserving, so requests that raced past admission still stop at five', async () => {
    await relaxLimits();
    for (let i = 0; i < 4; i++) await refusedPicture();
    const x = await admit(TESS);
    const y = await admin(`insert into imagine_jobs (user_id, idem_key, request_hash, style, lease_until) values ($1, $2, $3, 'gouache', now() + interval '1 hour') returning id`, [TESS, key(), hash()]);
    const r = await Promise.all([reserve(x.job, 'a'), reserve(y[0].id, 'b')]);
    expect(r.filter((v) => v === 'ok')).toHaveLength(1);
    expect(r).toContain('request_limit');
  });

  it("is per account, follows the account to any device, and can't be reset by repeating a key", async () => {
    await relaxLimits();
    const k = key();
    const a = await admit(TESS, k);
    await reserve(a.job);
    await dispatch(a.job);
    await server(`select imagine_fail($1, 'w1', 'output_refused')`, [a.job]);
    for (let i = 0; i < 3; i++) expect((await admit(TESS, k)).code).toBe('existing');
    expect((await status()).requests_used).toBe(1);
    for (let i = 0; i < 4; i++) await refusedPicture();
    expect((await admit(TESS, 'phone-key-0000000001', hash('b'), 'papercut', 'net-2')).code).toBe('request_limit');
    expect((await status(SAM)).requests_used).toBe(0);
  });

  it('can be changed in the settings without a redeploy', async () => {
    await relaxLimits();
    await admin(`update ai_settings set requests_per_day = 1`);
    await refusedPicture();
    expect((await admit()).code).toBe('request_limit');
    await admin(`update ai_settings set requests_per_day = 5`);
    expect((await admit()).code).toBe('admitted');
  });
});

describe('rejection notes for administrators', () => {
  it('records only the day, check, category and style', async () => {
    await server(`select imagine_note_rejection('image', 'violence', 'gouache')`);
    await server(`select imagine_note_rejection('prompt', 'local_rules', null)`);
    const rows = await admin(`select * from imagine_rejections order by id`);
    expect(rows.map((r) => [r.stage, r.category, r.style])).toEqual([['image', 'violence', 'gouache'], ['prompt', 'local_rules', null]]);
    expect(Object.keys(rows[0]).sort()).toEqual(['at', 'category', 'day', 'id', 'stage', 'style']);
  });

  it('refuses anything that is not a category name', async () => {
    await expect(server(`select imagine_note_rejection('image', 'A tiny bookshop in Kyoto', 'gouache')`)).rejects.toThrow();
    await expect(server(`select imagine_note_rejection('elsewhere', 'violence', 'gouache')`)).rejects.toThrow();
  });

  it('players and signed-out visitors can neither read nor add notes', async () => {
    await server(`select imagine_note_rejection('image', 'sexual', 'papercut')`);
    await expect(player(TESS, `select * from imagine_rejections`)).rejects.toThrow(/permission denied/);
    await expect(player(TESS, `select imagine_note_rejection('image', 'violence', 'gouache')`)).rejects.toThrow(/permission denied/);
    await expect(asRole('authenticated', null, `select * from imagine_rejections`)).rejects.toThrow(/permission denied/);
  });

  it('are deleted after 30 days by the regular clean-up', async () => {
    await server(`select imagine_note_rejection('image', 'violence', 'gouache')`);
    await at('2027-03-25T12:00:00Z');
    await server(`select imagine_note_rejection('prompt', 'hate', 'papercut')`);
    await at('2027-04-10T12:00:01Z');
    await server(`select * from imagine_cleanup(10)`);
    expect((await admin(`select category from imagine_rejections`)).map((r) => r.category)).toEqual(['hate']);
  });

  it('stop at 5,000 a day, so a flood of refusals cannot grow them without bound', async () => {
    await admin(`insert into imagine_rejections (day, stage, category) select '2027-03-10', 'prompt', 'violence' from generate_series(1, 5000)`);
    await server(`select imagine_note_rejection('image', 'sexual', 'gouache')`);
    expect((await admin(`select count(*)::int as n from imagine_rejections`))[0].n).toBe(5000);
  });
});

describe('rate limits before any outside call', () => {
  it('per player, per network and for moderation overall', async () => {
    await admin(`update ai_settings set attempts_per_day = 100`);
    for (let i = 0; i < 6; i++) {
      const a = await admit();
      await server(`select imagine_close_unchecked($1, 'blocked', 'refused')`, [a.job]);
    }
    expect((await admit()).code).toBe('slow_down');
    await admin(`update ai_settings set network_per_hour = 6`);
    expect((await admit(SAM, key(), hash(), 'gouache', 'net-1')).code).toBe('slow_down');
    expect((await admit(SAM, key(), hash(), 'gouache', 'net-2')).code).toBe('admitted');
    await admin(`update ai_settings set moderation_per_day = 107, image_check_reserve = 100`);
    const other = '55555555-5555-4555-8555-555555555555';
    await admin(`insert into auth.users values ($1, 'u')`, [other]);
    expect((await admit(other, key(), hash(), 'gouache', 'net-3')).code).toBe('busy');
    // The reserve is still there for pictures already made.
    expect((await server(`select imagine_image_check() as ok`))[0].ok).toBe(true);
  });

  it('stores no raw address: only the hashed network key the server gives it', async () => {
    await admit(TESS, key(), hash(), 'gouache', 'k9f2');
    const buckets = (await admin(`select bucket from imagine_hits`)).map((r) => r.bucket);
    expect(buckets).toContain('n:k9f2');
    expect(buckets.join()).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
  });
});

describe('storage and saving', () => {
  it('saves a preview as an imagined photo, once, and the second save returns the same puzzle', async () => {
    const a = await makePicture();
    const p = puzzleFor(TESS, a);
    expect((await server(`select * from imagine_save($1, $2, 'Kyoto rain', $3)`, [a, TESS, p]))[0]).toEqual({ puzzle_id: p, code: 'ok' });
    expect((await server(`select * from imagine_save($1, $2, 'Kyoto rain', $3)`, [a, TESS, p]))[0]).toEqual({ puzzle_id: p, code: 'ok' });
    expect(await admin(`select name, source, owner from photos where puzzle_id = $1`, [p])).toEqual([{ name: 'Kyoto rain', source: 'imagined', owner: TESS }]);
    expect((await status()).saved).toBe(1);
  });

  it("refuses another player's job, a taken name, an expired preview and a puzzle id outside the owner's folder", async () => {
    const a = await makePicture();
    expect((await server(`select * from imagine_save($1, $2, 'X', $3)`, [a, SAM, puzzleFor(SAM, a)]))[0].code).toBe('not_found');
    await admin(`insert into photos (puzzle_id, owner, name) values ('upload:https://x/puzzle-images/${TESS}/old.jpg', $1, 'Beach day')`, [TESS]);
    expect((await server(`select * from imagine_save($1, $2, 'beach DAY', $3)`, [a, TESS, puzzleFor(TESS, a)]))[0].code).toBe('name_taken');
    await expect(server(`select * from imagine_save($1, $2, 'Y', $3)`, [a, TESS, puzzleFor(SAM, a)])).rejects.toThrow('bad_puzzle_id');
    expect((await server(`select imagine_discard($1, $2) as p`, [a, SAM]))[0].p).toBeNull();
    await at('2027-03-11T12:00:01Z');
    expect((await server(`select * from imagine_save($1, $2, 'Z', $3)`, [a, TESS, puzzleFor(TESS, a)]))[0].code).toBe('expired');
  });

  it('holds at most ten saved imagined pictures per player, and refuses to make an eleventh', async () => {
    await admin(`update ai_settings set saved_per_player = 2, attempts_per_day = 10`);
    for (let i = 0; i < 2; i++) {
      const a = await makePicture();
      await server(`select * from imagine_save($1, $2, $3, $4)`, [a, TESS, `Pic ${i}`, puzzleFor(TESS, a)]);
    }
    const a = await admit();
    expect(await reserve(a.job)).toBe('saved_full');
    expect((await status()).used).toBe(2);
  });

  it('stops new pictures when the Imagine storage budget is full, counting previews and work in progress', async () => {
    await admin(`update ai_settings set storage_bytes = 999999, bytes_per_picture = 400000, attempts_per_day = 10`);
    await makePicture(); // 200,000
    const b = await admit();
    expect(await reserve(b.job)).toBe('ok'); // + 400,000 in flight
    await server(`select imagine_refund($1, 'w1', 'x')`, [b.job]);
    const c = await admit();
    expect(await reserve(c.job)).toBe('ok');
    const d = await admit(SAM);
    expect(await reserve(d.job)).toBe('storage_full'); // 200k + 400k + 400k > 999,999
  });

  it('clean-up: stale checks and reservations are freed, expired previews and copied previews are deleted, saved pictures stay', async () => {
    await admin(`update ai_settings set attempts_per_day = 10, user_per_10min = 100`);
    const ready = await makePicture();
    const saved = await makePicture();
    await server(`select * from imagine_save($1, $2, 'Keep', $3)`, [saved, TESS, puzzleFor(TESS, saved)]);
    const checking = await admit();
    const reserved = await admit(SAM);
    await reserve(reserved.job);
    await at('2027-03-11T12:00:01Z');
    const paths = (await server(`select imagine_cleanup(50) as p`)).map((r) => r.p).sort();
    expect(paths).toEqual([`${TESS}/${ready}.jpg`, `${TESS}/${saved}.jpg`].sort());
    expect((await job(checking.job)).status).toBe('abandoned');
    expect(await job(reserved.job)).toMatchObject({ status: 'refunded', charged: false });
    expect((await job(ready)).status).toBe('expired');
    expect(await job(saved)).toMatchObject({ status: 'saved', preview_path: null });
    expect(await admin(`select * from photos where puzzle_id = $1 and deleted_at is null`, [puzzleFor(TESS, saved)])).toHaveLength(1);
    expect(await admin(`select * from ai_calls where ref = $1`, [reserved.job])).toHaveLength(0);
  });

  it("previews list only the player's own live ones", async () => {
    const a = await makePicture();
    expect((await status()).previews).toEqual([expect.objectContaining({ job: a, path: `${TESS}/${a}.jpg`, title: 'Gouache picture' })]);
    expect((await status(SAM)).previews).toEqual([]);
  });
});

describe('players cannot reach any of it', () => {
  it('no reading, editing or calling the quota, ledger, jobs or settings', async () => {
    await makePicture();
    for (const t of ['imagine_jobs', 'ai_calls', 'ai_settings', 'imagine_hits']) {
      await expect(player(TESS, `select * from ${t}`)).rejects.toThrow(/permission denied/);
    }
    await expect(player(TESS, `update ai_settings set attempts_per_day = 99`)).rejects.toThrow(/permission denied/);
    await expect(player(TESS, `select * from imagine_status($1)`, [TESS])).rejects.toThrow(/permission denied/);
    await expect(player(TESS, `select * from imagine_admit($1, null, $2, $3, 'gouache')`, [TESS, key(), hash()])).rejects.toThrow(/permission denied/);
    await expect(player(TESS, `select imagine_reserve(gen_random_uuid(), 'x')`)).rejects.toThrow(/permission denied/);
    await expect(player(TESS, `select ai_record_daily_call('x')`)).rejects.toThrow(/permission denied/);
    await expect(player(TESS, `select ai_pause(1)`)).rejects.toThrow(/permission denied/);
  });

  it("can't add an imagined photo themselves", async () => {
    const p = `upload:https://x/puzzle-images/${TESS}/imagined-fake.jpg`;
    await expect(player(TESS, `insert into photos (puzzle_id, owner, name, source) values ($1, $2, 'Fake', 'imagined')`, [p, TESS])).rejects.toThrow(/row-level security/);
    await player(TESS, `insert into photos (puzzle_id, owner, name) values ($1, $2, 'Mine')`, [`upload:https://x/puzzle-images/${TESS}/mine.jpg`, TESS]);
  });

  it('previews are private: a player can read only their own folder', async () => {
    await admin(`insert into storage.objects (bucket_id, name) values ('imagine-previews', $1), ('imagine-previews', $2)`, [`${TESS}/a.jpg`, `${SAM}/b.jpg`]);
    expect((await player(TESS, `select name from storage.objects where bucket_id = 'imagine-previews'`)).map((r) => r.name)).toEqual([`${TESS}/a.jpg`]);
    expect((await player(SAM, `select name from storage.objects where bucket_id = 'imagine-previews'`)).map((r) => r.name)).toEqual([`${SAM}/b.jpg`]);
    await expect(player(TESS, `insert into storage.objects (bucket_id, name) values ('imagine-previews', $1)`, [`${TESS}/c.jpg`])).rejects.toThrow(/row-level security/);
  });

  it('a saved picture plays like a photo: a partner in the room can read it, a stranger cannot', async () => {
    const a = await makePicture();
    const p = puzzleFor(TESS, a);
    await server(`select * from imagine_save($1, $2, 'Ours', $3)`, [a, TESS, p]);
    await admin(`insert into storage.objects (bucket_id, name) values ('puzzle-images', $1)`, [`${TESS}/imagined-${a}.jpg`]);
    const room = (await player(TESS, `select * from create_room($1, 6, 4, false, true, 'Tess', 2)`, [p]))[0];
    expect((await player(SAM, `select name from storage.objects where bucket_id = 'puzzle-images'`))).toHaveLength(0);
    await player(SAM, `select * from join_room($1, 'Sam')`, [room.code]);
    expect((await player(SAM, `select name from storage.objects where bucket_id = 'puzzle-images'`)).map((r) => r.name)).toEqual([`${TESS}/imagined-${a}.jpg`]);
    expect((await player(SAM, `select name from photos where puzzle_id = $1`, [p]))[0].name).toBe('Ours');
  });
});

describe('upgrading a project that already has games and photos', () => {
  it('keeps existing photos as uploads, their rooms, and the rules on adding photos', async () => {
    await fresh(ALL.filter((f) => f < '0017'));
    const old = `upload:https://x/puzzle-images/${TESS}/beach.jpg`;
    await player(TESS, `insert into photos (puzzle_id, owner, name) values ($1, $2, 'Beach day')`, [old, TESS]);
    const room = (await player(TESS, `select * from create_room($1, 8, 6, false, true, 'Tess', 2)`, [old]))[0];
    await db.exec(readFileSync(`${DIR}/0017_imagine.sql`, 'utf8'));
    expect((await admin(`select source from photos where puzzle_id = $1`, [old]))[0].source).toBe('upload');
    expect((await admin(`select puzzle_id from rooms where id = $1`, [room.id]))[0].puzzle_id).toBe(old);
    await expect(player(TESS, `insert into photos (puzzle_id, owner, name) values ($1, $2, 'Elsewhere')`, [`upload:https://x/puzzle-images/${SAM}/x.jpg`, TESS])).rejects.toThrow(/row-level security/);
    expect((await admin(`select imagine_enabled, attempts_per_day, imagine_calls from ai_settings`))[0]).toEqual({ imagine_enabled: true, attempts_per_day: 2, imagine_calls: 50 });
  });
});
