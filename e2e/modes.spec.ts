import { expect, test, type Page } from '@playwright/test';
import { giveName, hostRoom, loosePieces, placeOne, quietTable, startGame } from './helpers';

/** Start a Solo puzzle from /new. */
async function soloRoom(page: Page, puzzle = 'Night garden', pieces = '48') {
  await page.goto('/new');
  await page.getByRole('radio', { name: 'On your own' }).click();
  await page.getByRole('button', { name: `Play ${puzzle} on your own` }).click();
  await expect(page).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  const code = page.url().split('/').pop()!;
  await page.getByRole('radio', { name: pieces }).click();
  await expect(page.getByRole('radio', { name: pieces })).toBeChecked();
  return code;
}
const bar = (page: Page) => page.getByRole('progressbar', { name: 'Pieces placed' }).first();

test.describe('Solo', () => {
  test('starts with no name, code, partner seat or Start anyway, and plays to the end', async ({ context }) => {
    test.setTimeout(120_000);
    await quietTable(context);
    const page = await context.newPage();
    await soloRoom(page);
    await expect(page.getByRole('dialog')).toHaveCount(0); // no name sheet
    await expect(page.getByText('On your own · 48 pieces')).toBeVisible();
    for (const gone of ['Room code', 'Players', 'Copy link']) await expect(page.getByText(gone, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Start anyway' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Start puzzle' }).click();
    await loosePieces(page).first().waitFor();
    for (const gone of ['Invite', 'Players and invite']) await expect(page.getByRole('button', { name: gone })).toHaveCount(0);
    await expect(page.getByText('React', { exact: true })).toHaveCount(0);
    await expect(page.getByText('Playing now')).toHaveCount(0);
    for (let i = 0; i < 8; i++) await placeOne(page);
    await page.reload();
    await expect(bar(page)).toHaveAttribute('aria-valuetext', '8 of 48 pieces placed');
    for (let i = 0; i < 40; i++) await placeOne(page);
    await expect(page.getByRole('heading', { name: 'You finished it' })).toBeVisible();
    await page.getByRole('button', { name: 'See the finish' }).click();
    await expect(page.getByText('Finished', { exact: true })).toBeVisible();
    await expect(page.getByText('Who placed what')).toHaveCount(0);
    // Play again stays Solo.
    await page.getByRole('button', { name: 'Play this one again' }).click();
    await expect(page).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
    await expect(page.getByText(/^On your own · /)).toBeVisible();
  });

  test('turns away someone with the link, even after the owner leaves the page', async ({ context }) => {
    await quietTable(context);
    const owner = await context.newPage();
    const code = await soloRoom(owner);
    await owner.close();
    const other = await context.newPage();
    await other.goto(`/r/${code}`);
    await giveName(other, 'Sam');
    await expect(other.getByRole('heading', { name: 'This puzzle is private' })).toBeVisible();
    await other.goto(`/r/${code}/play`);
    await expect(other.getByRole('heading', { name: 'This puzzle is private' })).toBeVisible();
  });

  test('the choice is remembered, and a picture on Home starts Solo too', async ({ context }) => {
    await quietTable(context);
    const page = await context.newPage();
    await page.goto('/new');
    await page.getByRole('radio', { name: 'On your own' }).click();
    await page.goto('/');
    await page.getByRole('button', { name: 'Play Lemon grove on your own' }).click();
    await expect(page.getByText(/^On your own · /)).toBeVisible();
    await page.goto('/new');
    await expect(page.getByRole('radio', { name: 'On your own' })).toBeChecked();
  });
});

test.describe('Duo', () => {
  test('is the default, and a host can start alone and invite later', async ({ context }) => {
    await quietTable(context);
    const tess = await context.newPage();
    const code = await hostRoom(tess);
    await tess.getByRole('button', { name: 'Start anyway' }).click();
    await loosePieces(tess).first().waitFor();
    await placeOne(tess);
    // The game is already on, so the link takes Sam straight to the table.
    const sam = await context.newPage();
    await sam.goto(`/r/${code}`);
    await giveName(sam, 'Sam');
    await expect(sam).toHaveURL(new RegExp(`/r/${code}/play$`));
    await expect(bar(sam)).toHaveAttribute('aria-valuetext', '1 of 48 pieces placed');
  });

  test('two people racing for the last seat: one gets it, the other is told the room is full', async ({ browser }) => {
    const ctx = await browser.newContext();
    await quietTable(ctx);
    const tess = await ctx.newPage();
    const code = await hostRoom(tess);
    const [sam, nia] = [await ctx.newPage(), await ctx.newPage()];
    for (const [p, n] of [[sam, 'Sam'], [nia, 'Nia']] as const) {
      await p.goto('/');
      await p.evaluate((n) => sessionStorage.setItem('interlock:name', n), n);
    }
    await Promise.all([sam.goto(`/r/${code}`), nia.goto(`/r/${code}`)]);
    const full = (p: Page) => p.getByRole('heading', { name: 'This room already has two players' });
    await expect.poll(async () => (await full(sam).count()) + (await full(nia).count())).toBe(1);
    await expect(tess.locator('.players .player-name').nth(1)).toHaveText(/^(Sam|Nia)$/);
    await ctx.close();
  });

  test('a regular Duo game still plays through', async ({ context }) => {
    test.setTimeout(120_000);
    const { tess, sam } = await startGame(context);
    for (let i = 0; i < 48; i++) await placeOne(i % 2 ? sam : tess);
    await sam.getByRole('button', { name: 'See the finish' }).click();
    await expect(sam.getByText('Finished together')).toBeVisible();
  });
});
