import { expect, test, type Page } from '@playwright/test';
import { deflateSync } from 'node:zlib';
import { expectPlaced, giveName, hostRoom, joinRoom, loosePieces, placeOne, quietTable, startGame } from './helpers';

/** A plain PNG of the given size, to upload as "your photo". */
function png(w: number, h: number): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const t = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(t));
    return Buffer.concat([len, t, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 3 + 1) + 1 + x * 3;
    rows[o] = (x * 255) / w; rows[o + 1] = (y * 255) / h; rows[o + 2] = 140;
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

async function upload(page: Page, name: string, w = 240, h = 180) {
  await page.getByRole('button', { name: 'Your photos' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Add your photo' }).click();
  await (await chooser).setFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png(w, h) });
  const sheet = page.getByRole('dialog', { name: 'Name this puzzle' });
  await sheet.getByLabel('Puzzle name').fill(name);
  await sheet.getByRole('button', { name: 'Start puzzle' }).click();
  return sheet;
}

async function solveAll(page: Page, total = 48) {
  for (let i = 0; i < total; i++) await placeOne(page);
}

test('a new player is asked for a name once, then remembered', async ({ context }) => {
  await quietTable(context);
  const page = await context.newPage();
  await hostRoom(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'New puzzle' }).click();
  await page.getByRole('button', { name: 'Start a room with Sunset ridge' }).click();
  await expect(page).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  await expect(page.getByRole('dialog', { name: /call you\?/ })).toHaveCount(0);
});

test("Home: a first-time player sees today's Daily, without its picture, and can play it", async ({ context }) => {
  await quietTable(context);
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Daily Challenge', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Play solo' }).click();
  await expect(page).toHaveURL(/\/r\/[A-Z0-9]{6}\/play$/);
  await expect(page.getByRole('heading', { name: /^Daily Challenge · \d+ [A-Z][a-z]{2}$/ })).toBeVisible();
});

test('Home: joining checks the code', async ({ context }) => {
  await quietTable(context);
  const page = await context.newPage();
  await page.goto('/');
  const field = page.getByPlaceholder('Room code');
  await field.fill('abc');
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByText('Room codes are 6 letters and numbers, like KQ7 4HM.')).toBeVisible();
  await field.fill('kq7 4hm');
  await page.getByRole('button', { name: 'Join' }).click();
  await giveName(page, 'Sam');
  await expect(page.getByRole('heading', { name: "There's no room KQ7 4HM" })).toBeVisible();
});

test('starting a puzzle you already have going offers to resume it', async ({ context }) => {
  await quietTable(context);
  const page = await context.newPage();
  const code = await hostRoom(page);
  await page.goto('/new');
  await page.getByRole('button', { name: 'Start a room with Night garden' }).click();
  const dialog = page.getByRole('dialog', { name: 'You already have Night garden in progress' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Resume' }).click();
  await expect(page).toHaveURL(new RegExp(`/r/${code}$`));
  // Or start a fresh one anyway.
  await page.goto('/new');
  await page.getByRole('button', { name: 'Start a room with Night garden' }).click();
  await page.getByRole('button', { name: 'Start a new one' }).click();
  await expect(page).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  expect(page.url()).not.toContain(code);
});

test('the guest browses puzzles from the Lobby and still follows the host to the board', async ({ context }) => {
  await quietTable(context);
  const tess = await context.newPage();
  const sam = await context.newPage();
  const code = await hostRoom(tess);
  await joinRoom(sam, code);
  await sam.getByRole('button', { name: 'View puzzles' }).click();
  await expect(sam).toHaveURL(new RegExp(`/r/${code}/puzzle$`));
  // Looking only: nothing to pick.
  await expect(sam.getByText('Sunset ridge')).toBeVisible();
  await expect(sam.getByRole('button', { name: /Sunset ridge/ })).toHaveCount(0);
  await tess.getByRole('button', { name: 'Start puzzle' }).click();
  await expect(sam).toHaveURL(new RegExp(`/r/${code}/play$`));
});

test('the host changes the puzzle and the guest sees it', async ({ context }) => {
  await quietTable(context);
  const tess = await context.newPage();
  const sam = await context.newPage();
  const code = await hostRoom(tess);
  await joinRoom(sam, code);
  await tess.getByRole('button', { name: 'Change puzzle' }).click();
  await tess.getByRole('button', { name: 'Use Sunset ridge for this room' }).click();
  await expect(tess).toHaveURL(new RegExp(`/r/${code}$`));
  await expect(sam.getByRole('heading', { name: 'Sunset ridge' })).toBeVisible();
  await tess.getByRole('radio', { name: '120' }).click();
  await expect(sam.getByRole('radio', { name: '120' })).toBeChecked();
});

test('your photo: crop, name, play; names must differ; in-use photos stay', async ({ context }) => {
  await quietTable(context);
  const page = await context.newPage();
  await page.goto('/');
  await giveNameFirst(page);
  await page.goto('/new');
  await upload(page, 'Beach day');
  await expect(page).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  await expect(page.getByRole('heading', { name: 'Beach day' })).toBeVisible();

  await page.goto('/new');
  const sheet = await upload(page, ' beach DAY ');
  await expect(sheet.getByRole('alert')).toContainText('You already have a photo called');
  await sheet.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'Delete Beach day' }).click();
  await page.getByRole('dialog', { name: 'Delete this photo?' }).getByRole('button', { name: 'Delete photo' }).click();
  const dialog = page.getByRole('dialog', { name: 'This photo is still in use' });
  await expect(dialog).toContainText('Beach day is still in a puzzle that isn\'t finished');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Open My puzzles' }).click();
  await expect(page).toHaveURL(/\/puzzles$/);
});

async function giveNameFirst(page: Page) {
  // The name sheet comes up with the first room; set it on the device instead.
  await page.evaluate(() => sessionStorage.setItem('interlock:name', 'Tess'));
}

test('finishing alone says so and offers to play again', async ({ context }) => {
  test.setTimeout(120_000);
  await quietTable(context);
  const page = await context.newPage();
  await hostRoom(page);
  await page.getByRole('button', { name: 'Start anyway' }).click();
  await loosePieces(page).first().waitFor();
  await solveAll(page);
  await page.getByRole('button', { name: 'See the finish' }).click();
  await expect(page.getByText('Finished', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play this one again' })).toBeVisible();
  await expect(page.getByText('Finished together')).toHaveCount(0);
});

test('rematch: both press it at once and land in the same new room', async ({ context }) => {
  test.setTimeout(150_000);
  const { tess, sam, code } = await startGame(context);
  for (let i = 0; i < 48; i++) await placeOne(i % 2 ? sam : tess);
  for (const p of [tess, sam]) await p.getByRole('button', { name: 'See the finish' }).click();
  await Promise.all([
    tess.getByRole('button', { name: /Rematch with Sam|Join the rematch/ }).click(),
    sam.getByRole('button', { name: /Rematch with Tess|Join the rematch/ }).click(),
  ]);
  await expect(tess).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  await expect(sam).toHaveURL(/\/r\/[A-Z0-9]{6}$/);
  expect(tess.url()).not.toContain(code);
  expect(sam.url()).toBe(tess.url());
});

test('My puzzles shows the game in progress for both, and Continue goes back to it', async ({ context }) => {
  const { tess, sam, code } = await startGame(context);
  for (let i = 0; i < 3; i++) await placeOne(tess);
  await expectPlaced(sam, 3, 48);
  await sam.goto('/puzzles');
  await expect(sam.getByText('3 of 48 pieces')).toBeVisible();
  await expect(sam.getByText('With Tess')).toBeVisible();
  await sam.getByRole('button', { name: 'Continue: Night garden' }).click();
  await expect(sam).toHaveURL(new RegExp(`/r/${code}/play$`));
  await expectPlaced(sam, 3, 48);
});

test('the host deletes a game from My puzzles and the partner at the table is told', async ({ context }) => {
  const { tess, sam } = await startGame(context);
  await tess.goto('/puzzles');
  await tess.getByRole('button', { name: 'Delete Night garden' }).click();
  await tess.getByRole('button', { name: 'Delete puzzle' }).click();
  await expect(tess.getByRole('heading', { name: 'No puzzles yet' })).toBeVisible();
  await expect(sam).toHaveURL(/\/$/);
  await expect(sam.getByText(/Tess deleted Night garden/)).toBeVisible();
});
