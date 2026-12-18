import { defineConfig, devices } from '@playwright/test';

/**
 * Two-player runs in a real browser, in local mode: two tabs of one browser are
 * two players (see CLAUDE.md, Testing). Run with `npm run e2e`.
 */
const PORT = 5175;

export default defineConfig({
  testDir: 'e2e',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // Local mode: no Supabase keys.
    command: `npx vite --port ${PORT} --strictPort`,
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' },
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
  },
});
