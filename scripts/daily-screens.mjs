// Screenshots of the Daily screens for review, into docs/daily/screens/. Needs a
// local-mode dev server: npx vite --port 5174 with the Supabase variables empty.
import { chromium } from '@playwright/test';

const base = process.argv[2] ?? 'http://localhost:5174';
const browser = await chromium.launch();
const shot = (page, name) => page.screenshot({ path: `docs/daily/screens/${name}.jpg`, type: 'jpeg', quality: 80 });

for (const [size, viewport] of [['desktop', { width: 1280, height: 860 }], ['phone', { width: 375, height: 812 }]]) {
  const context = await browser.newContext({ viewport, isMobile: size === 'phone', hasTouch: size === 'phone' });
  await context.addInitScript(() => localStorage.setItem('interlock:settings', JSON.stringify({ sound: false, reduceMotion: true })));
  const page = await context.newPage();
  await page.goto(base + '/');
  await page.getByRole('button', { name: 'Play solo' }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  await shot(page, `home-today-${size}`);
  await page.goto(base + '/daily');
  await page.getByRole('button', { name: 'Play solo' }).waitFor();
  await shot(page, `daily-before-${size}`);
  await page.getByRole('button', { name: 'Play solo' }).click();
  await page.locator('g.piece[data-idx]').first().waitFor();
  for (let i = 0; i < 5; i++) { await page.locator('g.piece[data-idx]').first().focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(80); }
  if (size === 'desktop') { await page.getByRole('button', { name: 'Hint' }).click(); await page.waitForTimeout(500); }
  await shot(page, `board-${size}`);
  while (await page.locator('g.piece[data-idx]').count()) { await page.locator('g.piece[data-idx]').first().focus(); await page.keyboard.press('Enter'); await page.waitForTimeout(60); }
  await page.getByRole('button', { name: 'See your result' }).click();
  await page.getByText('Share result').waitFor();
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));
  await shot(page, `result-${size}`);
  await page.screenshot({ path: `docs/daily/screens/result-${size}-full.jpg`, type: 'jpeg', quality: 80, fullPage: true });
  await context.close();
}
// The together lobby: clue, no picture.
const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
await context.addInitScript(() => { localStorage.setItem('interlock:settings', JSON.stringify({ sound: false, reduceMotion: true })); sessionStorage.setItem('interlock:name', 'Jay'); });
const page = await context.newPage();
await page.goto(base + '/daily');
await page.getByRole('button', { name: 'Play together' }).click();
await page.getByText('Room code').waitFor();
await shot(page, 'lobby-together-desktop');
await browser.close();
console.log('saved docs/daily/screens');
