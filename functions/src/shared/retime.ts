import type { Train, TrainStop } from "./types";
import { addDays, istToEpoch, minutesToTime, timeToMinutes } from "./time";
import { isGhatSection, timetableRunMs } from "./tracking";

/**
 * Faster Express timetable: from a chosen start date, Express, Superfast and Night Express trains are timed to
 * Surya's line speed. Each section takes the time a train needs at line speed (175+ km/h, slower on ghats),
 * plus 5–10 minutes of margin, never more than the old timetable gave it. Origin departures and halt lengths
 * stay as they were, so only times further down the route move earlier.
 */
export const RETIMED_TRAIN_TYPES = new Set(["Express", "Superfast", "Night Express"]);
/** The start date the faster timetable was planned for. */
export const EXPRESS_RETIME_DATE = "2026-12-24";

/** Start of the route id of a train on the list of 26 December 2026 (catalog/trainList.ts), whose times are final. */
export const LISTED_ROUTE = "st-route-list-";
export const isListedTrain = (train: Pick<Train, "routeId">) => !!train.routeId?.startsWith(LISTED_ROUTE);

export const isRetimedType = (train: Pick<Train, "type" | "routeId">) => RETIMED_TRAIN_TYPES.has(train.type) && !isListedTrain(train);

/** 5–10 minutes, fixed for a train and station so the timetable never changes from one call to the next. */
export function retimeMargin(trainNumber: string, code: string): number {
  let h = 2166136261;
  for (const ch of `${trainNumber}|${code}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return 5 + ((h >>> 0) % 6);
}

/** Whether a train that has been withdrawn has finished its last run (so it is left out of lists and lookups). */
export function lastRunOver(train: Pick<Train, "stops" | "serviceEndDate">, now: number): boolean {
  const end = train.stops[train.stops.length - 1];
  // Six hours are allowed for a late arrival.
  return !!train.serviceEndDate && !!end && istToEpoch(train.serviceEndDate, end.arrival ?? "23:59", end.dayOffset) + 6 * 3_600_000 < now;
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
    const fast = Math.ceil(timetableRunMs(Math.max(0, span), isGhatSection(prev.code, s.code)) / 60_000) + retimeMargin(train.number, s.code);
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
 * The timetable on real track distances: every run that leaves its first station at or after `from` keeps it, and
 * runs already on their way finish on the timetable they started with. Set on the server (catalog/realTimetable.ts);
 * `train` gives a train's stops and fares on it, or null for a train that keeps its own (edited by an admin).
 */
export interface RealTimetable {
  from: number;
  train: <T extends Train>(t: T) => T | null;
}
let real: RealTimetable | null = null;
export const setRealTimetable = (r: RealTimetable | null): void => {
  real = r;
};
const onReal = (t: Pick<Train, "stops">, startDate: string) => !!real && istToEpoch(startDate, t.stops[0]?.departure ?? "00:00", 0) >= real.from;

/** The train with the stops it had before its stations changed, or itself when they never did. */
const before = <T extends Train>(t: T): T => (t.earlier ? { ...t, stops: t.earlier.stops, stationCodes: t.earlier.stops.map((s) => s.code), classes: t.earlier.classes, earlier: null } : t);
/** Whether the run starting `startDate` left before the train's stations changed. */
const ranBefore = (t: Train, startDate: string) => !!t.earlier && istToEpoch(startDate, t.earlier.stops[0]?.departure ?? "00:00", 0) < t.earlier.until;

/** The train as the run starting `startDate` knows it: with its earlier stops when it left before they changed. */
export const asStarted = <T extends Train>(t: T, startDate: string): T => (ranBefore(t, startDate) ? before(t) : t);

/**
 * The train as it runs on the trip starting `startDate`. `retimeFrom` is the first start date on the faster
 * timetable (null while the faster timetable is switched off).
 */
export function trainOn<T extends Train>(train: T, startDate: string, retimeFrom: string | null): T {
  train = asStarted(train, startDate);
  const now = onReal(train, startDate) ? real!.train(train) : null;
  if (now) return now;
  if (!retimeFrom || startDate < retimeFrom || !isRetimedType(train)) return train;
  return { ...train, stops: retimedStops(train) };
}

/**
 * The train for a passenger boarding at `boardCode` on `journeyDate` (the date at the boarding station).
 * The trip is on the faster timetable when, on that timetable, it starts on or after `retimeFrom`.
 */
export function trainForJourney<T extends Train>(train: T, boardCode: string, journeyDate: string, retimeFrom: string | null): T {
  if (train.earlier) {
    const board = (real?.train(train) ?? train).stops.find((s) => s.code === boardCode);
    if (!board || ranBefore(train, addDays(journeyDate, -board.dayOffset))) train = before(train);
  }
  const next = real?.train(train);
  const at = next?.stops.find((s) => s.code === boardCode);
  if (next && at && onReal(next, addDays(journeyDate, -at.dayOffset))) return next;
  if (!retimeFrom || !isRetimedType(train)) return train;
  const fast = retimedStops(train);
  const board = fast.find((s) => s.code === boardCode);
  if (!board) return train;
  return addDays(journeyDate, -board.dayOffset) >= retimeFrom ? { ...train, stops: fast } : train;
}
