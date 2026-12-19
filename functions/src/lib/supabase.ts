import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const DEFAULT_SUPABASE_URL = "https://dqzdgwbvqctqhguhdqsm.supabase.co";

let _client: SupabaseClient | null = null;

export function supabaseEnabled(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

/**
 * Server-side Supabase client (uses service role key — lives strictly on Render).
 * Returns null when SUPABASE_SERVICE_ROLE_KEY is not configured so callers can
 * fall back cleanly during rollout without crashing.
 */
export function supabase(): SupabaseClient | null {
  if (!supabaseEnabled()) return null;
  if (!_client) {
    const url = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
    _client = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return _client;
}

