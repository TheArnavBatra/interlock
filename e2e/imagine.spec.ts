import { expect, test, type Page } from '@playwright/test';
import { giveName, loosePieces, placeOne, quietTable } from './helpers';

/**
 * Imagine in local mode: the stand-in maker, never Cloudflare or OpenAI. Each
 * test forces outcomes through 'interlock:local:imagine-fake'.
 */
const SCENE = 'A lighthouse on a rocky island at sunset, with seagulls and fishing boats.';
const bar = (page: Page) => page.getByRole('progressbar', { name: 'Pieces placed' }).first();

async function openImagine(page: Page, mode: 'With someone' | 'On your own') {
  await page.goto('/new');
  await page.getByRole('radio', { name: mode }).click();
  await page.getByRole('button', { name: 'Imagine a picture' }).click();
  await expect(page.getByText('2 pictures left today')).toBeVisible();
}
async function makePicture(page: Page, scene = SCENE) {
  await page.getByRole('textbox', { name: 'Your scene' }).fill(scene);
  await page.getByRole('button', { name: /Generate picture|Make another/ }).click();
}
const forceNext = (page: Page, next: string) =>
  page.evaluate((n) => localStorage.setItem('interlock:local:imagine-fake', JSON.stringify({ next: n, delayMs: 200 })), next);
const jobCount = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('interlock:local:imagine') ?? '{"jobs":[]}').jobs.length as number);

test.describe('Imagine', () => {
  test('describe, approve, play solo, resume and finish; then a Duo room from the same picture makes nothing new', async ({ context }) => {
    test.setTimeout(150_000);
    await quietTable(context);
    const tess = await context.newPage();
    await openImagine(tess, 'On your own');
    await expect(tess.getByText(/Local mode: pictures are stand-ins/)).toBeVisible();
    await makePicture(tess);
    await expect(tess.getByRole('heading', { name: 'Your picture' })).toBeFocused();
    await expect(tess.getByText('Test picture')).toBeVisible();
    await expect(tess.getByText('1 picture left today')).toBeVisible();
    await tess.getByRole('textbox', { name: 'Name' }).fill('Lighthouse');
    await tess.getByRole('radio', { name: '48' }).click();
    await tess.getByRole('button', { name: 'Save and play' }).click();

    await expect(tess).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
    await expect(tess.getByRole('heading', { name: 'Lighthouse' })).toBeVisible();
    await expect(tess.getByText('On your own · 48 pieces')).toBeVisible();
    await tess.getByRole('button', { name: 'Start puzzle' }).click();
    await loosePieces(tess).first().waitFor();
    for (let i = 0; i < 6; i++) await placeOne(tess);
    await tess.reload();
    await expect(bar(tess)).toHaveAttribute('aria-valuetext', '6 of 48 pieces placed');
    for (let i = 0; i < 42; i++) await placeOne(tess);
    await expect(tess.getByRole('heading', { name: 'You finished it' })).toBeVisible();
    await tess.getByRole('button', { name: 'See the finish' }).click();
    await expect(tess.getByText('Finished', { exact: true })).toBeVisible();
    expect(await jobCount(tess)).toBe(1);

    // Duo from the saved picture, with Sam invited: no new picture is made.
    await tess.goto('/new');
    await tess.getByRole('radio', { name: 'With someone' }).click();
    await tess.getByRole('button', { name: 'Imagined' }).click();
    await tess.getByRole('button', { name: 'Start a room with Lighthouse' }).click();
    await giveName(tess, 'Tess');
    await expect(tess).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
    const code = tess.url().split('/').pop()!;
    const sam = await context.newPage();
    await sam.goto(`/r/${code}`);
    await giveName(sam, 'Sam');
    await expect(sam.getByRole('heading', { name: 'Lighthouse' })).toBeVisible();
    await tess.getByRole('radio', { name: '48' }).click();
    await tess.getByRole('button', { name: 'Start puzzle' }).click();
    await loosePieces(sam).first().waitFor();
    expect(await jobCount(tess)).toBe(1);
  });

  test('a refused description or picture keeps the text and costs no picture; two shown pictures end the day', async ({ context }) => {
    await quietTable(context);
    const page = await context.newPage();
    await openImagine(page, 'With someone');

    await forceNext(page, 'prompt_refused');
    await makePicture(page);
    await expect(page.locator('.imagine-message')).toContainText("can't make a picture from that description");
    await expect(page.getByRole('textbox', { name: 'Your scene' })).toHaveValue(SCENE);
    await expect(page.getByText('2 pictures left today')).toBeVisible();

    await forceNext(page, 'output_refused');
    await makePicture(page);
    await expect(page.locator('.imagine-message')).toHaveText(
      "That picture didn't pass our safety check. Your picture allowance hasn't been reduced. Try describing something different.Try an example");
    await expect(page.getByText('2 pictures left today')).toBeVisible();
    await expect(page.getByText(/4 of 5 tries left today/)).toBeVisible();

    await forceNext(page, 'capacity');
    await makePicture(page);
    await expect(page.locator('.imagine-message')).toContainText('made all the pictures it can today');
    await expect(page.getByText('2 pictures left today')).toBeVisible();

    await makePicture(page);
    await expect(page.getByRole('heading', { name: 'Your picture' })).toBeVisible();
    await expect(page.getByText('1 picture left today')).toBeVisible();
    // Making another counts as the second picture; discarding the first gives nothing back.
    await page.getByRole('button', { name: 'Make another (1 left)' }).click();
    await expect(page.getByText('0 pictures left today')).toBeVisible();
    await expect(page.getByRole('button', { name: /Make another/ })).toBeDisabled();

    // A reload keeps the preview and the count, and makes nothing.
    await page.reload();
    await page.getByRole('button', { name: 'Imagine a picture' }).click();
    await expect(page.getByRole('heading', { name: 'Your picture' })).toBeVisible();
    await expect(page.getByText('0 pictures left today')).toBeVisible();
    expect(await jobCount(page)).toBe(3); // refused descriptions and 'out of pictures' make no job
  });

  test('a 429 from Cloudflare pauses new pictures and says so; it costs a try, not a picture', async ({ context }) => {
    await quietTable(context);
    const page = await context.newPage();
    await openImagine(page, 'With someone');
    await forceNext(page, 'paused');
    await makePicture(page);
    await expect(page.locator('.imagine-message')).toContainText('Imagine is taking a short break');
    await expect(page.getByText('2 pictures left today')).toBeVisible();
    await expect(page.getByText(/4 of 5 tries left today/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Generate picture' })).toBeDisabled();
    await expect(page.getByRole('textbox', { name: 'Your scene' })).toHaveValue(SCENE);
  });

  test('five tries a day, then the safety limit with its reset time; a reload or new tab of the same player keeps it', async ({ context }) => {
    await quietTable(context);
    const page = await context.newPage();
    await openImagine(page, 'On your own');
    for (let i = 0; i < 5; i++) {
      await forceNext(page, ['output_refused', 'failed', 'unusable', 'check_failed', 'output_refused'][i]);
      await makePicture(page);
      await expect(page.getByText(new RegExp(`${4 - i} of 5 tries left today`))).toBeVisible();
    }
    await expect(page.getByText('2 pictures left today')).toBeVisible();
    const limit = page.getByText(/You've reached today's limit of 5 tries, which keeps Imagine free to run\. It resets (at|tomorrow at) /);
    await expect(limit.first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Generate picture' })).toBeDisabled();
    await page.reload();
    await page.getByRole('button', { name: 'Imagine a picture' }).click();
    await expect(limit.first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Generate picture' })).toBeDisabled();
    expect(await jobCount(page)).toBe(5);
  });

  test("one player can't load or save another player's preview", async ({ context }) => {
    await quietTable(context);
    const tess = await context.newPage();
    await openImagine(tess, 'With someone');
    await makePicture(tess);
    await expect(tess.getByRole('heading', { name: 'Your picture' })).toBeVisible();
    const job = await tess.evaluate(() => JSON.parse(localStorage.getItem('interlock:local:imagine')!).jobs[0].id as string);

    const sam = await context.newPage(); // another tab is another player
    await sam.goto('/new');
    const result = await sam.evaluate(async (id) => {
      const path = '/src/net/index.ts'; // served by the dev server, not resolved by TypeScript
      const { backend } = await import(/* @vite-ignore */ path);
      const load = await backend.imaginePreviewUrl(`interlock:local:imagine-preview:${id}`).then(() => 'loaded', (e: Error) => e.message) as string;
      const save = await backend.imagineSave(id, 'Mine now');
      return { load, save: save.state };
    }, job);
    expect(result).toEqual({ load: 'not_yours', save: 'error' });
    await sam.getByRole('button', { name: 'Imagine a picture' }).click();
    await expect(sam.getByText('2 pictures left today')).toBeVisible();
    await expect(sam.getByRole('heading', { name: 'Your picture' })).toHaveCount(0);
  });

  test('the day\'s pictures and tries come back at midnight UTC', async ({ context }) => {
    await quietTable(context);
    const page = await context.newPage();
    await page.clock.install({ time: new Date('2027-02-10T23:58:00Z') });
    await openImagine(page, 'With someone');
    await makePicture(page);
    await expect(page.getByText('1 picture left today')).toBeVisible();
    await page.clock.setSystemTime(new Date('2027-02-11T00:00:30Z'));
    await page.reload();
    await page.getByRole('button', { name: 'Imagine a picture' }).click();
    await expect(page.getByText('2 pictures left today')).toBeVisible();
  });

  test('fits a phone and the guest browsing Change puzzle cannot make pictures', async ({ context }) => {
    await quietTable(context);
    const page = await context.newPage();
    await page.setViewportSize({ width: 375, height: 812 });
    await openImagine(page, 'With someone');
    await makePicture(page);
    await expect(page.getByRole('heading', { name: 'Your picture' })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

    await page.getByRole('button', { name: 'Save and start a room' }).click();
    await giveName(page, 'Tess');
    await expect(page).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
    const code = page.url().split('/').pop()!;
    const sam = await context.newPage();
    await sam.goto(`/r/${code}`);
    await giveName(sam, 'Sam');
    await sam.getByRole('button', { name: 'View puzzles' }).click();
    await expect(sam.getByRole('button', { name: 'Imagined' })).toBeVisible();
    await expect(sam.getByRole('button', { name: 'Imagine a picture' })).toHaveCount(0);
  });
});
