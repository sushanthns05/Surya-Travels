import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const DEFAULT_SUPABASE_URL = "https://dqzdgwbvqctqhguhdqsm.supabase.co";

let _client: SupabaseClient | null = null;

/**
 * No request to the database may wait for ever: transactions run one at a time (supabaseFirestore.ts), so a single
 * stalled request would hold up every booking behind it.
 */
export const DB_TIMEOUT_MS = 15_000;
export const fetchInTime = (ms = DB_TIMEOUT_MS): typeof fetch => (url, init) => {
  const limit = AbortSignal.timeout(ms);
  return fetch(url, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, limit]) : limit });
};

export function supabaseEnabled(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function normalizeSupabaseUrl(raw: string | undefined): string {
  const input = (raw ?? "").trim().replace(/\/+$/, "");
  if (!input) return DEFAULT_SUPABASE_URL;
  // Auto-convert dashboard URLs (https://supabase.com/dashboard/project/<ref>) to API URLs.
  const dashMatch = input.match(/supabase\.com\/dashboard\/project\/([a-z0-9]+)/i);
  if (dashMatch) {
    return `https://${dashMatch[1]}.supabase.co`;
  }
  return input;
}

/**
 * Server-side Supabase client (uses service role key — lives strictly on Render).
 * Returns null when SUPABASE_SERVICE_ROLE_KEY is not configured so callers can
 * fall back cleanly during rollout without crashing.
 */
export function supabase(): SupabaseClient | null {
  if (!supabaseEnabled()) return null;
  if (!_client) {
    const url = normalizeSupabaseUrl(process.env.SUPABASE_URL);
    _client = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchInTime() },
    });
  }
  return _client;
}

