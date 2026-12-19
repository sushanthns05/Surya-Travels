import { supabase } from "../lib/supabase";
import type { BusTrackingStatus } from "./types";

export interface TrackingRow {
  id: string;
  bus_id: string;
  trip_id: string;
  driver_id: string | null;
  latitude: number | null;
  longitude: number | null;
  speed: number | null;
  heading: number | null;
  accuracy: number | null;
  last_updated_at: number;
  tracking_status: BusTrackingStatus;
  source: "DRIVER_GPS" | "GPS_DEVICE" | "PROVIDER_API";
  data_mode: "LIVE" | "DEMO";
}

export async function upsertBusTrackingRow(row: TrackingRow): Promise<boolean> {
  const sb = supabase();
  if (!sb) return false;
  const { error } = await sb.from("bus_tracking").upsert(row, { onConflict: "id" });
  if (error) {
    console.error("[supabase] upsertBusTrackingRow failed:", error.message);
    return false;
  }
  return true;
}

export async function insertBusTrackingHistoryRow(row: Omit<TrackingRow, "id" | "tracking_status">): Promise<boolean> {
  const sb = supabase();
  if (!sb) return false;
  const { error } = await sb.from("bus_tracking_history").insert(row);
  if (error) {
    console.error("[supabase] insertBusTrackingHistoryRow failed:", error.message);
    return false;
  }
  return true;
}

export async function getBusTrackingRow(busId: string, tripId: string): Promise<TrackingRow | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from("bus_tracking")
    .select("*")
    .eq("id", `${busId}_${tripId}`)
    .maybeSingle();
  if (error || !data) return null;
  return data as TrackingRow;
}

export async function getTripHistoryRows(tripId: string, limitCount = 100): Promise<TrackingRow[] | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from("bus_tracking_history")
    .select("*")
    .eq("trip_id", tripId)
    .order("last_updated_at", { ascending: false })
    .limit(limitCount);
  if (error) return null;
  return (data ?? []) as TrackingRow[];
}

export async function upsertTrackingSessionRow(row: {
  id: string;
  bus_id: string;
  trip_id: string;
  driver_id: string;
  status: string;
  data_mode: string;
  started_at?: number;
  ended_at?: number;
}): Promise<boolean> {
  const sb = supabase();
  if (!sb) return false;
  const { error } = await sb.from("tracking_sessions").upsert(row, { onConflict: "id" });
  if (error) {
    console.error("[supabase] upsertTrackingSessionRow failed:", error.message);
    return false;
  }
  return true;
}

export async function getAllBusTrackingRows(limitCount = 100): Promise<TrackingRow[] | null> {
  const sb = supabase();
  if (!sb) return null;
  const { data, error } = await sb.from("bus_tracking").select("*").limit(limitCount);
  if (error) return null;
  return (data ?? []) as TrackingRow[];
}

export async function createShareTokenRow(row: {
  token: string;
  bus_id: string;
  trip_id: string;
  created_by: string;
  created_at: number;
  expires_at: number;
  revoked: boolean;
}): Promise<boolean> {
  const sb = supabase();
  if (!sb) return false;
  const { error } = await sb.from("tracking_subscriptions").insert(row);
  if (error) {
    console.error("[supabase] createShareTokenRow failed:", error.message);
    return false;
  }
  return true;
}

export async function getShareTokenRow(token: string) {
  const sb = supabase();
  if (!sb) return null;
  const { data, error } = await sb.from("tracking_subscriptions").select("*").eq("token", token).maybeSingle();
  if (error || !data) return null;
  return data as {
    token: string;
    bus_id: string;
    trip_id: string;
    created_by: string;
    expires_at: number;
    revoked: boolean;
  };
}

