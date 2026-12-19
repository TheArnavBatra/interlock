import { readFileSync } from 'node:fs';
import { expect, test, type Browser, type Page } from '@playwright/test';
import jpeg from 'jpeg-js';
import { createClient } from '@supabase/supabase-js';

/**
 * Live checks with two real accounts (see playwright.live.config.ts). Each test
 * signs both players in fresh browser sessions, like two people on two devices.
 */
type Account = { email: string; password: string; name: string; id: string };
const accounts: Account[] = JSON.parse(readFileSync('.live-test-accounts.json', 'utf8'));
const [ada, ben] = accounts;

function env(name: string): string {
  const text = readFileSync('.env', 'utf8');
  return text.match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1]?.trim() ?? '';
}

async function signedIn(browser: Browser, who: Account): Promise<Page> {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    localStorage.setItem('interlock:settings', JSON.stringify({ sound: false, haptics: false, reduceMotion: true }));
  });
  const page = await context.newPage();
  // Failed calls to Supabase, logged so a failure says why (no keys or tokens).
  page.on('response', (r) => {
    if (r.url().includes('.supabase.co') && (r.status() >= 400 || process.env.LIVE_DEBUG)) {
      console.log(`[${who.name}] ${new Date().toISOString().slice(17, 23)} ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
    }
  });
  if (process.env.LIVE_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error' || (m.type() === 'warning' && !m.text().includes('React Router'))) console.log(`[${who.name}] console ${m.type()}: ${m.text().slice(0, 200)}`);
    });
    page.on('request', (r) => { if (/pieces|release|claim/.test(r.url())) console.log(`[${who.name}] ${new Date().toISOString().slice(17, 23)} sent ${r.method()} ${new URL(r.url()).pathname}`); });
    page.on('requestfailed', (r) => console.log(`[${who.name}] failed ${r.method()} ${new URL(r.url()).pathname} ${r.failure()?.errorText}`));
  }
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(who.email);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).not.toHaveURL(/sign-in/);
  return page;
}

/** The name sheet shows once per account. */
async function nameIfAsked(page: Page, name: string) {
  const sheet = page.getByRole('dialog', { name: /call you\?/ });
  if (await sheet.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
    await sheet.getByLabel('Your name').fill(name);
    await sheet.getByRole('button', { name: 'Save name' }).click();
  }
}

/** Earlier runs leave games going with the same picture: start a fresh one. */
async function freshIfAsked(page: Page) {
  const fresh = page.getByRole('button', { name: 'Start a new one' });
  const t0 = Date.now();
  const asked = await Promise.race([
    fresh.waitFor({ timeout: 30_000 }).then(() => true),
    page.waitForURL(/\/r\/[A-Z0-9]{6}$/, { timeout: 30_000 }).then(() => false),
  ]).catch(() => false);
  if (process.env.LIVE_DEBUG) console.log(`picker answered in ${Date.now() - t0} ms (${asked ? 'resume prompt' : 'room'})`);
  if (asked) await fresh.click();
}

const loose = (page: Page) => page.locator('g.piece[data-idx]');
const bar = (page: Page) => page.getByRole('progressbar', { name: 'Pieces placed' }).first();
/** Place a loose piece with the keyboard. Partners work from opposite ends of the pile
 * so they don't reach for the same piece in the same instant (the server refuses one). */
async function placeOne(page: Page, end: 'first' | 'last' = 'first') {
  // By number, not page order: the piece a partner grabs is drawn on top, so it moves in the list.
  await loose(page).first().waitFor();
  const ids = (await loose(page).evaluateAll((els) => els.map((e) => Number(e.getAttribute('data-idx'))))).sort((x, y) => x - y);
  const piece = page.locator(`g.piece[data-idx="${end === 'first' ? ids[0] : ids[ids.length - 1]}"]`);
  const idx = await piece.getAttribute('data-idx');
  await piece.focus();
  await page.keyboard.press('Enter');
  try {
    await expect(page.locator(`g.piece[data-idx="${idx}"]`)).toHaveCount(0);
  } catch (e) {
    console.log(`piece ${idx} stayed loose; toasts "${(await page.locator('[role=status]').allInnerTexts()).join('|')}"; label "${await piece.getAttribute('aria-label')}"; status line "${await page.locator('.play-status, [class*=status]').first().innerText().catch(() => '')}"`);
    throw e;
  }
}
/** Saves go out as each piece lands; let them arrive before a reload. */
const settle = (page: Page) => page.waitForLoadState('networkidle').catch(() => {});
const placed = (page: Page, done: number, total: number) =>
  expect(bar(page)).toHaveAttribute('aria-valuetext', `${done} of ${total} pieces placed`);

test('Duo: two accounts play live, see each other, finish and rematch into one room', async ({ browser }) => {
  const a = await signedIn(browser, ada);
  const b = await signedIn(browser, ben);
  await a.goto('/new');
  await a.getByRole('radio', { name: 'With someone' }).click();
  await a.getByRole('button', { name: 'Start a room with Night garden' }).click();
  await freshIfAsked(a);
  await nameIfAsked(a, ada.name);
  await expect(a).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  const code = a.url().split('/').pop()!;
  await a.getByRole('radio', { name: '48' }).click();
  await expect(a.getByRole('radio', { name: '48' })).toBeChecked();
  await settle(a);

  await b.goto(`/r/${code}`);
  await nameIfAsked(b, ben.name);
  await expect(b.getByText(/can start the puzzle/)).toBeVisible();
  await expect(a.getByText(ben.name).first()).toBeVisible();
  await expect(b.getByRole('radio', { name: '48' })).toBeChecked();

  await a.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(a).toHaveURL(new RegExp(`/r/${code}/play$`));
  await expect(b).toHaveURL(new RegExp(`/r/${code}/play$`));
  await loose(a).first().waitFor();
  await loose(b).first().waitFor();

  // Realtime both ways, then a reload restores saved progress.
  await placeOne(a);
  await placed(b, 1, 48);
  await placeOne(b, 'last');
  await placed(a, 2, 48);
  await settle(b);
  await b.reload();
  await placed(b, 2, 48);

  for (let i = 2; i < 48; i++) {
    await (i % 2 ? placeOne(b, 'last') : placeOne(a));
    // Each move reaches the partner's screen before the next one, as in real play.
    await placed(i % 2 ? a : b, i + 1, 48);
    if (process.env.LIVE_DEBUG) console.log(`step ${i}: A sees ${await bar(a).getAttribute('aria-valuetext')}, B sees ${await bar(b).getAttribute('aria-valuetext')}; toasts A="${(await a.locator('[role=status]').allInnerTexts()).join('|')}" B="${(await b.locator('[role=status]').allInnerTexts()).join('|')}"`);
  }
  await placed(a, 48, 48);
  await placed(b, 48, 48);
  for (const p of [a, b]) await p.getByRole('button', { name: 'See the finish' }).click();
  await expect(a.getByText('Finished together')).toBeVisible();
  await Promise.all([
    a.getByRole('button', { name: new RegExp(`Rematch with ${ben.name}|Join the rematch`) }).click(),
    b.getByRole('button', { name: new RegExp(`Rematch with ${ada.name}|Join the rematch`) }).click(),
  ]);
  await expect(a).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  await expect(b).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  expect(a.url()).not.toContain(code);
  expect(b.url()).toBe(a.url());

  // History: the finished game is on both players' My puzzles.
  for (const p of [a, b]) {
    await p.goto('/puzzles');
    await expect(p.getByText('Finished', { exact: true }).first()).toBeVisible();
  }
});

test('Solo: a private room, no code or partner, progress kept', async ({ browser }) => {
  const a = await signedIn(browser, ada);
  await a.goto('/new');
  await a.getByRole('radio', { name: 'On your own' }).click();
  await a.getByRole('button', { name: 'Play Harbour at dusk on your own' }).click();
  await freshIfAsked(a);
  await expect(a).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  await expect(a.getByText(/On your own/)).toBeVisible();
  await expect(a.getByRole('button', { name: /Copy link|Invite/ })).toHaveCount(0);
  await a.getByRole('radio', { name: '48' }).click();
  await a.getByRole('button', { name: 'Start puzzle' }).click();
  await loose(a).first().waitFor();
  await placeOne(a);
  await placeOne(a);
  await settle(a);
  await a.reload();
  await placed(a, 2, 48);
});

test('Your photo: upload, crop, name and play; private to the owner and room', async ({ browser }) => {
  const a = await signedIn(browser, ada);
  const w = 900, h = 600, data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4;
    data[i] = (x * 255) / w; data[i + 1] = (y * 255) / h; data[i + 2] = 160; data[i + 3] = 255;
  }
  const photo = jpeg.encode({ data, width: w, height: h }, 85).data;
  const name = `Live check ${Date.now().toString(36)}`;

  await a.goto('/new');
  await a.getByRole('radio', { name: 'On your own' }).click();
  await a.locator('input[type=file]').setInputFiles({ name: 'gradient.jpg', mimeType: 'image/jpeg', buffer: photo });
  await a.getByLabel('Puzzle name').fill(name);
  await a.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(a).toHaveURL(/\/r\/[A-Z0-9]{6}$/, { timeout: 60_000 });
  await expect(a.getByRole('heading', { name })).toBeVisible();

  // Ben, who isn't in the room, can't see the photo's row or download its file.
  const url = env('VITE_SUPABASE_URL'), key = env('VITE_SUPABASE_ANON_KEY');
  class NoSocket { constructor() { throw new Error('no realtime'); } }
  const opts = { auth: { persistSession: false }, realtime: { transport: NoSocket as never } };
  const asAda = createClient(url, key, opts);
  const asBen = createClient(url, key, opts);
  expect((await asAda.auth.signInWithPassword({ email: ada.email, password: ada.password })).error).toBeNull();
  expect((await asBen.auth.signInWithPassword({ email: ben.email, password: ben.password })).error).toBeNull();
  const mine = await asAda.from('photos').select('puzzle_id, name').eq('name', name);
  expect(mine.error).toBeNull();
  expect(mine.data).toHaveLength(1);
  // puzzle_id is 'upload:<the file's public address>'; the bucket is private, so that address serves nothing.
  const publicUrl = String(mine.data![0].puzzle_id).replace(/^upload:/, '');
  const path = decodeURIComponent(publicUrl.split('/object/public/puzzle-images/')[1]);
  expect((await asAda.storage.from('puzzle-images').download(path)).error).toBeNull();
  expect((await asBen.from('photos').select('puzzle_id').eq('name', name)).data).toHaveLength(0);
  expect((await asBen.storage.from('puzzle-images').download(path)).error).not.toBeNull();
  const anon = createClient(url, key, opts);
  expect((await anon.storage.from('puzzle-images').download(path)).error).not.toBeNull();
  // Private bucket: the public address doesn't serve it.
  const pub = await fetch(publicUrl);
  expect(pub.ok).toBe(false);
});

test('Daily Challenge: today has a clue, no number and no picture until solved', async ({ browser }) => {
  const a = await signedIn(browser, ada);
  await a.goto('/daily');
  await expect(a.getByText(/^Daily Challenge/).first()).toBeVisible();
  await expect(a.locator('body')).not.toContainText(/#\d/);
  const play = a.getByRole('button', { name: /Play solo|Continue/ }).first();
  const solved = a.getByText('Daily Challenge · Solved');
  await expect(play.or(solved)).toBeVisible();
  test.skip(await solved.isVisible(), 'Already solved today on this account; the check runs again tomorrow');
  await play.click();
  await loose(a).first().waitFor();
  const total = 24;
  const left = await loose(a).count();
  if (process.env.LIVE_DEBUG) console.log('daily loose', left, a.url());
  for (let i = 0; i < left; i++) await placeOne(a);
  if (process.env.LIVE_DEBUG) console.log('daily bar', await bar(a).getAttribute('aria-valuetext'));
  await placed(a, total, total);
  // The finish is saved (and the Daily credited) once this button appears.
  await expect(a.getByRole('button', { name: 'See the finish' })).toBeVisible({ timeout: 30_000 });
  await a.goto('/daily');
  await expect(a.getByText(/Solved/).first()).toBeVisible();
});

test('Imagine: one real picture, moderated, saved and played', async ({ browser }) => {
  test.skip(process.env.LIVE_IMAGINE !== '1', 'Set LIVE_IMAGINE=1 to make one real picture');
  const a = await signedIn(browser, ada);
  await a.goto('/new');
  await a.getByRole('radio', { name: 'On your own' }).click();
  await a.getByRole('button', { name: 'Imagine a picture' }).click();
  await expect(a.getByText(/attempts? left today/)).toBeVisible();
  await expect(a.getByText(/Local mode/)).toHaveCount(0);
  await a.getByRole('textbox', { name: 'Your scene' }).fill('A cosy reading nook by a rainy window, with a sleeping cat, a teapot and stacks of books.');
  await a.getByRole('button', { name: /Generate picture|Try another/ }).click();
  await expect(a.getByRole('heading', { name: 'Your picture' })).toBeVisible({ timeout: 150_000 });
  await expect(a.getByText('Test picture')).toHaveCount(0);
  const title = `Rainy nook ${Date.now().toString(36)}`;
  await a.getByRole('textbox', { name: 'Name' }).fill(title);
  await a.getByRole('radio', { name: '48' }).click();
  await a.getByRole('button', { name: 'Save and play' }).click();
  await expect(a.getByRole('heading', { name: title })).toBeVisible({ timeout: 30_000 });
  await a.getByRole('button', { name: 'Start puzzle' }).click();
  await loose(a).first().waitFor();
});
