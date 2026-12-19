import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { apiPlugin } from './server/dev/api-plugin';

export default defineConfig({
  // apiPlugin: the api/ handlers on the dev and preview servers (server/dev/api-plugin.ts).
  plugins: [react(), apiPlugin()],
  // This computer only; never the local network.
  server: { host: 'localhost', port: 5173, strictPort: true },
  preview: { host: 'localhost', port: 4173, strictPort: true },
  // No source maps in the built app (nothing secret is in it, but no need to ship them).
  build: { sourcemap: false },
  test: {
    // Unit, backend, server and screen tests. The two-player browser runs in e2e/ use Playwright.
    include: ['src/**/*.test.{ts,tsx}', 'server/**/*.test.ts', 'scripts/**/*.test.ts'],
    setupFiles: ['src/test/setup.ts'],
    // Tests always run in local mode, whatever .env says.
    env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' },
  },
});
