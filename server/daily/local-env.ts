import { existsSync } from 'node:fs';

/**
 * For the scripts on your computer: read .env.local, then .env (never committed),
 * without overriding variables already set. SUPABASE_URL falls back to the app's
 * VITE_SUPABASE_URL, which is public anyway; the service role key never does.
 */
export function loadLocalEnv(): Record<string, string | undefined> {
  for (const f of ['.env.local', '.env']) if (existsSync(f)) process.loadEnvFile(f);
  if (!process.env.SUPABASE_URL && process.env.VITE_SUPABASE_URL) process.env.SUPABASE_URL = process.env.VITE_SUPABASE_URL;
  return process.env;
}
