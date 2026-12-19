import type { BusSearchResult, TrainClass, TrainSearchResult } from "@shared";
import { timeToMinutes } from "@shared";

export type TimeBucket = "early" | "morning" | "afternoon" | "night";
export const TIME_BUCKETS: { value: TimeBucket; label: string; range: [number, number] }[] = [
  { value: "early", label: "00:00 – 06:00", range: [0, 360] },
  { value: "morning", label: "06:00 – 12:00", range: [360, 720] },
  { value: "afternoon", label: "12:00 – 18:00", range: [720, 1080] },
  { value: "night", label: "18:00 – 24:00", range: [1080, 1440] },
];

export function inBuckets(time: string, buckets: TimeBucket[]): boolean {
  if (!buckets.length) return true;
  const m = timeToMinutes(time);
  return buckets.some((b) => {
    const [a, z] = TIME_BUCKETS.find((x) => x.value === b)!.range;
    return m >= a && m < z;
  });
}

// ───────────── Trains ─────────────
export interface TrainFilters {
  departure: TimeBucket[];
  arrival: TimeBucket[];
  classes: TrainClass[];
  maxFareRupees: number | null;
  maxDurationHours: number | null;
  availableOnly: boolean;
}
export type TrainSort = "departure" | "arrival" | "fare" | "duration";

export const emptyTrainFilters = (): TrainFilters => ({ departure: [], arrival: [], classes: [], maxFareRupees: null, maxDurationHours: null, availableOnly: false });

export function minTrainFare(t: TrainSearchResult, classes: TrainClass[] = []): number {
  const cls = t.classes.filter((c) => !classes.length || classes.includes(c.classCode));
  return cls.length ? Math.min(...cls.map((c) => c.farePaise)) : Infinity;
}

export function filterTrains(list: TrainSearchResult[], f: TrainFilters, sort: TrainSort): TrainSearchResult[] {
  const out = list.filter((t) => {
    if (!inBuckets(t.departure, f.departure) || !inBuckets(t.arrival, f.arrival)) return false;
    if (f.classes.length && !t.classes.some((c) => f.classes.includes(c.classCode))) return false;
    if (f.maxFareRupees !== null && minTrainFare(t, f.classes) > f.maxFareRupees * 100) return false;
    if (f.maxDurationHours !== null && t.durationMin > f.maxDurationHours * 60) return false;
    if (f.availableOnly && !t.classes.some((c) => c.status === "AVAILABLE" && (!f.classes.length || f.classes.includes(c.classCode)))) return false;
    return true;
  });
  const key: Record<TrainSort, (t: TrainSearchResult) => number> = {
    departure: (t) => t.departureEpoch,
    arrival: (t) => t.arrivalEpoch,
    fare: (t) => minTrainFare(t, f.classes),
    duration: (t) => t.durationMin,
  };
  return out.sort((a, b) => key[sort](a) - key[sort](b) || a.departureEpoch - b.departureEpoch);
}

// ───────────── Buses ─────────────
export interface BusFilters {
  ac: ("AC" | "NON_AC")[];
  seat: ("SLEEPER" | "SEATER")[];
  departure: TimeBucket[];
  arrival: TimeBucket[];
  maxFareRupees: number | null;
  operators: string[];
  amenities: string[];
}
export type BusSort = "fare" | "departure" | "duration" | "rating";

export const emptyBusFilters = (): BusFilters => ({ ac: [], seat: [], departure: [], arrival: [], maxFareRupees: null, operators: [], amenities: [] });

function seatKinds(b: BusSearchResult): ("SLEEPER" | "SEATER")[] {
  if (b.seatType === "SEATER_SLEEPER") return ["SEATER", "SLEEPER"];
  if (b.seatType === "SLEEPER") return ["SLEEPER"];
  return ["SEATER"];
}

export function filterBuses(list: BusSearchResult[], f: BusFilters, sort: BusSort, minSeats = 1): BusSearchResult[] {
  const out = list.filter((b) => {
    if (f.ac.length && !f.ac.includes(b.acType)) return false;
    if (f.seat.length && !seatKinds(b).some((k) => f.seat.includes(k))) return false;
    if (!inBuckets(b.departure, f.departure) || !inBuckets(b.arrival, f.arrival)) return false;
    if (f.maxFareRupees !== null && b.minFarePaise > f.maxFareRupees * 100) return false;
    if (f.operators.length && !f.operators.includes(b.operatorName)) return false;
    if (f.amenities.length && !f.amenities.every((a) => b.amenities.includes(a))) return false;
    if (b.seatsAvailable < minSeats && b.bookingOpen) return false;
    return true;
  });
  const key: Record<BusSort, (b: BusSearchResult) => number> = {
    fare: (b) => b.minFarePaise,
    departure: (b) => b.departureEpoch,
    duration: (b) => b.durationMin,
    // Only genuine ratings count; buses without ratings sort last.
    rating: (b) => (b.rating && b.rating.count > 0 ? -b.rating.average : Infinity),
  };
  return out.sort((a, b) => key[sort](a) - key[sort](b) || a.departureEpoch - b.departureEpoch);
}

export function toggle<T>(list: T[], v: T): T[] {
  return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}
