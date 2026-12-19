import { expect, test, type Page } from '@playwright/test';
import { hostRoom, joinRoom, loosePieces, placeOne, pressEnterOnPiece, quietTable } from './helpers';

/** Make one backend call fail inside the page until `heal(page)`. */
async function breakCall(page: Page, name: string) {
  await page.evaluate(async (name) => {
    // Vite serves the app's modules, so the page can reach the same backend the screens use.
    const path = '/src/net/index.ts';
    const { backend } = await import(/* @vite-ignore */ path);
    const b = backend as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
    const real = b[name];
    (window as unknown as { __broken: boolean }).__broken = true;
    b[name] = (...a) => ((window as unknown as { __broken: boolean }).__broken ? Promise.reject(new Error('offline')) : real(...a));
  }, name);
}
const heal = (page: Page) => page.evaluate(() => { (window as unknown as { __broken: boolean }).__broken = false; });

test("a finish that can't be saved says so, and Try again saves it", async ({ context }) => {
  test.setTimeout(120_000);
  await quietTable(context);
  const page = await context.newPage();
  await hostRoom(page);
  await page.getByRole('button', { name: 'Start anyway' }).click();
  await loosePieces(page).first().waitFor();
  await breakCall(page, 'finish');
  for (let i = 0; i < 48; i++) await placeOne(page);
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't save the finish. Check your connection." })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'See the finish' })).toHaveCount(0);
  await heal(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('button', { name: 'See the finish' }).click();
  await expect(page.getByText('Finished', { exact: true })).toBeVisible();
});

test('closing the tab while the finish is still saving asks first; once saved it does not', async ({ context }) => {
  test.setTimeout(120_000);
  await quietTable(context);
  const page = await context.newPage();
  await hostRoom(page);
  await page.getByRole('button', { name: 'Start anyway' }).click();
  await loosePieces(page).first().waitFor();
  // Nothing unsaved yet: leaving is free.
  const quiet = await page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(quiet).toBe(false);
  await breakCall(page, 'finish');
  for (let i = 0; i < 48; i++) await placeOne(page);
  await expect(page.getByRole('button', { name: 'Saving the finish…' })).toBeVisible();
  const guarded = await page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(guarded).toBe(true);
  await heal(page);
  await page.getByRole('button', { name: 'See the finish' }).waitFor({ timeout: 30_000 });
  const after = await page.evaluate(() => {
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(after).toBe(false);
});

test("a Lobby setting that can't be saved goes back, and Start waits for it", async ({ context }) => {
  await quietTable(context);
  const tess = await context.newPage();
  const sam = await context.newPage();
  const code = await hostRoom(tess);
  await joinRoom(sam, code);
  await breakCall(tess, 'updateRoom');
  await tess.getByRole('radio', { name: '500' }).click();
  await tess.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(tess.getByRole('alert').first()).toContainText(/Couldn't save that setting|Couldn't start the puzzle/);
  await expect(tess.getByRole('radio', { name: '48' })).toBeChecked();
  await expect(tess).toHaveURL(new RegExp(`/r/${code}$`));
  await expect(sam.getByRole('radio', { name: '48' })).toBeChecked();
  await heal(tess);
  await tess.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(sam).toHaveURL(new RegExp(`/r/${code}/play$`));
  await expect(loosePieces(sam)).toHaveCount(48);
});

test('a partner who leaves mid-game shows as away, and the game carries on', async ({ context }) => {
  await quietTable(context);
  const tess = await context.newPage();
  const sam = await context.newPage();
  const code = await hostRoom(tess);
  await joinRoom(sam, code);
  await tess.getByRole('button', { name: 'Start puzzle' }).click();
  await loosePieces(sam).first().waitFor();
  await sam.close();
  await placeOne(tess);
  await expect(tess.getByText(/Sam/).first()).toBeVisible();
  for (let i = 0; i < 3; i++) await placeOne(tess);
  await expect(tess.getByRole('progressbar', { name: 'Pieces placed' }).first()).toHaveAttribute('aria-valuetext', '4 of 48 pieces placed');
  expect(code).toMatch(/^[A-Z0-9]{6}$/);
});

test("a move whose claim can't reach the server goes back, and can't finish the puzzle", async ({ context }) => {
  test.setTimeout(120_000);
  await quietTable(context);
  const page = await context.newPage();
  await hostRoom(page);
  await page.getByRole('button', { name: 'Start anyway' }).click();
  await loosePieces(page).first().waitFor();
  for (let i = 0; i < 47; i++) await placeOne(page);
  const bar = page.getByRole('progressbar', { name: 'Pieces placed' }).first();
  await expect(bar).toHaveAttribute('aria-valuetext', '47 of 48 pieces placed');
  await breakCall(page, 'claim');
  const last = await pressEnterOnPiece(page); // the last piece, by keyboard
  await expect(page.getByText("Couldn't reach the server, so that piece went back.")).toBeVisible();
  await expect(bar).toHaveAttribute('aria-valuetext', '47 of 48 pieces placed');
  await expect(page.locator(`g.piece[data-idx="${last}"]`)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'See the finish' })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('progressbar', { name: 'Pieces placed' }).first()).toHaveAttribute('aria-valuetext', '47 of 48 pieces placed');
  await placeOne(page);
  await page.getByRole('button', { name: 'See the finish' }).click();
  await expect(page.getByText('Finished', { exact: true })).toBeVisible();
});

test('a piece the partner claimed first goes back on the keyboard path too', async ({ context }) => {
  await quietTable(context);
  const tess = await context.newPage();
  const sam = await context.newPage();
  const code = await hostRoom(tess);
  await joinRoom(sam, code);
  await tess.getByRole('button', { name: 'Start puzzle' }).click();
  await loosePieces(sam).first().waitFor();
  await tess.evaluate(async () => {
    const path = '/src/net/index.ts';
    const { backend } = await import(/* @vite-ignore */ path);
    backend.claim = () => Promise.resolve(false);
  });
  const idx = await pressEnterOnPiece(tess);
  await expect(tess.getByText('Sam is holding that piece')).toBeVisible();
  await expect(tess.locator(`g.piece[data-idx="${idx}"]`)).toHaveCount(1);
  await expect(sam.getByRole('progressbar', { name: 'Pieces placed' }).first()).toHaveAttribute('aria-valuetext', '0 of 48 pieces placed');
  await expect(tess.getByRole('progressbar', { name: 'Pieces placed' }).first()).toHaveAttribute('aria-valuetext', '0 of 48 pieces placed');
});
