/**
 * A train's track on the map: its line, where each station is on it, and what is along it. The server puts it
 * together from the traced railway lines (catalog/railTracks.json); the website moves the train along it.
 */

/** L level crossing, B bridge, U tunnel. */
export type TrackMarkKind = "L" | "B" | "U";
/** Timetable km where it starts, what it is, and km where it ends (the same for a crossing). */
export type TrackMark = readonly [fromKm: number, kind: TrackMarkKind, toKm: number];
/** Timetable km of a station (or halt), and which point of the line it is. */
export type TrackAnchor = readonly [km: number, index: number];

/** Length along the line (km) at a timetable km: between two stations, the same share of the way. */
export function trackLengthAt(anchors: readonly TrackAnchor[], cum: readonly number[], km: number): number {
  const n = anchors.length;
  if (n < 2) return 0;
  let i = 0;
  while (i < n - 2 && km > anchors[i + 1]![0]) i++;
  const [k0, p0] = anchors[i]!;
  const [k1, p1] = anchors[i + 1]!;
  const f = k1 > k0 ? Math.min(1, Math.max(0, (km - k0) / (k1 - k0))) : 0;
  return cum[p0]! + f * (cum[p1]! - cum[p0]!);
}

/** The point `len` km along a line. Past either end it carries straight on, so a standing train's coaches still have track. */
export function trackPointAt(poly: readonly (readonly [number, number])[], cum: readonly number[], len: number): [number, number] {
  const n = poly.length;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! <= len) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi]! - cum[lo]!;
  const t = seg > 0 ? (len - cum[lo]!) / seg : 0;
  const p = poly[lo]!;
  const q = poly[hi]!;
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
}

/** Length of a Surya train: an engine and 16 coaches. */
export const TRAIN_COACHES = 16;
export const COACH_KM = 0.0235;
export const TRAIN_KM = (TRAIN_COACHES + 1) * COACH_KM;

export interface RailSignal {
  km: number;
  /** HOME: before a station. STARTER: just past it. BLOCK: out on the line. */
  kind: "HOME" | "STARTER" | "BLOCK";
  /** The station it belongs to (index in `stations`), or -1. */
  station: number;
}
const HOME_KM = 1;
const STARTER_KM = 0.3;
const BLOCK_KM = 4;

/** Surya's signals along a run: a home and a starter signal at every station and halt, and block signals between. */
export function railSignals(stationKm: readonly number[]): RailSignal[] {
  const out: RailSignal[] = [];
  stationKm.forEach((km, i) => {
    const next = stationKm[i + 1];
    if (next === undefined) return;
    const gap = next - km;
    if (gap < 1.6) return;
    const from = km + STARTER_KM;
    const to = next - Math.min(HOME_KM, gap / 3);
    out.push({ km: from, kind: "STARTER", station: i });
    const n = Math.floor((to - from) / BLOCK_KM);
    for (let k = 1; k <= n; k++) if (k < n || to - from - n * BLOCK_KM > 0.5) out.push({ km: from + ((to - from) * k) / (n + 1), kind: "BLOCK", station: -1 });
    out.push({ km: to, kind: "HOME", station: i + 1 });
  });
  return out;
}

export type SignalAspect = "GREEN" | "YELLOW" | "RED";
/**
 * What a signal shows as this train runs. Ahead: green, yellow at the home signal of a station it stops at, and red
 * at that station's starter until it may leave. Behind, the train protects itself: red, then yellow, then green.
 */
export function signalAspect(s: RailSignal, headKm: number, stopStation: number, mayLeave: boolean): SignalAspect {
  if (s.km <= headKm) {
    const behind = headKm - s.km;
    return behind < BLOCK_KM ? "RED" : behind < 2 * BLOCK_KM ? "YELLOW" : "GREEN";
  }
  if (s.station === stopStation && stopStation >= 0) {
    if (s.kind === "HOME") return "YELLOW";
    if (s.kind === "STARTER" && !mayLeave) return "RED";
  }
  return "GREEN";
}

/** Level crossing gates are shut from about a minute before the train until it is clear. */
export const gateShut = (crossingKm: number, headKm: number) => crossingKm > headKm - TRAIN_KM - 0.1 && crossingKm < headKm + 2.5;
