/**
 * Line control: makes sure no two Surya trains are on the same stretch of line in a way that cannot happen.
 *
 * The line is a set of sections (the stretch between two consecutive stops). A section is either single line
 * (one track, both directions) or double line (one track per direction). Every run gets a path, highest
 * priority first; when its path would clash with a train already planned on that section, it waits at the
 * station before the section until the clash is gone:
 *
 * - CROSSING: on a single line, a train coming the other way must clear the section first.
 * - PRECEDENCE: a train behind (planned first, so higher priority) needs the section; this one steps aside at the
 *   station and lets it pass.
 * - FOLLOWING: the train ahead in the same direction has not cleared the section yet (minimum headway).
 *
 * Two trains in the same direction stay at least `headwayMs` apart at both ends of a section. On short sections
 * (under `overtakeLoopKm`) trains cannot overtake; longer ones have passing loops at stations along the way, so a
 * faster train may overtake there. Optionally, trains leaving a station towards the same next station (the same
 * line, same direction) are kept `lineGapMs` apart (STATION), and no two trains depart (or arrive) at a station
 * within `stationGapMs`. With limits set, a run that cannot be placed within them is left out (`rejected`).
 *
 * With `periodMs` (one day) the plan is for a timetable that repeats every day: each run stands for that train on
 * every day, and clashes are checked across midnight and against other days' runs of multi-day trains.
 * The function is pure: the same runs give the same plan.
 */

import { stopEpochs } from "./tracking";
import type { Train } from "./types";

export type Tracks = 1 | 2 | 4;

export type HoldKind = "CROSSING" | "PRECEDENCE" | "FOLLOWING" | "STATION";

export const HOLD_LABELS: Record<HoldKind, string> = {
  CROSSING: "Waiting for a crossing train",
  PRECEDENCE: "Giving way to another train",
  FOLLOWING: "Waiting for the line ahead to clear",
  STATION: "Waiting for a clear path out of the station",
};

export interface PlanStop {
  code: string;
  /** Distance from origin, for the section length. */
  km?: number;
  /** Expected epochs (ms) with any reported delay already applied; null at origin (arr) / destination (dep). */
  arr: number | null;
  dep: number | null;
}

export interface PlanRun {
  /** `${trainId}_${startDate}` */
  key: string;
  trainId: string;
  number: string;
  name: string;
  type: string;
  startDate: string;
  stops: PlanStop[];
  /** Planning order before priority: lower goes first (e.g. 0 for each route's first train, 1 for its second). */
  rank?: number;
}

export interface OtherTrain {
  key: string;
  number: string;
  name: string;
}

export interface Hold {
  /** Index of the stop where the train waits (it departs late from here). */
  stopIndex: number;
  code: string;
  /** Extra wait, whole minutes (rounded up) for display. */
  minutes: number;
  /** Extra wait, exact. */
  ms: number;
  kind: HoldKind;
  other: OtherTrain;
  /** Planned departure after the wait. */
  departAt: number;
  /** The section it waits for: this stop → the next. */
  toCode: string;
}

export interface Pass {
  /** Index of the stop where this train passes (or crosses) a train that is waiting there. */
  stopIndex: number;
  code: string;
  kind: HoldKind;
  other: OtherTrain;
  at: number;
}

export interface RunPlan {
  holds: Hold[];
  passes: Pass[];
}

export interface LinePlanResult {
  runs: Map<string, RunPlan>;
  /** Runs left out because they could not be placed within the limits. */
  rejected: string[];
  stats: { runs: number; sectionsUsed: number; holds: number; crossings: number; precedences: number; following: number; station: number; heldMinutes: number; maxHoldMinutes: number };
}

export interface LineOptions {
  /** 1 = single line, 2 = double line, 4 = two lines each way, for the section between two station codes. */
  tracksOf: (a: string, b: string) => Tracks;
  headwayMs?: number;
  crossingMarginMs?: number;
  /** Sections at least this long have passing loops: overtaking is allowed there (default 30 km). */
  overtakeLoopKm?: number;
  /** Minimum gap between two departures (and two arrivals) at the same station (default none). */
  stationGapMs?: number;
  /** Minimum gap between two trains leaving a station towards the same next station (default none). */
  lineGapMs?: number;
  /** Leave a run out if its first departure would move later than this. */
  maxStartShiftMs?: number;
  /** Leave a run out if its waits after the first departure add up to more than this. */
  maxEnRouteHoldMs?: number;
  /**
   * Every train leaves its first station at its timetabled (or reported late) time: its first section is booked
   * for it before anything else is planned, so others give way to it there and it is never held at its origin.
   */
  fixedOrigins?: boolean;
  /** Runs that are never left out, whatever the limits (they take the departure with the least waiting). */
  mandatory?: (r: PlanRun) => boolean;
  /** How much later a run may be moved to start, to find a departure that fits (tried in `startStepMs` steps). */
  startWindowMs?: (r: PlanRun) => number;
  startStepMs?: number;
  /** Plan a timetable that repeats with this period (one day); clashes are checked across it. */
  periodMs?: number;
}

/** Lower number = higher priority. */
export function trainPriority(type: string): number {
  const t = type.toLowerCase();
  if (t.includes("superfast")) return 1;
  if (t.includes("express")) return 2;
  if (t.includes("mail") || t.includes("intercity")) return 3;
  if (t.includes("passenger") || t.includes("local")) return 5;
  return 4;
}

export const sectionKey = (a: string, b: string) => (a < b ? `${a}_${b}` : `${b}_${a}`);

interface Occ {
  enter: number;
  exit: number;
  /** +1 when travelling in the key's order (lower code → higher code), −1 otherwise. */
  dir: 1 | -1;
  run: PlanRun;
  /** Index in run.stops of the stop the train leaves to enter the section. */
  fromIndex: number;
}

interface Lane {
  occ: Occ[]; // sorted by enter
  maxDur: number;
}

interface Section {
  tracks: Tracks;
  lanes: Map<string, Lane>;
}

/** The tracks a train in direction `dir` may use: the single line, its own line, or either of its two lines. */
function lanesFor(sec: Section, dir: 1 | -1): Lane[] {
  const ids = sec.tracks === 1 ? ["S"] : sec.tracks === 2 ? [String(dir)] : [`${dir}a`, `${dir}b`];
  return ids.map((id) => {
    let l = sec.lanes.get(id);
    if (!l) sec.lanes.set(id, (l = { occ: [], maxDur: 0 }));
    return l;
  });
}

/** First index whose enter >= t. */
function lowerBound(occ: { enter: number }[], t: number): number {
  let lo = 0;
  let hi = occ.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (occ[mid]!.enter < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Calls fn for every item whose enter (moved by a whole number of periods) falls in [lo, hi]. */
function visit<T extends { enter: number }>(list: T[], lo: number, hi: number, period: number, fn: (o: T, shift: number) => void): void {
  const shifts = period ? [-period, 0, period] : [0];
  for (const sh of shifts) {
    for (let k = lowerBound(list, lo - sh); k < list.length && list[k]!.enter <= hi - sh; k++) fn(list[k]!, sh);
  }
}

interface Mark {
  enter: number;
  run: PlanRun;
}

export function planLine(input: PlanRun[], opts: LineOptions): LinePlanResult {
  const H = opts.headwayMs ?? 4 * 60_000;
  const M = opts.crossingMarginMs ?? 3 * 60_000;
  const G = opts.stationGapMs ?? 0;
  const L = opts.lineGapMs ?? 0;
  const maxStart = opts.maxStartShiftMs ?? Infinity;
  const maxEnRoute = opts.maxEnRouteHoldMs ?? Infinity;
  const rejected: string[] = [];
  const P = opts.periodMs ?? 0;
  const norm = (x: number) => (P ? ((x % P) + P) % P : x);
  const loopKm = opts.overtakeLoopKm ?? 30;
  const runs = [...input].sort(
    (a, b) => (a.rank ?? 0) - (b.rank ?? 0) || trainPriority(a.type) - trainPriority(b.type) || (a.stops[0]?.dep ?? 0) - (b.stops[0]?.dep ?? 0) || a.key.localeCompare(b.key),
  );
  const sections = new Map<string, Section>();
  const departures = new Map<string, Mark[]>();
  const lineDepartures = new Map<string, Mark[]>();
  const arrivals = new Map<string, Mark[]>();
  const marks = (m: Map<string, Mark[]>, code: string) => {
    let l = m.get(code);
    if (!l) m.set(code, (l = []));
    return l;
  };
  const addMark = (list: Mark[], at: number, run: PlanRun) => {
    const mk = { enter: norm(at), run };
    list.splice(lowerBound(list, mk.enter), 0, mk);
  };
  const plans = new Map<string, RunPlan>();
  const planOf = (k: string) => {
    let p = plans.get(k);
    if (!p) plans.set(k, (p = { holds: [], passes: [] }));
    return p;
  };
  const stats = { runs: runs.length, sectionsUsed: 0, holds: 0, crossings: 0, precedences: 0, following: 0, station: 0, heldMinutes: 0, maxHoldMinutes: 0 };

  // Fixed origins: book every train's first section at its own time first.
  if (opts.fixedOrigins) {
    for (const run of runs) {
      const a = run.stops[0];
      const b = run.stops[1];
      const leave = a?.dep ?? a?.arr ?? null;
      const reach = b ? (b.arr ?? b.dep) : null;
      if (!a || !b || leave === null || reach === null) continue;
      const dur = Math.max(60_000, reach - leave);
      const key = sectionKey(a.code, b.code);
      const dir: 1 | -1 = a.code < b.code ? 1 : -1;
      let sec = sections.get(key);
      if (!sec) sections.set(key, (sec = { tracks: opts.tracksOf(a.code, b.code), lanes: new Map() }));
      const lanes = lanesFor(sec, dir);
      // On four-track line, the line with fewer trains around this time.
      const busy = (l: Lane) => l.occ.filter((o) => o.enter < norm(leave) + dur && o.enter + l.maxDur > norm(leave)).length;
      const ln = lanes.reduce((x, y) => (busy(y) < busy(x) ? y : x));
      const occ: Occ = { enter: norm(leave), exit: norm(leave) + dur, dir, run, fromIndex: 0 };
      ln.occ.splice(lowerBound(ln.occ, occ.enter), 0, occ);
      ln.maxDur = Math.max(ln.maxDur, dur);
      addMark(marks(departures, a.code), leave, run);
      addMark(marks(arrivals, b.code), leave + dur, run);
      addMark(marks(lineDepartures, `${a.code}>${b.code}`), leave, run);
    }
  }

  const attempt = (run: PlanRun, startShift: number, mandatory: boolean) => {
    let shift = startShift;
    let enRoute = 0;
    let ok = true;
    // Nothing is committed until the whole run fits, so a run left out leaves no trace.
    const commits: (() => void)[] = [];
    for (let i = 0; i + 1 < run.stops.length; i++) {
      const a = run.stops[i]!;
      const b = run.stops[i + 1]!;
      const leave = a.dep ?? a.arr;
      const reach = b.arr ?? b.dep;
      if (leave === null || reach === null) continue;
      if (i === 0 && opts.fixedOrigins) continue; // already booked at its own time
      const dur = Math.max(60_000, reach - leave);
      const desired = leave + shift;
      const key = sectionKey(a.code, b.code);
      const dir: 1 | -1 = a.code < b.code ? 1 : -1;
      const canOvertake = a.km !== undefined && b.km !== undefined && Math.abs(b.km - a.km) >= loopKm;
      let sec = sections.get(key);
      if (!sec) sections.set(key, (sec = { tracks: opts.tracksOf(a.code, b.code), lanes: new Map() }));
      const single = sec.tracks === 1;
      const depList = marks(departures, a.code);
      const arrList = marks(arrivals, b.code);
      const lineList = marks(lineDepartures, `${a.code}>${b.code}`);

      // Earliest departure at or after `desired` that clashes with nobody already planned: on that track, and
      // in the departure slots at this station and the arrival slots at the next.
      const earliest = (lane: Lane): { t: number; blocker: PlanRun | null; kind: HoldKind } => {
        let t = desired;
        let blocker: PlanRun | null = null;
        let kind: HoldKind = "FOLLOWING";
        for (;;) {
          let need = 0;
          let by: PlanRun | null = null;
          let byKind: HoldKind = "FOLLOWING";
          const tn = norm(t);
          const base = t - tn; // add back to compare in absolute time
          visit(lane.occ, tn - Math.max(lane.maxDur, dur) - H - M, tn + dur + H + M, P, (o, sh) => {
            const e1 = o.enter + sh + base;
            const e2 = o.exit + sh + base;
            let n = 0;
            if (o.dir === dir) {
              if (canOvertake) {
                let x = t;
                for (let r = 0; r < 4; r++) {
                  if (Math.abs(x - e1) < H) x = e1 + H;
                  else if (Math.abs(x + dur - e2) < H) x = e2 + H - dur;
                  else break;
                }
                if (x > t) n = x;
              } else {
                const ok = t >= e1 ? t >= e1 + H && t + dur >= e2 + H : e1 >= t + H && e2 >= t + dur + H;
                if (!ok) n = Math.max(e1 + H, e2 + H - dur);
              }
            } else if (single) {
              if (!(t >= e2 + M || t + dur + M <= e1)) n = e2 + M;
            }
            if (n > need) {
              need = n;
              by = o.run;
              byKind = o.dir !== dir ? "CROSSING" : e1 >= desired ? "PRECEDENCE" : "FOLLOWING";
            }
          });
          if (L) visit(lineList, tn - L, tn + L, P, (m, sh) => {
            const x = m.enter + sh + base;
            if (Math.abs(t - x) < L && x + L > need) {
              need = x + L;
              by = m.run;
              byKind = "STATION";
            }
          });
          if (G) visit(depList, tn - G, tn + G, P, (m, sh) => {
            const x = m.enter + sh + base;
            if (Math.abs(t - x) < G && x + G > need) {
              need = x + G;
              by = m.run;
              byKind = "STATION";
            }
          });
          const an = norm(t + dur);
          const abase = t + dur - an;
          if (G) visit(arrList, an - G, an + G, P, (m, sh) => {
            const y = m.enter + sh + abase;
            if (Math.abs(t + dur - y) < G && y + G - dur > need) {
              need = y + G - dur;
              by = m.run;
              byKind = "STATION";
            }
          });
          if (!by) return { t, blocker, kind };
          t = need;
          blocker = by;
          kind = byKind;
        }
      };
      let lane: Lane | null = null;
      let t = Infinity;
      let blocker: PlanRun | null = null;
      let kind: HoldKind = "FOLLOWING";
      for (const l of lanesFor(sec, dir)) {
        const r = earliest(l);
        if (r.t < t) {
          t = r.t;
          blocker = r.blocker;
          kind = r.kind;
          lane = l;
        }
      }

      // At the origin the wait is measured from the timetabled departure (a later start counts as a wait).
      const from = i === 0 ? leave : desired;
      if (t > from && (blocker || i === 0)) {
        if (i === 0 ? t - leave > maxStart : enRoute + (t - desired) > maxEnRoute) {
          ok = false;
          if (!mandatory) break;
        }
        if (i > 0) enRoute += t - desired;
        const by: PlanRun = blocker ?? run;
        const k = kind;
        const minutes = Math.ceil((t - from) / 60_000);
        const hold: Hold = { stopIndex: i, code: a.code, minutes, ms: t - from, kind: k, other: { key: by.key, number: by.number, name: by.name }, departAt: t, toCode: b.code };
        commits.push(() => {
          planOf(run.key).holds.push(hold);
          // The other train passes this station while this one waits: where it is in that train's run.
          if ((k === "CROSSING" || k === "PRECEDENCE") && by !== run) {
            const j = by.stops.findIndex((x) => x.code === hold.code);
            if (j >= 0) planOf(by.key).passes.push({ stopIndex: j, code: hold.code, kind: k, other: { key: run.key, number: run.number, name: run.name }, at: hold.departAt });
          }
          stats.holds++;
          stats.heldMinutes += minutes;
          stats.maxHoldMinutes = Math.max(stats.maxHoldMinutes, minutes);
          if (k === "CROSSING") stats.crossings++;
          else if (k === "PRECEDENCE") stats.precedences++;
          else if (k === "STATION") stats.station++;
          else stats.following++;
        });
        shift += t - desired;
      }

      const ln = lane!;
      const occ: Occ = { enter: norm(t), exit: norm(t) + dur, dir, run, fromIndex: i };
      const tt = t;
      commits.push(() => {
        ln.occ.splice(lowerBound(ln.occ, occ.enter), 0, occ);
        ln.maxDur = Math.max(ln.maxDur, dur);
        addMark(depList, tt, run);
        addMark(arrList, tt + dur, run);
        addMark(lineList, tt, run);
      });
    }
    return { ok, enRoute, commits };
  };

  for (const run of runs) {
    const mandatory = opts.mandatory?.(run) ?? false;
    const window = opts.startWindowMs?.(run) ?? 0;
    const step = opts.startStepMs ?? 5 * 60_000;
    let best: ReturnType<typeof attempt> | null = null;
    for (let s0 = 0; s0 <= window; s0 += step) {
      const tryIt = attempt(run, s0, mandatory);
      if (tryIt.ok) {
        best = tryIt;
        break;
      }
      if (mandatory && (!best || tryIt.enRoute < best.enRoute)) best = tryIt;
    }
    if (!best || (!best.ok && !mandatory)) {
      rejected.push(run.key);
      continue;
    }
    for (const c of best.commits) c();
  }
  stats.sectionsUsed = sections.size;
  return { runs: plans, rejected, stats };
}

/**
 * Expected times for a run once its holds are applied: each hold delays departure from its stop and everything
 * after it. Returns an offset in ms per stop for arrival and departure.
 */
export function holdOffsets(stopCount: number, holds: Pick<Hold, "stopIndex" | "ms">[]): { arr: number[]; dep: number[] } {
  const arr = new Array<number>(stopCount).fill(0);
  const dep = new Array<number>(stopCount).fill(0);
  const at = new Map<number, number>();
  for (const h of holds) at.set(h.stopIndex, (at.get(h.stopIndex) ?? 0) + h.ms);
  let cum = 0;
  for (let i = 0; i < stopCount; i++) {
    arr[i] = cum;
    cum += at.get(i) ?? 0;
    dep[i] = cum;
  }
  return { arr, dep };
}

/** Tracks a section is assumed to have from its traffic: four tracks above 80 trains a day each way, double line
 *  when one track would be busy more than 40% of the day, otherwise single line. */
export function autoTracks(trainsPerDay: number, busyMinutes: number): Tracks {
  if (trainsPerDay / 2 > 80) return 4;
  if (busyMinutes > 0.4 * 1440) return 2;
  return 1;
}

export function sectionLoads(trains: Pick<Train, "stops" | "runningDays">[]): Map<string, { a: string; b: string; trainsPerDay: number; busyMinutes: number }> {
  const out = new Map<string, { a: string; b: string; trainsPerDay: number; busyMinutes: number }>();
  const ref = "2026-12-21";
  for (const t of trains) {
    const f = t.runningDays.length / 7;
    for (let i = 0; i + 1 < t.stops.length; i++) {
      const a = t.stops[i]!;
      const b = t.stops[i + 1]!;
      const k = sectionKey(a.code, b.code);
      const e = stopEpochs(ref, a);
      const z = stopEpochs(ref, b);
      const mins = Math.max(1, ((z.arr ?? z.dep!) - (e.dep ?? e.arr!)) / 60_000) + 3;
      const v = out.get(k) ?? { a: a.code < b.code ? a.code : b.code, b: a.code < b.code ? b.code : a.code, trainsPerDay: 0, busyMinutes: 0 };
      v.trainsPerDay += f;
      v.busyMinutes += mins * f;
      out.set(k, v);
    }
  }
  return out;
}

