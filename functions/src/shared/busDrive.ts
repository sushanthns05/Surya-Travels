import { busMotionAt, seededRandom, type BusRunSeg } from "./busRun";

/**
 * How the bus drives between two points of its run: it pulls away, cruises, brakes for every speed bump, toll plaza,
 * railway crossing and sharp bend on its road, and sometimes has to stop at a red signal. When it starts and arrives is
 * fixed by the run (busRun.ts); this only decides how it moves in between, so no arrival time depends on it.
 */

/** S traffic signal, B speed bump, T toll plaza, L railway level crossing, C sharp bend, H hairpin. */
export type RoadMarkKind = "S" | "B" | "T" | "L" | "C" | "H";
/** Road km from the first stop, and what is there. */
export type RoadMark = [km: number, kind: RoadMarkKind];

export interface BusDrive {
  km: number;
  speedKmh: number;
  seg: BusRunSeg | null;
  /** The signal the bus is waiting at, or what it is slowing down for. */
  at: { km: number; kind: RoadMarkKind; waiting: boolean } | null;
}

/** Speed the bus passes each at (km/h). */
const PASS_KMH: Record<RoadMarkKind, number> = { S: 35, B: 14, T: 10, L: 15, C: 30, H: 18 };
/** ...and when it is short of time: a driver running late still slows for each, only less. */
const HURRY_KMH: Record<RoadMarkKind, number> = { S: 60, B: 55, T: 30, L: 35, C: 75, H: 45 };
const RED_CHANCE = 0.4;
const ACCEL = 0.7; // m/s²
const BRAKE = 0.9;
/** Top cruise speed; stretches vary up to 8% around the cruise speed, so never over 95 km/h. */
const MAX_CRUISE = 88 / 3.6;

interface Node {
  x: number; // m from the start of the stretch
  v: number; // fastest it may be passed (m/s)
  wait: number; // s standing here
  mark: RoadMark | null;
  /** Share of the cruise speed driven from here to the next one. */
  f: number;
}
interface Plan {
  nodes: Node[];
  speed: number[]; // m/s at each node
  peak: number[]; // m/s reached between node i and i + 1
  arrive: number[]; // s from the start
}

/** Speeds and times for a cruise speed. */
function drive(nodes: Node[], cruise: number): Plan & { total: number } {
  const n = nodes.length;
  const speed = nodes.map((p, i) => Math.min(p.v, cruise * p.f, i > 0 ? cruise * nodes[i - 1]!.f : Infinity));
  for (let i = 1; i < n; i++) speed[i] = Math.min(speed[i]!, Math.sqrt(speed[i - 1]! ** 2 + 2 * ACCEL * (nodes[i]!.x - nodes[i - 1]!.x)));
  for (let i = n - 2; i >= 0; i--) speed[i] = Math.min(speed[i]!, Math.sqrt(speed[i + 1]! ** 2 + 2 * BRAKE * (nodes[i + 1]!.x - nodes[i]!.x)));
  const peak: number[] = [];
  const arrive = [0];
  for (let i = 0; i + 1 < n; i++) {
    const d = nodes[i + 1]!.x - nodes[i]!.x;
    const a = speed[i]!;
    const b = speed[i + 1]!;
    const free = Math.sqrt((2 * ACCEL * BRAKE * d + BRAKE * a * a + ACCEL * b * b) / (ACCEL + BRAKE));
    const p = Math.max(a, b, Math.min(free, cruise * nodes[i]!.f));
    peak.push(p);
    const even = Math.max(0, d - (p * p - a * a) / (2 * ACCEL) - (p * p - b * b) / (2 * BRAKE));
    arrive.push(arrive[i]! + nodes[i]!.wait + (p - a) / ACCEL + (p > 0 ? even / p : 0) + (p - b) / BRAKE);
  }
  return { nodes, speed, peak, arrive, total: arrive[n - 1]! };
}

/** `v0`, `v1`: speed at the two ends (m/s), standing unless the bus rolls out of or into slow traffic. */
function planFor(seg: BusRunSeg, marks: RoadMark[], seed: string, v0: number, v1: number): Plan | null {
  const D = (seg.km1 - seg.km0) * 1000;
  const T = (seg.t1 - seg.t0) / 1000;
  if (D < 60 || T <= 0) return null;
  const vary = (x: number) => 0.92 + 0.16 * seededRandom(`${seed}|v|${Math.round(x)}`);
  const nodes: Node[] = [{ x: 0, v: v0, wait: 0, mark: null, f: vary(seg.km0 * 1000) }];
  const add = (x: number, v: number, wait: number, mark: RoadMark | null) => {
    // Open road: the speed drifts a little every few kilometres.
    for (let from = nodes[nodes.length - 1]!.x; x - from > 4500; ) {
      from += 3000;
      nodes.push({ x: from, v: Infinity, wait: 0, mark: null, f: vary(seg.km0 * 1000 + from) });
    }
    nodes.push({ x, v, wait, mark, f: vary(seg.km0 * 1000 + x) });
  };
  for (const m of marks) {
    const x = (m[0] - seg.km0) * 1000;
    if (x < 30 || x > D - 30 || x - nodes[nodes.length - 1]!.x < 1) continue;
    const key = `${seed}|red|${m[0].toFixed(3)}`;
    const red = m[1] === "S" && seededRandom(key) < RED_CHANCE;
    // At a red signal the bus stands at the stop line, a little before it.
    add(red ? Math.max(nodes[nodes.length - 1]!.x + 1, x - 10) : x, red ? 0 : PASS_KMH[m[1]] / 3.6, red ? 12 + 38 * seededRandom(`${key}|s`) : 0, m);
  }
  add(D, v1, 0, null);
  // Short of time, the driver takes everything a little faster, and only as much as is needed. Signals turn green
  // before it comes to real hurrying.
  const hurry = (h: number) => {
    for (const p of nodes) if (p.mark && !p.wait) p.v = (PASS_KMH[p.mark[1]] + h * (HURRY_KMH[p.mark[1]] - PASS_KMH[p.mark[1]])) / 3.6;
    return drive(nodes, MAX_CRUISE).total <= T;
  };
  const SOME = 0.3;
  let fits = hurry(0);
  if (!fits) {
    let most = SOME;
    fits = hurry(SOME);
    for (const p of nodes) {
      if (fits) break;
      if (!p.wait) continue;
      p.wait = 0;
      fits = hurry(SOME);
    }
    // A bus making up a lot of time gets more out of each still, but always eases off.
    if (!fits) fits = hurry((most = 1)) || hurry((most = 1.5));
    if (!fits) return null;
    let least = 0;
    for (let i = 0; i < 12; i++) {
      const mid = (least + most) / 2;
      if (hurry(mid)) most = mid;
      else least = mid;
    }
    hurry(most);
  }
  // The cruise speed that arrives exactly on the run's time.
  let lo = 0.2;
  let hi = MAX_CRUISE;
  if (drive(nodes, lo).total < T) return null;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (drive(nodes, mid).total > T) lo = mid;
    else hi = mid;
  }
  return drive(nodes, hi);
}

const plans = new WeakMap<BusRunSeg, { marks: RoadMark[]; seed: string; plan: Plan | null }>();

const crawlSpeed = (g: BusRunSeg | undefined) => (g?.kind === "CRAWL" ? ((g.km1 - g.km0) * 1e6) / (g.t1 - g.t0) : 0);

/** Where the bus is on its run at time `t`, driving the real road. `seed` is the bus and date, as for the run. */
export function busDriveAt(segs: BusRunSeg[], marks: RoadMark[], seed: string, t: number): BusDrive {
  const plain = busMotionAt(segs, t);
  const seg = plain.seg;
  if (!seg || seg.kind !== "MOVE") return { ...plain, at: null };
  let known = plans.get(seg);
  if (!known || known.marks !== marks || known.seed !== seed) {
    const i = segs.indexOf(seg);
    plans.set(seg, (known = { marks, seed, plan: planFor(seg, marks, seed, crawlSpeed(segs[i - 1]), crawlSpeed(segs[i + 1])) }));
  }
  const plan = known.plan;
  const e = (t - seg.t0) / 1000;
  if (!plan) {
    // No room to brake and pull away properly: an even speed, eased at both ends.
    const T = (seg.t1 - seg.t0) / 1000;
    const D = (seg.km1 - seg.km0) * 1000;
    const r = T * 0.12;
    const p = D / (T - r);
    const v = p * Math.min(1, e / r, (T - e) / r);
    const x = e < r ? (p * e * e) / (2 * r) : e > T - r ? D - (p * (T - e) ** 2) / (2 * r) : p * (e - r / 2);
    return { km: seg.km0 + x / 1000, speedKmh: Math.round(v * 3.6), seg, at: null };
  }
  const { nodes, speed, peak, arrive } = plan;
  let lo = 0;
  let hi = nodes.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (arrive[mid]! <= e) lo = mid;
    else hi = mid;
  }
  const from = nodes[lo]!;
  const to = nodes[lo + 1]!;
  const d = to.x - from.x;
  const s = e - arrive[lo]! - from.wait;
  if (s <= 0) return { km: seg.km0 + from.x / 1000, speedKmh: 0, seg, at: from.mark ? { km: from.mark[0], kind: from.mark[1], waiting: true } : null };
  const a = speed[lo]!;
  const b = speed[lo + 1]!;
  const p = peak[lo]!;
  const up = (p - a) / ACCEL;
  const down = (p - b) / BRAKE;
  const left = arrive[lo + 1]! - e;
  let x: number;
  let v: number;
  if (s < up) {
    v = a + ACCEL * s;
    x = a * s + 0.5 * ACCEL * s * s;
  } else if (left < down) {
    v = b + BRAKE * Math.max(0, left);
    x = d - (b * left + 0.5 * BRAKE * left * left);
  } else {
    v = p;
    x = (p * p - a * a) / (2 * ACCEL) + p * (s - up);
  }
  x = Math.min(d, Math.max(0, x));
  const near = to.mark && d - x < 70 ? to.mark : from.mark && x < 12 ? from.mark : null;
  return { km: seg.km0 + (from.x + x) / 1000, speedKmh: Math.round(v * 3.6), seg, at: near ? { km: near[0], kind: near[1], waiting: false } : null };
}
