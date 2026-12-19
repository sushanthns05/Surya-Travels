-- Surya Travels — Full Supabase Backend Store (replaces Firestore quota dependency)
-- Project: dqzdgwbvqctqhguhdqsm (https://dqzdgwbvqctqhguhdqsm.supabase.co)
-- Run this ONCE in Supabase Dashboard → SQL Editor → New query.

create table if not exists public.app_documents (
  collection text not null,
  id text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (collection, id)
);

create index if not exists idx_app_documents_collection on public.app_documents (collection);
create index if not exists idx_app_documents_data_gin on public.app_documents using gin (data);

-- Row-Level Security: Only Render backend (SUPABASE_SERVICE_ROLE_KEY / sb_secret_...) accesses app_documents directly.
alter table public.app_documents enable row level security;

