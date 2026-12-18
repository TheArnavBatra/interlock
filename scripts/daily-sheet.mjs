// Saves the Daily contact sheet (dev-only /daily-sheet page) as images in docs/daily/.
// Needs the dev server running: npm run dev, then npm run daily:sheet [from] [n] [base-url].
import { chromium } from '@playwright/test';

const [from = '1', n = '30', base = 'http://localhost:5173'] = process.argv.slice(2);
const url = `${base}/daily-sheet?from=${from}&n=${n}`;
const browser = await chromium.launch();
for (const [name, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 375, height: 812 }]]) {
  const page = await browser.newPage({ viewport });
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  const file = `docs/daily/editions-${from}-${Number(from) + Number(n) - 1}-${name}.jpg`;
  await page.screenshot({ path: file, fullPage: true, type: 'jpeg', quality: 80 });
  console.log('saved', file);
  await page.close();
}
await browser.close();
