import { expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * Two players in one browser, in local mode: each tab is a player. Sound off and
 * reduced motion on, so runs are quick and steady.
 */
export async function quietTable(context: BrowserContext) {
  await context.addInitScript(() => {
    if (!localStorage.getItem('interlock:settings')) {
      localStorage.setItem('interlock:settings', JSON.stringify({ sound: false, haptics: false, reduceMotion: true }));
    }
  });
}

export async function giveName(page: Page, name: string) {
  const sheet = page.getByRole('dialog', { name: /call you\?/ });
  await sheet.getByLabel('Your name').fill(name);
  await sheet.getByRole('button', { name: 'Save name' }).click();
}

/** Tess makes a room with a library puzzle and lands in the Lobby. Returns the room code. */
export async function hostRoom(page: Page, name = 'Tess', puzzle = 'Night garden', pieces = '48') {
  await page.goto('/');
  await page.getByRole('button', { name: 'Create a room' }).click();
  await page.getByRole('button', { name: `Start a room with ${puzzle}` }).click();
  await giveName(page, name);
  await expect(page).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  const code = page.url().split('/').pop()!;
  await page.getByRole('radio', { name: pieces }).click();
  await expect(page.getByRole('radio', { name: pieces })).toBeChecked();
  return code;
}

export async function joinRoom(page: Page, code: string, name = 'Sam') {
  await page.goto(`/r/${code}`);
  await giveName(page, name);
  await expect(page.getByText(/can start the puzzle/)).toBeVisible();
}

/** Both players at the table, the puzzle started by the host. */
export async function startGame(context: BrowserContext, opts: { pieces?: string; puzzle?: string } = {}) {
  await quietTable(context);
  const tess = await context.newPage();
  const sam = await context.newPage();
  const code = await hostRoom(tess, 'Tess', opts.puzzle, opts.pieces);
  await joinRoom(sam, code);
  await tess.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(tess).toHaveURL(new RegExp(`/r/${code}/play$`));
  await expect(sam).toHaveURL(new RegExp(`/r/${code}/play$`));
  await loosePieces(tess).first().waitFor();
  await loosePieces(sam).first().waitFor();
  return { tess, sam, code };
}

export const loosePieces = (page: Page) => page.locator('g.piece[data-idx]');
export const placedPieces = (page: Page) => page.locator('g.piece.is-placed');
export const progress = (page: Page) => page.getByRole('progressbar', { name: 'Pieces placed' }).first();

export async function expectPlaced(page: Page, done: number, total: number) {
  await expect(progress(page)).toHaveAttribute('aria-valuetext', `${done} of ${total} pieces placed`);
}

/** Press Enter on the first loose piece, without waiting for it to stay placed. Returns its index. */
export async function pressEnterOnPiece(page: Page) {
  const piece = loosePieces(page).first();
  const idx = await piece.getAttribute('data-idx');
  await piece.focus();
  await page.keyboard.press('Enter');
  return Number(idx);
}

/** Place one loose piece with the keyboard (focus it, press Enter). Returns its index. */
export async function placeOne(page: Page) {
  const idx = await pressEnterOnPiece(page);
  await expect(page.locator(`g.piece[data-idx="${idx}"]`)).toHaveCount(0);
  return idx;
}

/** Middle of a piece on screen. */
export async function centre(page: Page, idx: number) {
  const box = (await page.locator(`g.piece[data-idx="${idx}"]`).boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A piece's spot on the table, in table units, to the nearest unit (both screens agree on it). */
export const transformOf = (page: Page, idx: number) =>
  page.locator(`g.piece[data-idx="${idx}"]`).evaluate((g) => {
    const m = /translate\(([-\d.e]+) ([-\d.e]+)\)/.exec(g.getAttribute('transform') ?? '');
    return m ? `${Math.round(+m[1])},${Math.round(+m[2])}` : '';
  });

/** How far a piece is turned, from its inner rotate(). */
export const turnOf = (page: Page, idx: number) =>
  page.locator(`g.piece[data-idx="${idx}"] .piece-body > g`).first().evaluate((g) => /rotate\((\d+)/.exec(g.getAttribute('transform') ?? '')?.[1] ?? '0');
