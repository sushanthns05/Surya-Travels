import type { Train, TrainStop } from "./types";
import { addDays, minutesToTime, timeToMinutes } from "./time";
import { isGhatSection, naturalRunMs } from "./tracking";

/**
 * Faster Express timetable: from a chosen start date, Express, Superfast and Night Express trains are timed to
 * Surya's line speed. Each section takes the time a train needs at line speed (175+ km/h, slower on ghats),
 * plus 5–10 minutes of margin, never more than the old timetable gave it. Origin departures and halt lengths
 * stay as they were, so only times further down the route move earlier.
 */
export const RETIMED_TRAIN_TYPES = new Set(["Express", "Superfast", "Night Express"]);
/** The start date the faster timetable was planned for. */
export const EXPRESS_RETIME_DATE = "2026-12-24";

export const isRetimedType = (train: Pick<Train, "type">) => RETIMED_TRAIN_TYPES.has(train.type);

/** 5–10 minutes, fixed for a train and station so the timetable never changes from one call to the next. */
export function retimeMargin(trainNumber: string, code: string): number {
  let h = 2166136261;
  for (const ch of `${trainNumber}|${code}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return 5 + ((h >>> 0) % 6);
}

const absMinutes = (time: string, day: number) => timeToMinutes(time) + day * 1440;

const cache = new WeakMap<TrainStop[], TrainStop[]>();

/** The train's stops on the faster timetable (same stations and distances, earlier times). */
export function retimedStops(train: Pick<Train, "number" | "stops">): TrainStop[] {
  const hit = cache.get(train.stops);
  if (hit) return hit;
  const src = train.stops;
  const out: TrainStop[] = [];
  // Old absolute times (minutes from 00:00 on the start date), with midnight rollovers worked out in order.
  let last = -Infinity;
  const oldAbs = src.map((s) => {
    const at = (t: string | null) => {
      if (t === null) return null;
      let m = absMinutes(t, s.dayOffset);
      while (m < last) m += 1440;
      last = m;
      return m;
    };
    return { arr: at(s.arrival), dep: at(s.departure) };
  });
  let prevDep: number | null = null;
  for (let k = 0; k < src.length; k++) {
    const s = src[k]!;
    const o = oldAbs[k]!;
    if (k === 0 || prevDep === null || o.arr === null) {
      out.push({ ...s });
      prevDep = o.dep;
      continue;
    }
    const prev = src[k - 1]!;
    const oldPrevDep = oldAbs[k - 1]!.dep ?? prevDep;
    const oldRun = o.arr - oldPrevDep;
    const span = s.distanceKm - prev.distanceKm;
    const fast = Math.ceil(naturalRunMs(Math.max(0, span), false, isGhatSection(prev.code, s.code)) / 60_000) + retimeMargin(train.number, s.code);
    const run = Math.max(1, Math.min(oldRun, fast));
    const arr: number = prevDep + run;
    const dwell = o.dep === null ? null : o.dep - o.arr;
    const dep: number | null = dwell === null ? null : arr + dwell;
    out.push({
      ...s,
      arrival: minutesToTime(((arr % 1440) + 1440) % 1440),
      departure: dep === null ? null : minutesToTime(((dep % 1440) + 1440) % 1440),
      dayOffset: Math.floor(arr / 1440),
    });
    prevDep = dep;
  }
  cache.set(src, out);
  return out;
}

/**
 * The train as it runs on the trip starting `startDate`. `retimeFrom` is the first start date on the faster
 * timetable (null while the faster timetable is switched off).
 */
export function trainOn<T extends Train>(train: T, startDate: string, retimeFrom: string | null): T {
  if (!retimeFrom || startDate < retimeFrom || !isRetimedType(train)) return train;
  return { ...train, stops: retimedStops(train) };
}

/**
 * The train for a passenger boarding at `boardCode` on `journeyDate` (the date at the boarding station).
 * The trip is on the faster timetable when, on that timetable, it starts on or after `retimeFrom`.
 */
export function trainForJourney<T extends Train>(train: T, boardCode: string, journeyDate: string, retimeFrom: string | null): T {
  if (!retimeFrom || !isRetimedType(train)) return train;
  const fast = retimedStops(train);
  const board = fast.find((s) => s.code === boardCode);
  if (!board) return train;
  return addDays(journeyDate, -board.dayOffset) >= retimeFrom ? { ...train, stops: fast } : train;
}
