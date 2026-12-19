/**
 * Tatkal quota rules for Surya Travels train inventory (modelled on the published Indian Railways scheme).
 * For demo trains the Tatkal inventory is SIMULATED, but the opening times and charges are real rules
 * enforced on the server against the current IST time.
 */
import { addDays, istToEpoch } from "./time";
import type { TrainClass } from "./types";

export type Quota = "GN" | "TQ";
export const QUOTAS: readonly Quota[] = ["GN", "TQ"] as const;
export const QUOTA_NAMES: Record<Quota, string> = { GN: "General", TQ: "Tatkal" };

/** Tatkal is not offered in First AC. */
export const TATKAL_CLASSES: readonly TrainClass[] = ["2A", "3A", "3E", "SL", "CC", "EC", "2S"] as const;
export const AC_CLASSES: readonly TrainClass[] = ["1A", "2A", "3A", "3E", "CC", "EC"] as const;

export const TATKAL_MAX_PASSENGERS = 4;
export const TATKAL_WL_QUOTA = 20;

/** Tatkal charge: a percentage of the base fare, clamped to a per-class minimum and maximum (rupees). */
const TATKAL_RULES: Partial<Record<TrainClass, { pct: number; min: number; max: number }>> = {
  "2S": { pct: 10, min: 10, max: 15 },
  SL: { pct: 30, min: 100, max: 200 },
  CC: { pct: 30, min: 125, max: 225 },
  "3E": { pct: 30, min: 300, max: 400 },
  "3A": { pct: 30, min: 300, max: 400 },
  "2A": { pct: 30, min: 400, max: 500 },
  EC: { pct: 30, min: 400, max: 500 },
};

export const isTatkalClass = (cls: TrainClass) => TATKAL_CLASSES.includes(cls);

/** Tatkal charge per chargeable passenger, in paise, for a given per-passenger base fare in paise. */
export function tatkalChargePaise(cls: TrainClass, basePaise: number): number {
  const r = TATKAL_RULES[cls];
  if (!r) return 0;
  const rupees = Math.min(r.max, Math.max(r.min, Math.round(((basePaise / 100) * r.pct) / 100)));
  return rupees * 100;
}

/**
 * Tatkal booking opens one day before the journey date at the train's originating station:
 * 10:00 IST for AC classes and 11:00 IST for non-AC classes.
 */
export function tatkalOpensAt(startDate: string, cls: TrainClass): number {
  return istToEpoch(addDays(startDate, -1), AC_CLASSES.includes(cls) ? "10:00" : "11:00");
}

/** Seats set aside for Tatkal in a class (about 10% of capacity). */
export function tatkalCapacity(capacity: number): number {
  return Math.max(4, Math.round(capacity * 0.1));
}
