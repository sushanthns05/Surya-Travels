/**
 * Tatkal quota rules for Surya Travels train inventory (modelled on the published Indian Railways scheme).
 * Opening times, the passenger limit and the flat ₹75 charge are enforced on the server against IST time.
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

/** Surya Tatkal charge: a flat ₹75 per chargeable passenger in every Tatkal class. */
export const TATKAL_CHARGE_RUPEES = 75;

export const isTatkalClass = (cls: TrainClass) => TATKAL_CLASSES.includes(cls);

/** Tatkal charge per chargeable passenger, in paise (flat ₹75; none in classes without Tatkal). */
export function tatkalChargePaise(cls: TrainClass, _basePaise = 0): number {
  return isTatkalClass(cls) ? TATKAL_CHARGE_RUPEES * 100 : 0;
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
