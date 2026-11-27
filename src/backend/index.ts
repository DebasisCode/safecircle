import type { Backend } from './Backend';
import { LocalBackend } from './localBackend';
import { SupabaseBackend } from './supabaseBackend';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

/** Uses Supabase when credentials are configured in .env, otherwise the offline demo backend. */
export const backend: Backend = url && key ? new SupabaseBackend(url, key) : new LocalBackend();
