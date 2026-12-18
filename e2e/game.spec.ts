import { expect, test } from '@playwright/test';
import { centre, expectPlaced, loosePieces, placeOne, startGame, transformOf, turnOf } from './helpers';

test('two players solve a whole puzzle together and both see the finish', async ({ context }) => {
  test.setTimeout(180_000);
  const { tess, sam, code } = await startGame(context);
  await expectPlaced(tess, 0, 48);

  // Take turns until it's done; each sees the other's pieces arrive.
  for (let i = 0; i < 48; i++) {
    const who = i % 2 ? sam : tess;
    await placeOne(who);
    if (i % 8 === 7) {
      await expectPlaced(tess, i + 1, 48);
      await expectPlaced(sam, i + 1, 48);
    }
  }

  for (const page of [tess, sam]) {
    await page.getByRole('button', { name: 'See the finish' }).click();
    await expect(page).toHaveURL(new RegExp(`/r/${code}/finish$`));
    await expect(page.getByText('Finished together')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Night garden' })).toBeVisible();
  }
  await expect(tess.getByRole('img', { name: 'You placed 24, Sam placed 24' })).toBeVisible();
  await expect(sam.getByRole('img', { name: 'You placed 24, Tess placed 24' })).toBeVisible();
});

test("spreading the pile moves the pieces on both screens", async ({ context }) => {
  const { tess, sam } = await startGame(context);
  const idx = Number(await loosePieces(sam).first().getAttribute('data-idx'));
  const before = await transformOf(sam, idx);
  await tess.getByRole('button', { name: 'Spread pieces around the board' }).click();
  await expect.poll(() => transformOf(sam, idx)).not.toBe(before);
  await expect.poll(() => transformOf(tess, idx)).toBe(await transformOf(sam, idx));
  await expect(sam.getByRole('button', { name: 'Spread pieces around the board' })).toHaveCount(0);
});

test("a dragged piece lands in the same spot on the partner's screen", async ({ context }) => {
  const { tess, sam } = await startGame(context);
  await tess.getByRole('button', { name: 'Spread pieces around the board' }).click();
  const idx = Number(await loosePieces(tess).last().getAttribute('data-idx'));
  await expect.poll(() => transformOf(sam, idx)).toBe(await transformOf(tess, idx));
  const before = await transformOf(sam, idx);
  const from = await centre(tess, idx);
  await tess.mouse.move(from.x, from.y);
  await tess.mouse.down();
  await tess.mouse.move(from.x + 40, from.y - 30, { steps: 8 });
  await tess.mouse.up();
  await expect.poll(() => transformOf(sam, idx)).not.toBe(before);
  await expect.poll(() => transformOf(sam, idx)).toBe(await transformOf(tess, idx));
});

test("a piece the partner is holding can't be taken", async ({ context }) => {
  const { tess, sam } = await startGame(context);
  await tess.getByRole('button', { name: 'Spread pieces around the board' }).click();
  const idx = Number(await loosePieces(tess).last().getAttribute('data-idx'));
  await expect.poll(() => transformOf(sam, idx)).toBe(await transformOf(tess, idx));
  const from = await centre(tess, idx);
  await tess.mouse.move(from.x, from.y);
  await tess.mouse.down();
  await tess.mouse.move(from.x + 10, from.y + 10, { steps: 3 });

  // Sam goes for the same piece with the keyboard while Tess still has it.
  await sam.locator(`g.piece[data-idx="${idx}"]`).focus();
  await sam.keyboard.press('Enter');
  await expect(sam.getByText('Tess is holding that piece')).toBeVisible();
  await expect(sam.locator(`g.piece[data-idx="${idx}"]`)).toHaveCount(1);
  await expectPlaced(sam, 0, 48);

  // Once she lets go, it's free.
  await tess.mouse.up();
  await sam.waitForTimeout(300);
  await sam.locator(`g.piece[data-idx="${idx}"]`).focus();
  await sam.keyboard.press('Enter');
  await expect(sam.locator(`g.piece[data-idx="${idx}"]`)).toHaveCount(0);
  await expectPlaced(tess, 1, 48);
});

test('a reload keeps the progress', async ({ context }) => {
  const { tess, sam } = await startGame(context);
  for (let i = 0; i < 5; i++) await placeOne(tess);
  await expectPlaced(sam, 5, 48);
  await sam.reload();
  await expectPlaced(sam, 5, 48);
  await placeOne(sam);
  await expectPlaced(tess, 6, 48);
});

test('the host can remove the partner from the board, and they are sent home with a note', async ({ context }) => {
  const { tess, sam } = await startGame(context);
  await tess.getByRole('button', { name: 'Remove Sam from this puzzle' }).click();
  await tess.getByRole('dialog', { name: 'Remove Sam from this puzzle?' }).getByRole('button', { name: 'Remove Sam' }).click();
  await expect(sam).toHaveURL(/\/$/);
  await expect(sam.getByText(/Tess removed you from Night garden/)).toBeVisible();
  await expect(tess.getByText(/Waiting for|Invite/).first()).toBeVisible();
});

test('turning on rotation starts pieces turned, and a click turns one', async ({ context }) => {
  const { tess } = await (async () => {
    // Set rotation in the Lobby before starting.
    const { quietTable, hostRoom, joinRoom } = await import('./helpers');
    await quietTable(context);
    const t = await context.newPage();
    const s = await context.newPage();
    const code = await hostRoom(t);
    await t.getByRole('switch', { name: /Rotate pieces/ }).click();
    await expect(t.getByRole('switch', { name: /Rotate pieces/ })).toHaveAttribute('aria-checked', 'true');
    await joinRoom(s, code);
    await t.getByRole('button', { name: 'Start puzzle' }).click();
    await loosePieces(t).first().waitFor();
    return { tess: t };
  })();
  // Some pieces start turned, and say so to screen readers.
  const turned = tess.locator('g.piece[data-idx][aria-label*="turned"]');
  await expect(turned.first()).toBeAttached();
  const idx = Number(await turned.first().getAttribute('data-idx'));
  const before = Number(await turnOf(tess, idx));
  expect(before).toBeGreaterThan(0);
  await tess.locator(`g.piece[data-idx="${idx}"]`).focus();
  await tess.keyboard.press('r');
  await expect.poll(() => turnOf(tess, idx)).toBe(String((before + 90) % 360));
});
