-- Surya Travels — Option A: Tracking & Public Catalogue Schema for Supabase (Postgres)
-- Project: dqzdgwbvqctqhguhdqsm (https://dqzdgwbvqctqhguhdqsm.supabase.co)
-- Run this once in Supabase Dashboard → SQL Editor → New query.

-- 1. Public Catalogue: Trains
create table if not exists public.trains (
  id text primary key,
  number text not null unique,
  name text not null,
  type text not null default 'Express',
  running_days integer[] not null default '{0,1,2,3,4,5,6}',
  stops jsonb not null default '[]'::jsonb,
  station_codes text[] not null default '{}',
  classes jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  is_demo boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists idx_trains_number on public.trains (number);
create index if not exists idx_trains_active on public.trains (active);

-- 2. Public Catalogue: Buses
create table if not exists public.buses (
  id text primary key,
  fleet_no text not null unique,
  name text not null,
  operator_id text,
  from_city_id text not null,
  to_city_id text not null,
  departure_time text not null,
  arrival_time text,
  boarding_points jsonb not null default '[]'::jsonb,
  dropping_points jsonb not null default '[]'::jsonb,
  running_days integer[] not null default '{0,1,2,3,4,5,6}',
  active boolean not null default true,
  is_demo boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists idx_buses_route on public.buses (from_city_id, to_city_id);
create index if not exists idx_buses_active on public.buses (active);

-- 3. Live Bus Tracking (latest position per bus_id + trip_id)
create table if not exists public.bus_tracking (
  id text primary key, -- "${busId}_${tripId}"
  bus_id text not null,
  trip_id text not null,
  driver_id text,
  latitude double precision,
  longitude double precision,
  speed double precision,
  heading double precision,
  accuracy double precision,
  last_updated_at bigint not null,
  tracking_status text not null default 'OFFLINE',
  source text not null default 'DRIVER_GPS',
  data_mode text not null default 'LIVE',
  updated_at timestamptz not null default now()
);
create index if not exists idx_bus_tracking_bus_trip on public.bus_tracking (bus_id, trip_id);
create index if not exists idx_bus_tracking_status on public.bus_tracking (tracking_status);

-- 4. Bus Tracking History (append-only GPS breadcrumbs)
create table if not exists public.bus_tracking_history (
  id bigserial primary key,
  bus_id text not null,
  trip_id text not null,
  driver_id text,
  latitude double precision not null,
  longitude double precision not null,
  speed double precision,
  heading double precision,
  accuracy double precision,
  last_updated_at bigint not null,
  source text not null default 'DRIVER_GPS',
  data_mode text not null default 'LIVE',
  recorded_at timestamptz not null default now()
);
create index if not exists idx_bus_tracking_history_trip on public.bus_tracking_history (trip_id, last_updated_at desc);

-- 5. Tracking Sessions (driver assignment & lifecycle)
create table if not exists public.tracking_sessions (
  id text primary key, -- "${busId}_${tripId}"
  bus_id text not null,
  trip_id text not null,
  driver_id text not null,
  status text not null default 'ACTIVE',
  data_mode text not null default 'LIVE',
  started_at bigint,
  ended_at bigint,
  updated_at timestamptz not null default now()
);

-- 6. Shareable Tracking Subscriptions (revocable tokens)
create table if not exists public.tracking_subscriptions (
  token text primary key,
  bus_id text not null,
  trip_id text not null,
  created_by text not null,
  created_at bigint not null,
  expires_at bigint not null,
  revoked boolean not null default false,
  revoked_at bigint
);
create index if not exists idx_tracking_subs_trip on public.tracking_subscriptions (bus_id, trip_id) where revoked = false;

-- ───────── Row-Level Security (RLS) ─────────
-- Render uses SUPABASE_SERVICE_ROLE_KEY (bypasses RLS after doing Firebase Auth/RBAC verification).
-- Public/anon clients may ONLY read non-sensitive catalogue and latest bus positions.
alter table public.trains enable row level security;
alter table public.buses enable row level security;
alter table public.bus_tracking enable row level security;
alter table public.bus_tracking_history enable row level security;
alter table public.tracking_sessions enable row level security;
alter table public.tracking_subscriptions enable row level security;

drop policy if exists "Public read trains" on public.trains;
create policy "Public read trains" on public.trains for select using (active = true);

drop policy if exists "Public read buses" on public.buses;
create policy "Public read buses" on public.buses for select using (active = true);

drop policy if exists "Public read active bus tracking" on public.bus_tracking;
create policy "Public read active bus tracking" on public.bus_tracking for select using (true);

