import { isLocalMode } from './mode';
import { localBackend } from './local';
import { supabaseBackend } from './supabase';
import type { Backend } from './types';

export const backend: Backend = isLocalMode ? localBackend : supabaseBackend;
export { isLocalMode };
export * from './types';
