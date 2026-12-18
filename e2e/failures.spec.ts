import { expect, test, type Page } from '@playwright/test';
import { hostRoom, joinRoom, loosePieces, placeOne, quietTable } from './helpers';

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
