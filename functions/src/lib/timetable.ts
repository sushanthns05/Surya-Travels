import { db } from "./firebase";
import { useRealTimetable } from "../catalog/realTimetable";

/**
 * Faster Express timetable switch, stored in appSettings/timetable: `expressRetimeFrom` is the first start date
 * that runs on the faster timetable, or null while it is switched off (Admin → Trains → Faster timetable).
 */
let cache: { at: number; value: string | null } | null = null;
const TTL_MS = 30_000;

/** When the timetable on real track distances started (`realFrom` in the same document), or null before that. */
let realFrom: number | null = null;
/** As last read by getRetimeFrom, which every user of train times calls first. */
export const getRealFrom = () => realFrom;
export function setRealFromCache(value: number | null): void {
  realFrom = value;
  useRealTimetable(value);
}

export async function getRetimeFrom(): Promise<string | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  try {
    const snap = await db().collection("appSettings").doc("timetable").get();
    const r = snap.data()?.realFrom;
    setRealFromCache(typeof r === "number" ? r : null);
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
