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
 * faster train may overtake there. The function is pure: the same runs give the same plan.
 */

export type Tracks = 1 | 2 | 4;

export type HoldKind = "CROSSING" | "PRECEDENCE" | "FOLLOWING";

export const HOLD_LABELS: Record<HoldKind, string> = {
  CROSSING: "Waiting for a crossing train",
  PRECEDENCE: "Giving way to another train",
  FOLLOWING: "Waiting for the line ahead to clear",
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
  stats: { runs: number; sectionsUsed: number; holds: number; crossings: number; precedences: number; following: number; heldMinutes: number; maxHoldMinutes: number };
}

export interface LineOptions {
  /** 1 = single line, 2 = double line, 4 = two lines each way, for the section between two station codes. */
  tracksOf: (a: string, b: string) => Tracks;
  headwayMs?: number;
  crossingMarginMs?: number;
  /** Sections at least this long have passing loops: overtaking is allowed there (default 30 km). */
  overtakeLoopKm?: number;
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
function lowerBound(occ: Occ[], t: number): number {
  let lo = 0;
  let hi = occ.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (occ[mid]!.enter < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export function planLine(input: PlanRun[], opts: LineOptions): LinePlanResult {
  const H = opts.headwayMs ?? 4 * 60_000;
  const M = opts.crossingMarginMs ?? 3 * 60_000;
  const loopKm = opts.overtakeLoopKm ?? 30;
  const runs = [...input].sort(
    (a, b) => trainPriority(a.type) - trainPriority(b.type) || (a.stops[0]?.dep ?? 0) - (b.stops[0]?.dep ?? 0) || a.key.localeCompare(b.key),
  );
  const sections = new Map<string, Section>();
  const plans = new Map<string, RunPlan>();
  const planOf = (k: string) => {
    let p = plans.get(k);
    if (!p) plans.set(k, (p = { holds: [], passes: [] }));
    return p;
  };
  const stats = { runs: runs.length, sectionsUsed: 0, holds: 0, crossings: 0, precedences: 0, following: 0, heldMinutes: 0, maxHoldMinutes: 0 };

  for (const run of runs) {
    let shift = 0;
    for (let i = 0; i + 1 < run.stops.length; i++) {
      const a = run.stops[i]!;
      const b = run.stops[i + 1]!;
      const leave = a.dep ?? a.arr;
      const reach = b.arr ?? b.dep;
      if (leave === null || reach === null) continue;
      const dur = Math.max(60_000, reach - leave);
      const desired = leave + shift;
      const key = sectionKey(a.code, b.code);
      const dir: 1 | -1 = a.code < b.code ? 1 : -1;
      const canOvertake = a.km !== undefined && b.km !== undefined && Math.abs(b.km - a.km) >= loopKm;
      let sec = sections.get(key);
      if (!sec) sections.set(key, (sec = { tracks: opts.tracksOf(a.code, b.code), lanes: new Map() }));
      const single = sec.tracks === 1;

      // Earliest entry at or after `desired` that clashes with nobody already planned on that track.
      const earliest = (lane: Lane): { t: number; blocker: Occ | null } => {
        let t = desired;
        let blocker: Occ | null = null;
        for (;;) {
          let need = 0;
          let by: Occ | null = null;
          const from = lowerBound(lane.occ, t - Math.max(lane.maxDur, dur) - H - M);
          for (let k = from; k < lane.occ.length; k++) {
            const o = lane.occ[k]!;
            if (o.enter > t + dur + H + M) break;
            let n = 0;
            if (o.dir === dir) {
              if (canOvertake) {
                // Only the gap at each end matters: push past whichever end is too close, until both are clear.
                let x = t;
                for (let r = 0; r < 4; r++) {
                  if (Math.abs(x - o.enter) < H) x = o.enter + H;
                  else if (Math.abs(x + dur - o.exit) < H) x = o.exit + H - dur;
                  else break;
                }
                if (x > t) n = x;
              } else {
                const ok = t >= o.enter ? t >= o.enter + H && t + dur >= o.exit + H : o.enter >= t + H && o.exit >= t + dur + H;
                if (!ok) n = Math.max(o.enter + H, o.exit + H - dur);
              }
            } else if (single) {
              if (!(t >= o.exit + M || t + dur + M <= o.enter)) n = o.exit + M;
            }
            if (n > need) {
              need = n;
              by = o;
            }
          }
          if (!by) return { t, blocker };
          t = need;
          blocker = by;
        }
      };
      let lane: Lane | null = null;
      let t = Infinity;
      let blocker: Occ | null = null;
      for (const l of lanesFor(sec, dir)) {
        const r = earliest(l);
        if (r.t < t) {
          t = r.t;
          blocker = r.blocker;
          lane = l;
        }
      }

      if (t > desired && blocker) {
        const minutes = Math.ceil((t - desired) / 60_000);
        const kind: HoldKind = blocker.dir !== dir ? "CROSSING" : blocker.enter >= desired ? "PRECEDENCE" : "FOLLOWING";
        const other: OtherTrain = { key: blocker.run.key, number: blocker.run.number, name: blocker.run.name };
        planOf(run.key).holds.push({ stopIndex: i, code: a.code, minutes, ms: t - desired, kind, other, departAt: t, toCode: b.code });
        // The other train passes this station while this one waits: where it is in that train's run.
        if (kind !== "FOLLOWING") {
          const j = blocker.run.stops.findIndex((s) => s.code === a.code);
          if (j >= 0) planOf(blocker.run.key).passes.push({ stopIndex: j, code: a.code, kind, other: { key: run.key, number: run.number, name: run.name }, at: kind === "CROSSING" ? blocker.exit : blocker.enter });
        }
        stats.holds++;
        stats.heldMinutes += minutes;
        stats.maxHoldMinutes = Math.max(stats.maxHoldMinutes, minutes);
        if (kind === "CROSSING") stats.crossings++;
        else if (kind === "PRECEDENCE") stats.precedences++;
        else stats.following++;
        shift += t - desired;
      }

      const occ: Occ = { enter: t, exit: t + dur, dir, run, fromIndex: i };
      lane!.occ.splice(lowerBound(lane!.occ, t), 0, occ);
      lane!.maxDur = Math.max(lane!.maxDur, dur);
    }
  }
  stats.sectionsUsed = sections.size;
  return { runs: plans, stats };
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
