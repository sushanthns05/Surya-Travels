/**
 * Live running position for a train, computed from its timetable (plus any delay reported by Surya operations)
 * against the real current time. Pure functions so the browser can re-evaluate every second.
 */
import { istToEpoch, timeToMinutes } from "./time";
import type { TrainStop } from "./types";

export interface RunStop {
  code: string;
  name: string;
  city: string;
  distanceKm: number;
  /** Day of the run (1 = start day) for the scheduled arrival/departure. */
  day: number;
  schArr: number | null;
  schDep: number | null;
  expArr: number | null;
  expDep: number | null;
}

export type RunPhase = "NOT_STARTED" | "AT_STATION" | "BETWEEN" | "COMPLETED" | "CANCELLED";

export interface RunState {
  phase: RunPhase;
  /** Last station reached (or the station the train is at). -1 before departure from origin. */
  lastIndex: number;
  /** Next station ahead, or -1 once completed. */
  nextIndex: number;
  /** Progress between lastIndex and nextIndex, 0–1. */
  fraction: number;
  kmCovered: number;
  kmTotal: number;
  kmToNext: number;
  /** Expected epoch at the next station (arrival), or origin departure when not started. */
  nextEta: number | null;
  stopStates: ("DEPARTED" | "ARRIVED" | "UPCOMING")[];
}

/** Scheduled epochs for a timetable stop on a run that starts on `startDate` (IST). */
export function stopEpochs(startDate: string, s: TrainStop): { arr: number | null; dep: number | null } {
  const arr = s.arrival ? istToEpoch(startDate, s.arrival, s.dayOffset) : null;
  let dep: number | null = null;
  if (s.departure) {
    // dayOffset is relative to the arrival; a halt that crosses midnight departs on the next day.
    const rollover = s.arrival && timeToMinutes(s.departure) < timeToMinutes(s.arrival) ? 1 : 0;
    dep = istToEpoch(startDate, s.departure, s.dayOffset + rollover);
  }
  return { arr, dep };
}

/** Builds the run timeline. A delay applies from `delayFromIndex` onwards (arrival there and everything after). */
export function buildRunStops(
  startDate: string,
  stops: (TrainStop & { name: string; city: string })[],
  delayMin = 0,
  delayFromIndex = 0,
): RunStop[] {
  const d = Math.max(0, delayMin) * 60000;
  const startMidnight = istToEpoch(startDate, "00:00");
  return stops.map((s, i) => {
    const { arr, dep } = stopEpochs(startDate, s);
    const applies = d > 0 && i >= delayFromIndex;
    const ref = arr ?? dep!;
    return {
      code: s.code,
      name: s.name,
      city: s.city,
      distanceKm: s.distanceKm,
      day: Math.floor((ref - startMidnight) / 86_400_000) + 1,
      schArr: arr,
      schDep: dep,
      expArr: arr === null ? null : applies ? arr + d : arr,
      // At the reporting station itself the delay is on departure too.
      expDep: dep === null ? null : applies || (d > 0 && i === delayFromIndex) ? dep + d : dep,
    };
  });
}

export function computeRunState(stops: RunStop[], now: number, cancelled = false): RunState {
  const n = stops.length;
  const kmTotal = stops[n - 1]?.distanceKm ?? 0;
  const stopStates = stops.map((s): RunState["stopStates"][number] => {
    if (s.expDep !== null && now >= s.expDep) return "DEPARTED";
    if (s.expArr !== null && now >= s.expArr) return "ARRIVED";
    return "UPCOMING";
  });
  const base = { kmTotal, stopStates };
  if (cancelled) return { ...base, phase: "CANCELLED", lastIndex: -1, nextIndex: -1, fraction: 0, kmCovered: 0, kmToNext: 0, nextEta: null };
  if (n === 0 || now < stops[0].expDep!)
    return { ...base, phase: "NOT_STARTED", lastIndex: -1, nextIndex: 0, fraction: 0, kmCovered: 0, kmToNext: 0, nextEta: stops[0]?.expDep ?? null };
  const last = stops[n - 1];
  if (now >= last.expArr!)
    return { ...base, phase: "COMPLETED", lastIndex: n - 1, nextIndex: -1, fraction: 1, kmCovered: kmTotal, kmToNext: 0, nextEta: null };
  for (let i = 0; i < n - 1; i++) {
    const s = stops[i];
    const nx = stops[i + 1];
    if (s.expArr !== null && now >= s.expArr && now < s.expDep!)
      return { ...base, phase: "AT_STATION", lastIndex: i, nextIndex: i + 1, fraction: 0, kmCovered: s.distanceKm, kmToNext: nx.distanceKm - s.distanceKm, nextEta: nx.expArr };
    if (now >= s.expDep! && now < nx.expArr!) {
      const span = Math.max(1, nx.expArr! - s.expDep!);
      const fraction = Math.min(1, Math.max(0, (now - s.expDep!) / span));
      const km = s.distanceKm + fraction * (nx.distanceKm - s.distanceKm);
      return { ...base, phase: "BETWEEN", lastIndex: i, nextIndex: i + 1, fraction, kmCovered: Math.round(km), kmToNext: Math.max(0, Math.round(nx.distanceKm - km)), nextEta: nx.expArr };
    }
  }
  return { ...base, phase: "AT_STATION", lastIndex: n - 1, nextIndex: -1, fraction: 0, kmCovered: kmTotal, kmToNext: 0, nextEta: null };
}
