import type { TrainClass, TrainClassConfig } from "../shared";

/** Conventional (normal-train) fare levels per class; Surya charges SURYA_FARE_FACTOR of these. */
const CLASS_RATE_PER_KM: Record<TrainClass, number> = { "1A": 4.2, "2A": 2.5, "3A": 1.8, "3E": 1.6, SL: 0.65, CC: 1.5, EC: 3.0, "2S": 0.4 };
const CLASS_CAPACITY: Record<TrainClass, number> = { "1A": 18, "2A": 92, "3A": 256, "3E": 160, SL: 432, CC: 390, EC: 112, "2S": 600 };
const CLASS_MIN_FARE: Record<TrainClass, number> = { "1A": 1200, "2A": 700, "3A": 500, "3E": 450, SL: 150, CC: 350, EC: 700, "2S": 70 };

const round5 = (n: number) => Math.round(n / 5) * 5;

/** Surya fares are 20% cheaper than a normal train's for the same class and distance. */
export const SURYA_FARE_FACTOR = 0.8;

/** Each class with its full-route fare and seats, for a route of this length. */
export function classConfig(classes: TrainClass[], distanceKm: number): Partial<Record<TrainClass, TrainClassConfig>> {
  const out: Partial<Record<TrainClass, TrainClassConfig>> = {};
  for (const c of classes) {
    const conventional = Math.max(CLASS_MIN_FARE[c], CLASS_RATE_PER_KM[c] * distanceKm);
    out[c] = { fareRupees: round5(conventional * SURYA_FARE_FACTOR), capacity: CLASS_CAPACITY[c] };
  }
  return out;
}
