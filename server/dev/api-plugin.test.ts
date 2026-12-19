import { describe, expect, it } from 'vitest';
import { isPrivatePath } from './api-plugin';

const root = '/work/Puzzle app';

describe('what the local dev server refuses to serve', () => {
  it.each([
    '/.env', '/.env.local', '/.env.example', '/.live-test-accounts.json', '/.git/config', '/.vercel/project.json',
    '/src/../.env.local', '/%2eenv', '/server/daily/env.ts', '/api/imagine.ts', '/live/live.spec.ts',
    '/supabase/migrations/0001_init.sql', '/daily-preview/2.jpg', '/tsconfig.json', '/package-lock.json',
    '/@fs/work/Puzzle%20app/.live-test-accounts.json', '/@fs/work/Puzzle%20app/server/daily/env.ts', '/x%00',
  ])('refuses %s', (p) => expect(isPrivatePath(p, root)).toBe(true));

  it.each([
    '/', '/src/main.tsx', '/src/net/supabase.ts', '/@vite/client', '/node_modules/.vite/deps/react.js',
    '/@fs/work/Puzzle%20app/node_modules/.vite/deps/react.js', '/favicon.svg',
  ])('serves %s', (p) => expect(isPrivatePath(p, root)).toBe(false));
});
