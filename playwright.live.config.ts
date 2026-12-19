import { defineConfig, devices } from '@playwright/test';

/**
 * Live checks: two real accounts against the running app with real Supabase
 * (`npm run dev` first). Separate from `npm run e2e`, which never leaves local mode.
 *   npm run live                     everything except Imagine (no AI calls)
 *   LIVE_IMAGINE=1 npm run live      also makes one real Imagine picture (one
 *                                    Cloudflare call, a few OpenAI moderation calls)
 *   LIVE_URL=https://… npm run live  against a deployment instead of localhost
 * Accounts come from .live-test-accounts.json (gitignored); see docs/deploy.md.
 * The checks add rooms, a photo and Daily results to those two accounts only.
 */
export default defineConfig({
  testDir: 'live',
  timeout: 240_000,
  expect: { timeout: 20_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: process.env.LIVE_URL ?? 'http://localhost:5173', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
