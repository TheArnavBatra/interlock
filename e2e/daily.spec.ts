import { expect, test, type Page } from '@playwright/test';
import { giveName, loosePieces, quietTable } from './helpers';
import { dailyDate, editionAt } from '../src/lib/daily';
import { sceneJpeg } from '../server/daily/fixtures';

/** The brief's Daily stories, in local mode (each tab is a player). */

const heading = (page: Page) => page.getByRole('heading', { name: 'Daily Challenge', exact: true });
/** Today's edition by the page's clock (players never see the number). */
const editionOn = async (page: Page) => { await heading(page).waitFor(); return editionAt(new Date(await page.evaluate(() => Date.now()))); };
const boardTitle = (edition: number) => `Daily Challenge · ${dailyDate(edition, false)}`;
const clue = (page: Page) => page.locator('blockquote.daily-clue');

/** Place every loose piece with the keyboard; stop early after `leave` are left. */
async function solveByKeyboard(page: Page, leave = 0) {
  for (let i = 0; i < 40; i++) {
    const n = await loosePieces(page).count();
    if (n <= leave) return;
    const piece = loosePieces(page).first();
    await piece.focus();
    await page.keyboard.press('Enter');
    await expect(loosePieces(page)).toHaveCount(n - 1);
  }
}

test('Mira plays the Daily alone: no spoilers, a hint, a result, a share', async ({ context }) => {
  test.setTimeout(90_000);
  await quietTable(context);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const mira = await context.newPage();
  await mira.goto('/daily');
  const edition = await editionOn(mira);
  // Before solving: name and clue only, no number.
  await expect(mira.locator('main')).not.toContainText(/#\d/);
  await expect(mira.locator('main img')).toHaveCount(0);
  await expect(mira.locator('blockquote.daily-clue')).not.toBeEmpty();
  await mira.getByRole('button', { name: 'Play solo' }).click();
  await expect(mira).toHaveURL(/\/r\/[A-Z0-9]{6}\/play$/);
  await expect(mira.getByRole('heading', { name: boardTitle(edition) })).toBeVisible();
  await loosePieces(mira).first().waitFor();
  await expect(loosePieces(mira)).toHaveCount(24);
  // No picture: no guide control, no faint art, no Spread (it starts spread).
  await expect(mira.getByRole('radiogroup', { name: 'Picture guide' })).toHaveCount(0);
  await expect(mira.locator('.guide-art, .guide-card')).toHaveCount(0);
  await expect(mira.getByRole('button', { name: 'Spread pieces around the board' })).toHaveCount(0);
  await mira.getByRole('button', { name: 'Hint' }).click();
  await expect(mira.getByText(/^Hint: start with piece \d+\./)).toBeAttached();
  await solveByKeyboard(mira);
  await mira.getByRole('button', { name: 'See your result' }).click();
  await expect(mira).toHaveURL(/\/daily$/);
  await expect(mira.getByText('Daily Challenge · Solved')).toBeVisible();
  await expect(mira.getByText(/^24\/24 · Solo · \d+:\d\d · 1 hint$/)).toBeVisible();
  await expect(mira.locator('.week-day.is-today')).toHaveAttribute('aria-label', /: solved$/);
  await mira.getByRole('button', { name: 'Share result' }).click();
  const shared = await mira.evaluate(() => navigator.clipboard.readText());
  expect(shared).toBe(`Interlock Daily Challenge · ${dailyDate(edition)} · 24/24 · Solo\n${new URL(mira.url()).origin}/daily`);
  // Starting again opens the same finished room, not a second attempt.
  await mira.goto('/');
  await expect(mira.getByText('Daily Challenge · Solved')).toBeVisible();
});

test('Jay and Mira play it together: one lobby, both credited', async ({ context }) => {
  test.setTimeout(120_000);
  await quietTable(context);
  const jay = await context.newPage();
  const mira = await context.newPage();
  await jay.goto('/daily');
  const edition = await editionOn(jay);
  await jay.getByRole('button', { name: 'Play together' }).click();
  await expect(jay).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  await giveName(jay, 'Jay');
  const code = jay.url().split('/').pop()!;
  // The lobby keeps the secret too: the clue, no picture, no settings or Change puzzle.
  await expect(jay.getByRole('heading', { name: boardTitle(edition) })).toBeVisible();
  await expect(jay.locator('main img')).toHaveCount(0);
  await expect(jay.getByRole('button', { name: /Change puzzle|View puzzles/ })).toHaveCount(0);
  await expect(jay.getByRole('radiogroup', { name: 'Number of pieces' })).toHaveCount(0);
  await mira.goto(`/r/${code}`);
  await giveName(mira, 'Mira');
  await jay.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(mira).toHaveURL(new RegExp(`/r/${code}/play$`));
  await loosePieces(jay).first().waitFor();
  await loosePieces(mira).first().waitFor();
  await solveByKeyboard(jay, 12);
  await solveByKeyboard(mira);
  for (const p of [jay, mira]) {
    await p.getByRole('button', { name: 'See your result' }).click();
    await expect(p.getByText(/^24\/24 · Together · /)).toBeVisible();
  }
});

test('the Daily moves on at midnight UTC on an open page', async ({ page, context }) => {
  await quietTable(context);
  await page.clock.install({ time: new Date('2027-02-10T23:59:30Z') });
  await page.goto('/daily');
  await heading(page).waitFor();
  const before = await clue(page).innerText();
  await expect(page.getByText('New puzzle in under a minute')).toBeVisible();
  await page.clock.runFor(61_000);
  await expect(clue(page)).not.toHaveText(before);
  await expect(page.getByText(/New puzzle in 23 h/)).toBeVisible();
});

test('a Daily locks at midnight: the board turns into the ended screen', async ({ page, context }) => {
  test.setTimeout(90_000);
  await quietTable(context);
  await page.clock.setSystemTime(new Date('2027-02-11T23:58:00Z'));
  await page.goto('/daily');
  const edition = await editionOn(page);
  await page.getByRole('button', { name: 'Play solo' }).click();
  await loosePieces(page).first().waitFor();
  await solveByKeyboard(page, 1);
  await page.clock.runFor(125_000); // past midnight UTC, with the page left open
  await expect(page.getByRole('heading', { name: 'This Daily has ended' })).toBeVisible();
  await expect(page.getByText(`The Daily Challenge for ${dailyDate(edition, false)} closed at midnight (UTC).`, { exact: false })).toBeVisible();
  await page.reload(); // still locked when opened again
  await expect(page.getByRole('heading', { name: 'This Daily has ended' })).toBeVisible();
  await page.getByRole('button', { name: "Play today's Daily" }).click();
  await expect(heading(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play solo' })).toBeVisible();
  await page.goto('/puzzles');
  await expect(page.getByRole('heading', { name: 'In progress' })).toHaveCount(0);
});

/** Phones and full motion: the Daily fits, every piece is on screen, and it plays to the result. */
for (const [name, viewport, motion] of [
  ['375px phone, reduced motion', { width: 375, height: 812 }, 'reduce'],
  ['390 × 844 phone, full motion', { width: 390, height: 844 }, 'full'],
  ['phone on its side', { width: 844, height: 390 }, 'reduce'],
  ['desktop, full motion', { width: 1280, height: 800 }, 'full'],
] as const) {
  test(`the Daily on a ${name}`, async ({ browser }) => {
    test.setTimeout(90_000);
    const mobile = viewport.width < 900 || viewport.height < 500;
    const context = await browser.newContext({ viewport, isMobile: mobile, hasTouch: mobile });
    await context.addInitScript((reduce) => {
      localStorage.setItem('interlock:settings', JSON.stringify({ sound: false, haptics: false, reduceMotion: reduce }));
    }, motion === 'reduce');
    const page = await context.newPage();
    const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.goto('/');
    await expect(heading(page)).toBeVisible();
    await fits();
    await page.goto('/daily');
    await fits();
    await page.getByRole('button', { name: 'Play solo' }).click();
    await loosePieces(page).first().waitFor();
    await fits();
    // All 24 start inside the visible table, so nothing needs finding first.
    const outside = await page.evaluate(() => {
      const svg = document.querySelector('svg[aria-label^="Puzzle table"]')!.getBoundingClientRect();
      return [...document.querySelectorAll('g.piece[data-idx]')].filter((g) => {
        const r = g.getBoundingClientRect();
        return r.right < svg.left || r.left > svg.right || r.bottom < svg.top || r.top > svg.bottom;
      }).length;
    });
    expect(outside).toBe(0);
    if (viewport.height < 500) await page.getByRole('button', { name: 'Tools' }).click();
    await expect(page.getByRole('button', { name: 'Hint' })).toBeVisible();
    if (viewport.height < 500) await page.getByRole('button', { name: 'Close tools' }).click();
    await solveByKeyboard(page);
    await page.getByRole('button', { name: 'See your result' }).click();
    await expect(page.getByText(/^24\/24 · Solo · /)).toBeVisible();
    await fits();
    await context.close();
  });
}

test('a stored Daily picture is used for the board, clue and result, and play never calls the picture maker', async ({ context }) => {
  test.setTimeout(90_000);
  await quietTable(context);
  const today = editionAt(new Date());
  const art = { title: 'Lights over the river', clue: 'A hundred small wishes drifting upward.', url: `data:image/jpeg;base64,${Buffer.from(sceneJpeg(5, 600, 400)).toString('base64')}` };
  await context.addInitScript(([key, value]) => localStorage.setItem(key, value), ['interlock:local:daily-art', JSON.stringify({ [today]: art })]);
  const requests: string[] = [];
  context.on('request', (r) => requests.push(r.url()));
  const page = await context.newPage();
  await page.goto('/daily');
  await expect(page.locator('blockquote.daily-clue')).toHaveText(art.clue);
  await page.getByRole('button', { name: 'Play solo' }).click();
  await loosePieces(page).first().waitFor();
  await expect(loosePieces(page)).toHaveCount(24);
  await solveByKeyboard(page);
  await page.getByRole('button', { name: 'See your result' }).click();
  await expect(page.getByRole('heading', { name: art.title })).toBeVisible();
  await expect(page.locator('img.daily-art')).toHaveAttribute('src', /^data:image\/jpeg/);
  expect(requests.filter((u) => /cloudflare|\/api\//.test(u))).toEqual([]);
});
