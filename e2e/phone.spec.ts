import { expect, test, type Page } from '@playwright/test';
import { hostRoom, joinRoom, loosePieces, placeOne, quietTable } from './helpers';

/** Phones: every screen fits the width, and the board works by touch-sized taps. */
const PHONE = { width: 375, height: 812 };
const SIDEWAYS = { width: 844, height: 390 };

async function fitsWidth(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over, `page is ${over}px wider than the screen at ${page.url()}`).toBeLessThanOrEqual(0);
}

test('every screen fits a 375px phone', async ({ browser }) => {
  test.setTimeout(150_000);
  const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  await quietTable(context);
  const tess = await context.newPage();
  const sam = await context.newPage();

  await tess.goto('/');
  await fitsWidth(tess);
  const code = await hostRoom(tess);
  await fitsWidth(tess);
  await tess.goto('/new');
  await fitsWidth(tess);
  await tess.goto(`/r/${code}`);
  await joinRoom(sam, code);
  await fitsWidth(sam);
  await tess.getByRole('button', { name: 'Start puzzle' }).click();
  await loosePieces(tess).first().waitFor();
  await fitsWidth(tess);

  // Spread, then the whole table shows, and pieces still place.
  await tess.getByRole('button', { name: 'Spread pieces around the board' }).click();
  for (let i = 0; i < 48; i++) await placeOne(i % 2 ? sam : tess);
  await expect(sam.getByRole('progressbar', { name: 'Pieces placed' }).first()).toHaveAttribute('aria-valuetext', '48 of 48 pieces placed', { timeout: 30_000 });
  await sam.getByRole('button', { name: 'See the finish' }).click();
  await expect(sam.getByText('Finished together')).toBeVisible();
  await fitsWidth(sam);
  await sam.goto('/puzzles');
  await fitsWidth(sam);
  await sam.goto('/profile');
  await fitsWidth(sam);
  await context.close();
});

test('on a phone the board header opens the Players sheet with Invite and Remove', async ({ browser }) => {
  const context = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true });
  await quietTable(context);
  const tess = await context.newPage();
  const sam = await context.newPage();
  const code = await hostRoom(tess);
  await joinRoom(sam, code);
  await tess.getByRole('button', { name: 'Start puzzle' }).click();
  await loosePieces(tess).first().waitFor();
  await tess.getByRole('button', { name: 'Players and invite' }).click();
  await expect(tess.getByRole('button', { name: 'Remove Sam from this puzzle' })).toBeVisible();
  await context.close();
});

test('a phone on its side keeps the board in view and the tools in a drawer', async ({ browser }) => {
  const context = await browser.newContext({ viewport: SIDEWAYS, isMobile: true, hasTouch: true });
  await quietTable(context);
  const tess = await context.newPage();
  await hostRoom(tess);
  await tess.getByRole('button', { name: 'Start anyway' }).click();
  await loosePieces(tess).first().waitFor();
  const table = (await tess.getByRole('application').or(tess.locator('svg[aria-label^="Puzzle table"]')).first().boundingBox())!;
  expect(table.height).toBeGreaterThan(SIDEWAYS.height * 0.6);
  await tess.getByRole('button', { name: 'Tools' }).click();
  await expect(tess.getByRole('dialog', { name: 'Puzzle tools' }).or(tess.getByLabel('Puzzle tools')).first()).toBeVisible();
  await fitsWidth(tess);
  await context.close();
});
