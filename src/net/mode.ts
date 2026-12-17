export const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
export const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
/** No keys yet → tabs in this browser play together over BroadcastChannel. */
export const isLocalMode = !(SUPABASE_URL && SUPABASE_ANON_KEY);
