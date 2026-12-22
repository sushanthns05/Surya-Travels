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

/** Why a train is running late, as recorded by Surya operations and shown to customers. */
export const TRAIN_DELAY_REASONS = {
  TRACK_CHANGE: "Track change / diverted route",
  SIGNAL: "Signal problem",
  TRACK_MAINTENANCE: "Track maintenance work",
  CROSSING: "Waiting for a crossing train",
  PRECEDENCE: "Giving way to another train",
  GHAT_SECTION: "Slow running in the ghat section",
  SPEED_RESTRICTION: "Speed restriction on the line",
  LATE_START: "Late start from the origin station",
  LATE_INCOMING: "Late arrival of the incoming train",
  ENGINE_CHANGE: "Engine change",
  TECHNICAL: "Technical fault on the train",
  WEATHER: "Heavy rain / bad weather",
  FOG: "Fog / low visibility",
  LANDSLIDE: "Landslide or obstruction on the track",
  LEVEL_CROSSING: "Level crossing / road traffic",
  ALARM_CHAIN: "Alarm chain pulled",
  MEDICAL: "Medical emergency on board",
  SECURITY: "Security check",
  CREW_CHANGE: "Crew change",
  OTHER: "Other",
} as const;
export type TrainDelayReason = keyof typeof TRAIN_DELAY_REASONS;

export const BUS_DELAY_REASONS = {
  TRAFFIC: "Heavy traffic",
  ROAD_WORK: "Road work / diversion",
  ACCIDENT_AHEAD: "Accident on the road ahead",
  WEATHER: "Heavy rain / bad weather",
  BREAKDOWN: "Technical fault on the bus",
  TYRE: "Tyre change",
  LATE_START: "Late start",
  CHECKPOST: "Check post / toll queue",
  GHAT_SECTION: "Slow driving in the ghat section",
  MEDICAL: "Medical emergency on board",
  DRIVER_CHANGE: "Driver change",
  OTHER: "Other",
} as const;
export type BusDelayReason = keyof typeof BUS_DELAY_REASONS;

/** One published delay update for a run, newest first in the tracking views. */
export interface DelayUpdate {
  at: number;
  delayMinutes: number;
  reason: string | null;
  reasonLabel: string | null;
  note: string | null;
  fromStation: string | null;
  fromName: string | null;
  /** A stop out on the line: how long the train stood there. */
  stopMinutes?: number;
  /** Time lost without stopping on the line (a late start, slow running, a longer halt). */
  lostMinutes?: number;
}

/** STOPPED: standing out on the line (at a signal or in a passing loop), not at a station. */
export type SectionPhase = "ACCELERATING" | "CRUISING" | "BRAKING" | "STOPPED";
/** Where the train is on a stretch and how fast it is going; `restricted` while it is slowed for a speed restriction. */
export type SectionMotion = { km: number; speedKmh: number; phase: SectionPhase; ghat: boolean; restricted?: boolean };
/** Phase of the speed wave where it is back at the average speed and rising (so it joins the climb and the braking smoothly). */
const WAVE_START = 2 * Math.PI - Math.acos(1 - 2 * Math.sqrt(0.375));

/** Normal cruising speed cap for Surya Travels trains (km/h). */
export const NORMAL_TRAIN_SPEED_KMH = 175;
/** Maximum permitted operating speed during delay recovery / catch-up running (km/h). */
export const MAX_TRAIN_SPEED_KMH = 190;

/**
 * The real ghats on the Surya network. Each has its top (hill-side) stations, its foot (plains-side) stations and
 * its length. A section crosses a ghat when it runs from one side to the other; stations inside the ghat count
 * for both. A section is never called a ghat just because its timetable is slow.
 */
const GHATS: { name: string; top: string[]; foot: string[]; inside: string[]; km: number }[] = [
  // Shiradi ghat: Sakleshpur down to Subrahmanya Road, towards the coast.
  { name: "Shiradi ghat", top: ["SKLR", "HAS", "MYS"], foot: ["SBHR", "KDBL", "PUT", "MAJN", "MAQ", "UD", "GNDY"], inside: ["DNGL", "SRGH", "YDK", "SVGL"], km: 55 },
  // Bhor ghat: Lonavala down to Karjat, towards Mumbai.
  { name: "Bhor ghat", top: ["LNL", "PUNE", "SVJR"], foot: ["KJT", "KYN"], inside: [], km: 28 },
  // Nilgiri ghat: Udhagamandalam down to Mettupalayam.
  { name: "Nilgiri ghat", top: ["UAM"], foot: ["MTP", "CBE", "ED", "CLT", "CAN"], inside: ["RNMD"], km: 46 },
];

/**
 * Where the ghat lies on the section from `fromCode` to `toCode` (km from `fromCode`), or null when the section
 * does not cross a ghat. A section that is only the ghat (e.g. Sakleshpur – Subrahmanya Road) is ghat all along;
 * a longer one (e.g. Sakleshpur – Mangaluru) is ghat only for the stretch next to the end that is the ghat's own
 * top or foot station.
 */
export function ghatRangeKm(fromCode: string, toCode: string, spanKm: number): [number, number] | null {
  for (const g of GHATS) {
    const side = (c: string) => (g.top.includes(c) ? "top" : g.foot.includes(c) ? "foot" : g.inside.includes(c) ? "inside" : null);
    const a = side(fromCode);
    const b = side(toCode);
    if (!a || !b) continue;
    if (a === "inside" || b === "inside" || (a === "top" && fromCode === g.top[0] && b === "foot" && toCode === g.foot[0]) || (b === "top" && toCode === g.top[0] && a === "foot" && fromCode === g.foot[0])) {
      return [0, spanKm];
    }
    if (a === b) continue;
    // The ghat sits next to whichever end is the ghat's own top or foot station; otherwise the whole section.
    const len = Math.min(spanKm, g.km);
    const fromIsEdge = fromCode === g.top[0] || fromCode === g.foot[0];
    const toIsEdge = toCode === g.top[0] || toCode === g.foot[0];
    if (fromIsEdge) return [0, len];
    if (toIsEdge) return [spanKm - len, spanKm];
    return [0, spanKm];
  }
  return null;
}

/** The ghat a section crosses (name, its top and foot stations, length), or null. */
export function ghatOf(fromCode: string, toCode: string): { name: string; top: string[]; foot: string[]; inside: string[]; km: number; downhill: boolean } | null {
  if (!ghatRangeKm(fromCode, toCode, 1)) return null;
  for (const g of GHATS) {
    const side = (c: string) => (g.top.includes(c) ? "top" : g.foot.includes(c) ? "foot" : g.inside.includes(c) ? "inside" : null);
    const x = side(fromCode);
    const y = side(toCode);
    if (!x || !y) continue;
    return { ...g, downhill: x === "top" || y === "foot" };
  }
  return null;
}

/** Whether the section between two neighbouring stations crosses a real ghat. */
export function isGhatSection(fromCode: string, toCode: string): boolean {
  return ghatRangeKm(fromCode, toCode, 1) !== null;
}

/**
 * Running at line speed: a Surya train runs every section at its line speed (about 178 km/h, 187 km/h when it is
 * late and catching up, 60 km/h on a ghat), so it reaches each station as soon as that speed allows, which is
 * often before the timetable. It never leaves a station before its departure time, and stops at least its
 * timetabled halt: the minutes it gains become a longer stop. A late train catches up and, once it has, leaves on
 * time again. A planned wait for another train (line control) is kept. `fromIndex` is the first stop whose times
 * may change.
 */
/**
 * `delayedAt` is the station where Surya operations reported a delay: the train leaves there late as reported,
 * however early it gets there.
 */
/** Half the time a train pulls out within 20 s of its booked time, half the time 40–100 s after it (ms). */
export function departSlipMs(trainNumber: string, startDate: string, code: string): number {
  let h = 2166136261;
  for (const ch of `${trainNumber}|${startDate}|${code}|depart`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const r = ((h >>> 0) % 10_000) / 10_000;
  const r2 = (Math.imul(h, 2654435761) >>> 0) / 4_294_967_296;
  return Math.round((r < 0.5 ? 20 * r2 : 40 + 60 * r2) * 1000);
}

/** The most a late train makes up on one stretch. */
const RECOVERY_MAX_MS = 8 * 60_000;

/**
 * How early a train with time in hand gets to a station: mostly right on time or a few minutes early, sometimes
 * up to a quarter of an hour, now and then 20–30 minutes. The same for a given train, date and station every time.
 */
export function earlyAllowanceMs(trainNumber: string, startDate: string, code: string): number {
  let h = 2166136261;
  for (const ch of `${trainNumber}|${startDate}|${code}|early`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const r = ((h >>> 0) % 10_000) / 10_000;
  const r2 = (Math.imul(h, 2654435761) >>> 0) / 4_294_967_296;
  // The first group runs from a minute and a half behind the timetable to 3 minutes ahead of it.
  const min = r < 0.55 ? -1.5 + 4.5 * r2 : r < 0.85 ? 3 + 4 * r2 : r < 0.96 ? 7 + 8 * r2 : r < 0.99 ? 15 + 5 * r2 : 20 + 10 * r2;
  return Math.round(min * 60_000);
}

export function applyEarlyRunning(
  stops: RunStop[],
  fromIndex = 0,
  delayedAt = -1,
  lineStops?: Map<number, LineStop>,
  /** How early the train may get to stop k (ms) when it has time in hand; with no limit it runs at line speed. */
  earlyLimitMs?: (k: number) => number,
  /** Extra running time on the section into stop k (ms): slow running behind a caution order, track work… */
  slowRunMs?: Map<number, number>,
  /** How long after its booked time the train really pulls out of stop k (ms): a door, the guard's signal… */
  departSlipMs?: (k: number) => number,
): RunStop[] {
  const out = stops.map((x) => ({ ...x }));
  for (let k = Math.max(1, fromIndex); k < out.length; k++) {
    const prev = out[k - 1]!;
    const cur = out[k]!;
    // Trains do not leave on the stroke of the minute: about half pull out up to a minute or so after time.
    if (departSlipMs && prev.expDep !== null && prev.schDep !== null && k - 1 !== delayedAt) prev.expDep = Math.max(prev.expDep, prev.schDep + departSlipMs(k - 1));
    if (prev.expDep === null || cur.expArr === null) continue;
    const span = cur.distanceKm - prev.distanceKm;
    if (span <= 0) continue;
    // Late enough to run at catch-up speed (a slip of a minute or so at the platform is not).
    const late = prev.schDep !== null && prev.expDep - prev.schDep > 2 * 60_000;
    const ghat = isGhatSection(prev.code, cur.code);
    // A stop out on the line costs its wait plus a second stop-and-start.
    const ls = lineStops?.get(k);
    const extra = (slowRunMs?.get(k) ?? 0) + (ls?.ms ?? 0);
    const run = (ls ? lineStopRunMs(span, ls, late, ghat) : naturalRunMs(span, late, ghat)) + (slowRunMs?.get(k) ?? 0);
    let arr = prev.expDep + run;
    let target: number | null = null;
    if (earlyLimitMs && cur.schArr !== null) {
      // Like a real train: with time in hand it keeps to the timetable (fast on the open line, slower through
      // restrictions) and gets in on time or a little early. What happened on the way (a stop on the line, slow
      // running) still makes it later. A late train makes up a few minutes on each stretch, not all at once.
      target = cur.schArr - earlyLimitMs(k) + extra;
      arr = Math.max(arr, target);
      if (late && prev.schDep !== null) arr = Math.max(arr, cur.expArr - Math.min(RECOVERY_MAX_MS, 0.25 * Math.max(0, cur.schArr - prev.schDep)));
    }
    if (arr >= cur.expArr) {
      // Now and then it gets in a minute or so after the expected time (a slow approach, waiting at the home signal).
      if (target === null || late || target <= cur.expArr || target - cur.expArr > 2 * 60_000) continue;
      arr = target;
    }
    const oldArr = cur.expArr;
    cur.expArr = arr;
    if (cur.expDep !== null && cur.schDep !== null && k !== delayedAt) {
      const halt = cur.schArr !== null ? Math.max(60_000, cur.schDep - cur.schArr) : 60_000;
      // A planned wait (the train stays longer than its halt) keeps its departure time.
      const held = cur.expDep - oldArr > halt + 30_000;
      if (!held) cur.expDep = Math.max(cur.schDep, Math.min(cur.expDep, arr + halt));
      cur.expDep = Math.max(cur.expDep, arr + 30_000);
    }
  }
  return out;
}

/**
 * Leaving a station like a real train: it eases out of the platform (≈0.25 m/s²) to 30 km/h and keeps to 30 km/h
 * over the station's points (the first 0.8 km), then climbs with full power. The climb is quick at low speed and
 * tapers off as the train nears line speed (power and air resistance), so 30→100 km/h takes about a minute,
 * 100→150 another minute and a half, and the last stretch to 175+ km/h a couple of minutes more.
 */
const START_ACCEL_KMH_PER_H = 3_240;
/** Speed over the station's points, and how far they reach. */
const YARD_KMH = 30;
const YARD_KM = 0.8;
/** The climb approaches a speed this much above line speed, so it reaches line speed in a finite time. */
const CLIMB_HEADROOM_KMH = 5;
/** Time constant of the climb at line speed (s), shorter for a lower line speed (a ghat). */
const CLIMB_TAU_S = 85;
/** The climb never pulls harder than this (≈0.4 m/s²): power builds up smoothly after the points. */
const CLIMB_MAX_ACCEL_KMH_PER_H = 5_184;
/** Line speed: cruising at 175+ km/h (with small rises and dips, 175–181 km/h). */
const CRUISE_KMH = 178;
/** Line speed when late and catching up (184–190 km/h). */
const CATCH_UP_CRUISE_KMH = 187;
/** Line speed on a ghat. */
const GHAT_CRUISE_KMH = 60;
/**
 * Arriving like a real train: from 15 km out it eases off steadily (speed falls evenly, never a hard brake), takes
 * the station's points (the last 0.8 km) at 30 km/h, and rolls to a gentle stop at the platform (≈0.25 m/s²).
 * Speed only rises after leaving a station; it falls only on the way into the next.
 */
const APPROACH_KM = 15;
/** Final stop at the platform, as gentle as the start (≈0.25 m/s²). */
const STOP_DECEL_KMH_PER_H = START_ACCEL_KMH_PER_H;

/**
 * The running curve the printed timetables (the NS SuperFast pair and the faster Express timetable) were worked out
 * from. Kept as it was, so timetables and the times on booked tickets do not move when the live running curve
 * changes. Not used to show how a train moves.
 */
interface LegacyPickup {
  vy: number;
  ta: number;
  da: number;
  tw: number;
  dw: number;
  /** Steady pull from the yard speed up to `vs`, then the tapering climb from `vs` to line speed. */
  vs: number;
  ts: number;
  ds: number;
  tau: number;
  vinf: number;
  tclimb: number;
  dclimb: number;
}

function legacyPickupFor(vc: number, spanKm: number): LegacyPickup {
  const yardKm = Math.min(YARD_KM, spanKm * 0.2);
  const vy = Math.min(vc, YARD_KMH, Math.sqrt(2 * START_ACCEL_KMH_PER_H * yardKm));
  const ta = vy / START_ACCEL_KMH_PER_H;
  const da = (vy * vy) / (2 * START_ACCEL_KMH_PER_H);
  const dw = Math.max(0, yardKm - da);
  const tw = vy > 0 ? dw / vy : 0;
  const tau = (CLIMB_TAU_S * Math.sqrt(Math.min(1, vc / CRUISE_KMH))) / 3600;
  const vinf = vc + CLIMB_HEADROOM_KMH;
  // Where the tapering climb would pull harder than the cap, the train pulls steadily at the cap instead.
  const vs = Math.min(vc, Math.max(vy, vinf - CLIMB_MAX_ACCEL_KMH_PER_H * tau));
  const ts = (vs - vy) / CLIMB_MAX_ACCEL_KMH_PER_H;
  const ds = (vs * vs - vy * vy) / (2 * CLIMB_MAX_ACCEL_KMH_PER_H);
  const tclimb = vc > vs ? tau * Math.log((vinf - vs) / (vinf - vc)) : 0;
  const dclimb = vc > vs ? vinf * tclimb - (vinf - vs) * tau * (1 - Math.exp(-tclimb / tau)) : 0;
  return { vy, ta, da, tw, dw, vs, ts, ds, tau, vinf, tclimb: ts + tclimb, dclimb: ds + dclimb };
}

interface LegacyProfile {
  vc: number;
  /** Speed over the next station's points. */
  va: number;
  pickup: LegacyPickup;
  /** Steady slowdown from cruise speed to `va` (km/h per hour). */
  b: number;
  /** Phase durations (h): pick-up, cruise, slow down, over the points, final stop. */
  t1: number;
  tc: number;
  t2: number;
  t3: number;
  t4: number;
  /** Phase distances (km). */
  d1: number;
  dc: number;
  d2: number;
  d3: number;
  d4: number;
}

/** The run through a section at cruise speed `vc`: pick up, cruise, ease off from 15 km out, points, stop. */
function legacyProfileAt(spanKm: number, vc: number): LegacyProfile | null {
  const zone = Math.min(APPROACH_KM, spanKm * 0.35);
  const yardKm = Math.min(YARD_KM, spanKm * 0.2);
  const va = Math.min(vc, YARD_KMH, Math.sqrt(2 * STOP_DECEL_KMH_PER_H * yardKm));
  const pickup = legacyPickupFor(vc, spanKm);
  const d1 = pickup.da + pickup.dw + pickup.dclimb;
  const t1 = pickup.ta + pickup.tw + pickup.tclimb;
  const d4 = (va * va) / (2 * STOP_DECEL_KMH_PER_H);
  const d3 = Math.max(0, yardKm - d4);
  const d2 = zone - d3 - d4;
  const dc = spanKm - d1 - zone;
  if (d2 <= 0 || dc < 0) return null;
  const b = vc > va ? (vc * vc - va * va) / (2 * d2) : 0;
  const t2 = vc > va ? (vc - va) / b : d2 / Math.max(vc, 1);
  return { vc, va, pickup, b, t1, tc: dc / vc, t2, t3: va > 0 ? d3 / va : 0, t4: va / STOP_DECEL_KMH_PER_H, d1, dc, d2, d3, d4 };
}
const legacyTotalH = (p: LegacyProfile) => p.t1 + p.tc + p.t2 + p.t3 + p.t4;

/** The fastest profile the section allows at or below cruise speed `target` (short sections never reach it). */
function legacyFastestProfile(spanKm: number, target: number): LegacyProfile | null {
  let hi = target;
  while (hi > 5 && !legacyProfileAt(spanKm, hi)) hi *= 0.97;
  return legacyProfileAt(spanKm, hi);
}

/**
 * Leaving a station (Surya's departure rules): 1 km/h for the first 10 s, then +1 km/h every 10 s up to 10 km/h,
 * +2 km/h every 10 s up to 30 km/h, +3 km/h every 10 s up to 50 km/h, then a steady pull (≈0.8 km/h a second) to
 * 140 km/h and a gradual, tapering climb to line speed (175+ km/h). 50 km/h comes about 4½ min after
 * leaving, line speed roughly 8 minutes after.
 */
/** Step by step out of the platform: [from, to, km/h added every 10 s]. */
const DEPART_STEPS: [from: number, to: number, stepKmh: number][] = [
  [1, 10, 1], // 1 km/h for the first 10 s, then +1 km/h every 10 s
  [10, 30, 2], // +2 km/h every 10 s
  [30, 50, 3], // +3 km/h every 10 s
];
const STEP_H = 10 / 3600;
/** Steady pull after 50 km/h (km/h per hour; 0.8 km/h a second), up to TAPER_FROM_KMH. */
const PULL_KMH_PER_H = 2_880;
const TAPER_FROM_KMH = 140;

/** A part of the pick-up: steps of `step` km/h every 10 s (speeds v0, v0+step, …), or a steady pull `a`. */
interface Seg {
  v0: number;
  step: number;
  a: number;
  t: number;
  d: number;
}
interface Pickup {
  segs: Seg[];
  /** Tapering climb from vs to vc. */
  vs: number;
  tau: number;
  vinf: number;
  tTaper: number;
  dTaper: number;
  t: number;
  d: number;
}

function pickupFor(vc: number): Pickup {
  const segs: Seg[] = [];
  let v = Math.min(vc, DEPART_STEPS[0]![0]);
  for (const [, to, step] of DEPART_STEPS) {
    const top = Math.min(vc, to);
    if (top <= v) continue;
    const n = Math.ceil((top - v) / step - 1e-9);
    let d = 0;
    for (let k = 0; k < n; k++) d += (v + step * k) * STEP_H;
    segs.push({ v0: v, step, a: 0, t: n * STEP_H, d });
    v = top;
  }
  if (segs.length === 0) segs.push({ v0: v, step: 0, a: 0, t: STEP_H, d: v * STEP_H });
  const top = Math.min(vc, TAPER_FROM_KMH);
  if (top > v) {
    segs.push({ v0: v, step: 0, a: PULL_KMH_PER_H, t: (top - v) / PULL_KMH_PER_H, d: (top * top - v * v) / (2 * PULL_KMH_PER_H) });
    v = top;
  }
  const vinf = vc + CLIMB_HEADROOM_KMH;
  let tau = 0;
  let tTaper = 0;
  let dTaper = 0;
  if (vc > v) {
    tau = (vinf - v) / PULL_KMH_PER_H; // the taper starts at the same pull, so speed rises smoothly
    tTaper = tau * Math.log((vinf - v) / (vinf - vc));
    dTaper = vinf * tTaper - (vinf - v) * tau * (1 - Math.exp(-tTaper / tau));
  }
  const t = segs.reduce((x, g) => x + g.t, 0) + tTaper;
  const d = segs.reduce((x, g) => x + g.d, 0) + dTaper;
  return { segs, vs: v, tau, vinf, tTaper, dTaper, t, d };
}

/** Speed and distance `t` hours after leaving the station, during the pick-up. */
function pickupAt(k: Pickup, t: number): { v: number; km: number } {
  let km = 0;
  let left = t;
  for (const g of k.segs) {
    if (left < g.t) {
      if (g.step > 0) {
        const n = Math.floor(left / STEP_H);
        const v = g.v0 + g.step * n;
        return { v, km: km + STEP_H * (n * g.v0 + (g.step * n * (n - 1)) / 2) + v * (left - n * STEP_H) };
      }
      return { v: g.v0 + g.a * left, km: km + g.v0 * left + (g.a * left * left) / 2 };
    }
    left -= g.t;
    km += g.d;
  }
  if (k.tTaper <= 0) return { v: k.vs, km };
  const u = Math.min(left, k.tTaper);
  const e = Math.exp(-u / k.tau);
  return { v: k.vinf - (k.vinf - k.vs) * e, km: km + k.vinf * u - (k.vinf - k.vs) * k.tau * (1 - e) };
}

/**
 * Arriving (Surya's arrival rules, safety first): from 15 km out the train eases off evenly to 30 km/h by 1 km
 * out, then keeps slowing a little at a time (2–3 km/h at a time) to 10 km/h by 200 m out, comes in at 10 km/h and
 * stops gently at the platform. On a short section every distance shrinks in proportion.
 */
const SLOW_KMH = 30;
const SLOW_AT_KM = 1;
const CRAWL_KMH = 10;
const CRAWL_AT_KM = 0.2;

interface Profile {
  vc: number;
  pickup: Pickup;
  /** Ease off: vc → va over dP. */
  va: number;
  bP: number;
  tP: number;
  dP: number;
  /** Slow a little at a time: va → vb over dQ. */
  vb: number;
  bQ: number;
  tQ: number;
  dQ: number;
  /** In at vb, then the stop. */
  tR: number;
  dR: number;
  tS: number;
  dS: number;
  t1: number;
  d1: number;
  tc: number;
  dc: number;
}

const decel = (v0: number, v1: number, d: number) => (v0 > v1 && d > 0 ? { b: (v0 * v0 - v1 * v1) / (2 * d), t: (2 * d) / (v0 + v1) } : { b: 0, t: d / Math.max(v0, 1) });

/** The run through a section at cruise speed `vc`: pick up, cruise, ease off from 15 km out, crawl in, stop. */
function profileAt(spanKm: number, vc: number, eased = false): Profile | null {
  // Braking distance grows with the square of speed: from line speed the train eases off 15 km out; running easier
  // (a stretch with time in hand) it starts much nearer the station, so it does not crawl the last quarter hour.
  const zone = Math.min(APPROACH_KM, eased ? 2 + APPROACH_KM * Math.min(1, (vc / CRUISE_KMH) ** 2) : APPROACH_KM, spanKm * 0.45);
  const m2 = Math.min(SLOW_AT_KM, zone * 0.25);
  const m05 = Math.min(CRAWL_AT_KM, m2 * 0.3);
  const va = Math.min(vc, SLOW_KMH);
  const vb = Math.min(va, CRAWL_KMH);
  const dS = Math.min(m05 * 0.5, (vb * vb) / (2 * STOP_DECEL_KMH_PER_H));
  const tS = (2 * dS) / Math.max(vb, 0.1);
  const dR = m05 - dS;
  const dQ = m2 - m05;
  const dP = zone - m2;
  const pickup = pickupFor(vc);
  const dc = spanKm - pickup.d - zone;
  if (dP <= 0 || dc < 0) return null;
  const P = decel(vc, va, dP);
  const Q = decel(va, vb, dQ);
  return { vc, pickup, va, bP: P.b, tP: P.t, dP, vb, bQ: Q.b, tQ: Q.t, dQ, tR: dR / Math.max(vb, 0.1), dR, tS, dS, t1: pickup.t, d1: pickup.d, tc: dc / vc, dc };
}
const totalH = (p: Profile) => p.t1 + p.tc + p.tP + p.tQ + p.tR + p.tS;

/** The fastest profile the section allows at or below cruise speed `target` (short sections never reach it). */
function fastestProfile(spanKm: number, target: number): Profile | null {
  let hi = target;
  while (hi > 5 && !profileAt(spanKm, hi)) hi *= 0.97;
  return profileAt(spanKm, hi);
}

/** How long a train takes over a section at line speed: pick-up, cruise, braking from 15 km out (ms). */
export function naturalRunMs(spanKm: number, catchingUp = false, ghat = false): number {
  const span = Math.max(0.01, spanKm);
  const p = fastestProfile(span, ghat ? GHAT_CRUISE_KMH : catchingUp ? CATCH_UP_CRUISE_KMH : CRUISE_KMH);
  return Math.round((p ? totalH(p) : span / 30) * 3_600_000);
}

/**
 * Running time over a section by the curve Surya's printed timetables were built from (ms). Timetables use this,
 * never naturalRunMs, so their times (and the times on booked tickets) stay fixed when the live running curve
 * changes; the timetable's spare minutes absorb the difference.
 */
export function timetableRunMs(spanKm: number, ghat = false): number {
  const span = Math.max(0.01, spanKm);
  const p = legacyFastestProfile(span, ghat ? GHAT_CRUISE_KMH : CRUISE_KMH);
  return Math.round((p ? legacyTotalH(p) : span / 30) * 3_600_000);
}

/**
 * How a train moves through one section when no GPS is available. It picks up speed quickly and smoothly after
 * leaving the station, cruises (with gentle rises and dips, larger on a ghat), and from 15 km before the next
 * station brakes firmly down to an approach speed, then stops firmly at the platform. The cruise speed is the one
 * that covers exactly `spanKm` in exactly `durationMs`, so the train always reaches the next station at its
 * expected time. Speeds are estimates, not measurements.
 */
export function sectionMotion(
  spanKm: number,
  durationMs: number,
  elapsedMs: number,
  catchingUp = false,
  /** Whether this is a real ghat section (see isGhatSection); never guessed from the timetable. */
  ghat = false,
): SectionMotion {
  const T = Math.max(1, durationMs) / 3_600_000; // hours
  const t = Math.min(Math.max(0, elapsedMs), durationMs) / 3_600_000;
  const span = Math.max(0.01, spanKm);

  // The fastest cruise speed this section allows (short sections never reach line speed).
  let p = fastestProfile(span, ghat ? GHAT_CRUISE_KMH : catchingUp ? CATCH_UP_CRUISE_KMH : CRUISE_KMH);
  let hi = p?.vc ?? 5;
  // Find the cruise speed whose run takes exactly T. Slower cruise → longer run, so bisect.
  let stretch = 1; // > 1 only when even the fastest run is too slow: the profile is then squeezed to fit T.
  if (!p) {
    const vc = span / T;
    p = { vc, pickup: { segs: [], vs: vc, tau: 0, vinf: vc, tTaper: 0, dTaper: 0, t: 0, d: 0 }, va: vc, bP: 0, tP: 0, dP: 0, vb: vc, bQ: 0, tQ: 0, dQ: 0, tR: 0, dR: 0, tS: 0, dS: 0, t1: 0, d1: 0, tc: T, dc: span };
  } else if (totalH(p) >= T) {
    stretch = totalH(p) / T;
  } else {
    let lo = 1;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      const q = profileAt(span, mid, true);
      if (q && totalH(q) > T) lo = mid;
      else hi = mid;
    }
    p = profileAt(span, hi, true) ?? p;
  }

  const tt = t * stretch; // time along the profile
  // With time in hand the train does not trundle along at one low speed: like a real train it runs fast on the
  // open line and slows for speed restrictions (curves, bridges, towns, level crossings), averaging the speed the
  // stretch needs. The faster stretches stay under line speed; a short run varies less.
  const lineV = ghat ? GHAT_CRUISE_KMH : catchingUp ? CATCH_UP_CRUISE_KMH : CRUISE_KMH;
  const wave = !ghat && stretch === 1 ? Math.min(0.25, Math.max(0, (lineV - p.vc) / p.vc)) * Math.min(1, (p.tc * 60) / 8) : 0;
  let restricted = false;
  const amp = ghat ? 0.12 : 0.017;
  const cycles = Math.max(1, Math.round((p.tc * 60) / (ghat ? 4 : 9))); // whole cycles, so dips and rises cancel out
  const w = (2 * Math.PI * cycles) / Math.max(p.tc, 1e-9);
  let km: number;
  let v: number;
  let phase: SectionPhase;
  const e1 = p.t1;
  const ec = e1 + p.tc;
  const eP = ec + p.tP;
  const eQ = eP + p.tQ;
  const eR = eQ + p.tR;
  if (tt <= 0) {
    // Still standing at the platform.
    v = 0;
    km = 0;
    phase = "ACCELERATING";
  } else if (tt < e1) {
    ({ v, km } = pickupAt(p.pickup, tt));
    phase = "ACCELERATING";
  } else if (tt < ec) {
    const u = tt - e1;
    if (wave > 0.03) {
      // Mostly near `top`, dipping for restrictions; whole waves, so the stretch still takes exactly its time.
      const top = p.vc * (1 + wave);
      const drop = (top - p.vc) / 0.375;
      const ww = (2 * Math.PI * Math.max(1, Math.round((p.tc * 60) / 8))) / Math.max(p.tc, 1e-9);
      const th = ww * u + WAVE_START;
      const b = (1 - Math.cos(th)) / 2;
      v = top - drop * b * b;
      km = p.d1 + top * u - drop * (0.375 * u - (Math.sin(th) - Math.sin(WAVE_START)) / (2 * ww) + (Math.sin(2 * th) - Math.sin(2 * WAVE_START)) / (16 * ww));
      restricted = wave > 0.08 && b * b > 0.6;
    } else {
      v = p.vc * (1 + amp * Math.sin(w * u));
      km = p.d1 + p.vc * u + (p.vc * amp * (1 - Math.cos(w * u))) / w;
    }
    phase = "CRUISING";
  } else if (tt < eP) {
    const u = tt - ec;
    v = p.vc - p.bP * u;
    km = p.d1 + p.dc + p.vc * u - (p.bP * u * u) / 2;
    phase = "BRAKING";
  } else if (tt < eQ) {
    const u = tt - eP;
    v = p.va - p.bQ * u;
    km = p.d1 + p.dc + p.dP + p.va * u - (p.bQ * u * u) / 2;
    phase = "BRAKING";
  } else if (tt < eR) {
    v = p.vb;
    km = p.d1 + p.dc + p.dP + p.dQ + p.vb * (tt - eQ);
    phase = "BRAKING";
  } else {
    // The last metres: from 10 km/h to a stand, evenly.
    const left = Math.max(0, totalH(p) - tt);
    const f = p.tS > 0 ? left / p.tS : 0;
    v = p.vb * f;
    km = span - p.dS * f * f;
    phase = "BRAKING";
  }
  v *= stretch;
  return { km: Math.min(spanKm, Math.max(0, km)), speedKmh: Math.min(catchingUp ? MAX_TRAIN_SPEED_KMH : CRUISE_KMH + 3, Math.max(0, Math.round(v))), phase, ghat, ...(restricted ? { restricted } : {}) };
}

/**
 * A stop out on the line between two stations: at a signal while the line ahead is busy, or in a halt's passing
 * loop while another train crosses or overtakes. `km` is measured from the section's first station.
 */
export interface LineStop {
  km: number;
  ms: number;
}

const lineStopKm = (spanKm: number, stop: LineStop) => Math.min(Math.max(0.5, stop.km), Math.max(0.5, spanKm - 0.5));

/** Line-speed time for a section with a stop on the line: two runs (each with its own pick-up and braking) and the wait. */
export function lineStopRunMs(spanKm: number, stop: LineStop, catchingUp = false, ghat = false): number {
  const d1 = lineStopKm(spanKm, stop);
  return naturalRunMs(d1, catchingUp, ghat) + naturalRunMs(Math.max(0.01, spanKm - d1), catchingUp, ghat) + stop.ms;
}

/** When, after leaving the first station, the train reaches the stop on the line (ms), splitting the running time by distance and speed. */
export function lineStopArrivalMs(spanKm: number, durationMs: number, stop: LineStop, catchingUp = false, ghat = false): number {
  const d1 = lineStopKm(spanKm, stop);
  const n1 = naturalRunMs(d1, catchingUp, ghat);
  const n2 = naturalRunMs(Math.max(0.01, spanKm - d1), catchingUp, ghat);
  const run = Math.max(1, durationMs - stop.ms);
  return Math.round((run * n1) / (n1 + n2));
}

/** sectionMotion for a section with a stop on the line: runs to the stop, stands there, then picks up again. */
export function sectionMotionWithStop(
  spanKm: number,
  durationMs: number,
  elapsedMs: number,
  catchingUp = false,
  ghat = false,
  stop?: LineStop | null,
): SectionMotion {
  if (!stop || stop.ms <= 0 || spanKm < 1.5) return sectionMotion(spanKm, durationMs, elapsedMs, catchingUp, ghat);
  const d1 = lineStopKm(spanKm, stop);
  const r1 = lineStopArrivalMs(spanKm, durationMs, stop, catchingUp, ghat);
  const r2 = Math.max(1, durationMs - stop.ms - r1);
  if (elapsedMs < r1) return sectionMotion(d1, r1, elapsedMs, catchingUp, ghat);
  if (elapsedMs < r1 + stop.ms) return { km: d1, speedKmh: 0, phase: "STOPPED", ghat };
  const m = sectionMotion(spanKm - d1, r2, elapsedMs - r1 - stop.ms, catchingUp, ghat);
  return { ...m, km: d1 + m.km };
}


/**
 * When the train reaches `km` into a stretch it runs in `durationMs` (ms after leaving the first station), on the
 * same speed curve the live position uses (pick-up, line speed, braking, any stop on the line).
 */
export function elapsedAtKm(spanKm: number, durationMs: number, km: number, catchingUp = false, ghat = false, stop: LineStop | null = null): number {
  if (durationMs <= 0 || spanKm <= 0) return 0;
  const target = Math.min(Math.max(0, km), spanKm);
  let lo = 0;
  let hi = durationMs;
  for (let i = 0; i < 40 && hi - lo > 500; i++) {
    const mid = (lo + hi) / 2;
    if (sectionMotionWithStop(spanKm, durationMs, mid, catchingUp, ghat, stop).km < target) lo = mid;
    else hi = mid;
  }
  return Math.round(hi);
}
