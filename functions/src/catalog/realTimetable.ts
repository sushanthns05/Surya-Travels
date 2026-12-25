/**
 * The timetable on real distances: every stretch is as long as its track (railKm.json, written by
 * scripts/fetch-rail-tracks.mjs), and running times follow from that length.
 *
 * - Express, Superfast and Night Express: Surya line speed over the real distance, plus 5–10 minutes (less where
 *   the train was already quicker than that).
 * - Every other train: the pace it has always had, over the real distance.
 *
 * Departures from the first station and the length of every halt stay as they are, so a train keeps its slot and its
 * place in the day. Fares keep their price per km. A train an admin has edited keeps the times the admin gave it.
 */
import RAIL_KM from "./railKm.json";
import { classConfig } from "./fareRates";
import { isGhatSection, isListedTrain, isRetimedType, minutesToTime, retimeMargin, setRealTimetable, timetableRunMs, timeToMinutes, type Train, type TrainClass, type TrainStop } from "../shared";

const KM = RAIL_KM as Record<string, number>;

/** Length of the track between two neighbouring stops (km), or null where it is not known. */
export const trackKm = (a: string, b: string): number | null => KM[a < b ? `${a}>${b}` : `${b}>${a}`] ?? null;

/** Pulling away and stopping take a few minutes more than the printed running curve allows for. */
const START_STOP_MIN = 4;

/** Minutes a train needs from one stop to the next. `oldMin` and `oldKm` are what the train's own timetable has. */
function runMinutes(train: Pick<Train, "number" | "type" | "routeId">, a: string, b: string, km: number, oldMin: number, oldKm: number): number {
  const line = Math.ceil(timetableRunMs(km, isGhatSection(a, b)) / 60_000) + START_STOP_MIN;
  const sameSpeed = Math.round((oldMin * km) / Math.max(1, oldKm));
  return Math.max(line + 1, isRetimedType(train) ? Math.min(sameSpeed, line + retimeMargin(train.number, b)) : sameSpeed);
}

const clock = (abs: number) => minutesToTime(((abs % 1440) + 1440) % 1440);

/** A train's stops with real distances (whole km from the start) and the times that follow from them. */
export function realStops(train: Pick<Train, "number" | "type" | "stops" | "routeId">): TrainStop[] {
  const src = train.stops;
  let last = -Infinity;
  // The train's own times in minutes from midnight on its start date.
  const old = src.map((s) => {
    const at = (t: string | null) => {
      if (t === null) return null;
      let m = timeToMinutes(t) + s.dayOffset * 1440;
      while (m < last) m += 1440;
      return (last = m);
    };
    return { arr: at(s.arrival), dep: at(s.departure) };
  });
  const out: TrainStop[] = [{ ...src[0]!, distanceKm: 0 }];
  let dep = old[0]!.dep ?? 0;
  let km = 0;
  for (let i = 1; i < src.length; i++) {
    const [p, s, o] = [src[i - 1]!, src[i]!, old[i]!];
    const oldKm = s.distanceKm - p.distanceKm;
    const span = trackKm(p.code, s.code) ?? oldKm;
    km += span;
    const oldArr = o.arr ?? o.dep ?? 0;
    const arr = dep + runMinutes(train, p.code, s.code, span, oldArr - (old[i - 1]!.dep ?? 0), oldKm);
    dep = o.dep === null ? arr : arr + (o.dep - oldArr);
    out.push({ ...s, distanceKm: Math.max(out[i - 1]!.distanceKm + 1, Math.round(km)), arrival: s.arrival === null ? null : clock(arr), departure: s.departure === null ? null : clock(dep), dayOffset: Math.floor(arr / 1440) });
  }
  return out;
}

const cache = new WeakMap<TrainStop[], TrainStop[]>();

/** Trains laid out on real distances from the start (the Locals of localLines.json) are already right. */
const alreadyReal = (t: Train) => !!t.routeId?.startsWith("st-route-local-");

/** The train on real distances, or null when it keeps its own timetable. Applying it twice changes nothing more. */
export function realTrain<T extends Train>(train: T): T | null {
  if (isListedTrain(train)) return train;
  if (train.provider !== "surya" || (train as { updatedBy?: string }).updatedBy || train.stops.length < 2 || alreadyReal(train)) return null;
  let stops = cache.get(train.stops);
  if (!stops) {
    stops = realStops(train);
    cache.set(train.stops, stops);
    cache.set(stops, stops);
  }
  if (stops === train.stops) return train;
  const [was, is] = [train.stops, stops].map((s) => s[s.length - 1]!.distanceKm);
  const kinds = Object.keys(train.classes) as TrainClass[];
  const [before, after] = [classConfig(kinds, was!), classConfig(kinds, is!)];
  const classes = Object.fromEntries(
    kinds.map((c) => {
      const cfg = train.classes[c]!;
      return [c, { ...cfg, fareRupees: Math.round((cfg.fareRupees * after[c]!.fareRupees) / before[c]!.fareRupees / 5) * 5 }];
    }),
  ) as T["classes"];
  return { ...train, stops, classes };
}

/** Puts every run leaving its first station at or after `from` on real distances (null: none). */
export function useRealTimetable(from: number | null): void {
  setRealTimetable(from === null ? null : { from, train: realTrain });
}
