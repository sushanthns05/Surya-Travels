import { db } from "./firebase";

/**
 * Faster Express timetable switch, stored in appSettings/timetable: `expressRetimeFrom` is the first start date
 * that runs on the faster timetable, or null while it is switched off (Admin → Trains → Faster timetable).
 */
let cache: { at: number; value: string | null } | null = null;
const TTL_MS = 30_000;

export async function getRetimeFrom(): Promise<string | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    const snap = await db().collection("appSettings").doc("timetable").get();
    const v = snap.data()?.expressRetimeFrom;
    const value = typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
    cache = { at: Date.now(), value };
    return value;
  } catch {
    return cache?.value ?? null;
  }
}

export function setRetimeCache(value: string | null): void {
  cache = { at: Date.now(), value };
}
