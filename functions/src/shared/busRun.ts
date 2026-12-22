/**
 * How a Surya bus really runs on a given day, without live GPS: it keeps to its timetable the way buses do, a little
 * early on open highway and never leaving a stop before its time, and the road throws things at it (traffic, a toll
 * queue, a check post, road works, rain at night, a level crossing). Everything is fixed for a bus and date, so every
 * visitor sees the same run, and anything unexpected is shown only once it has happened.
 */

export interface BusRunStopIn {
  id: string;
  name: string;
  kind: "BOARDING" | "STOP" | "DROPPING";
  km: number;
  lat: number;
  lng: number;
  /** Timetable arrival / departure (epoch ms); null at the first arrival and the last departure. */
  schArr: number | null;
  schDep: number | null;
  /** State the point is in (a bus crossing into another state stops at the check post). */
  state?: string;
  /** Minutes the timetable allows here (20 for a meal break). */
  haltMin?: number;
  /** In the same city as the previous point (city traffic). */
  sameCity?: boolean;
}

export type BusIncidentCode = "TRAFFIC" | "TOLL" | "CHECKPOST" | "ROAD_WORKS" | "RAIN" | "LEVEL_CROSSING" | "TYRE" | "SIGNAL";

export interface BusIncident {
  code: BusIncidentCode;
  label: string;
  note: string;
  /** Leg: from stop `leg` to stop `leg + 1`. */
  leg: number;
  km: number;
  /** Stopped (a queue, a gate) or crawling (traffic, road works, rain). */
  stop: boolean;
  /** Distance crawled (km), for a crawl. */
  crawlKm: number;
  minutes: number;
  /** When it starts and ends on this run (epoch ms). */
  start: number;
  end: number;
}

export interface BusRunSeg {
  t0: number;
  t1: number;
  km0: number;
  km1: number;
  /** DWELL: standing still (at a stop, or in a queue); MOVE: driving; CRAWL: inching along. */
  kind: "DWELL" | "MOVE" | "CRAWL";
  stop?: number;
  incident?: number;
  /** Cruise speed on open road (km/h), for a MOVE. */
  top?: number;
}

export interface BusRun {
  arr: (number | null)[];
  dep: (number | null)[];
  segs: BusRunSeg[];
  incidents: BusIncident[];
}

const MIN = 60_000;

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** A number in [0, 1) fixed by the text. */
export const seededRandom = (text: string) => (Math.imul(hash(text), 2654435761) >>> 0) / 4_294_967_296;

const INCIDENTS: Record<BusIncidentCode, { label: string; note: (place: string) => string }> = {
  TRAFFIC: { label: "Heavy traffic", note: (p) => `Slow, bumper-to-bumper traffic near ${p}` },
  TOLL: { label: "Queue at the toll plaza", note: (p) => `Waiting in the queue at the toll plaza after ${p}` },
  CHECKPOST: { label: "Interstate check post", note: (p) => `Stopped at the state border check post after ${p} for permit checks` },
  ROAD_WORKS: { label: "Road works, one lane open", note: (p) => `Road works after ${p}: traffic is let through one lane at a time` },
  RAIN: { label: "Heavy rain, driving slowly", note: (p) => `Heavy rain and low visibility after ${p}: the driver has slowed down` },
  LEVEL_CROSSING: { label: "Waiting at a railway level crossing", note: (p) => `The level-crossing gate after ${p} is closed for a train` },
  TYRE: { label: "Stopped for a tyre change", note: (p) => `A tyre is being changed at the roadside after ${p}` },
  SIGNAL: { label: "Stopped at traffic signals", note: (p) => `A long wait at the traffic signals near ${p}` },
};

export const busIncidentInfo = (code: BusIncidentCode) => INCIDENTS[code];

/**
 * What happens on each stretch of this run (the same every time for a bus and date). With `marks`, what is really on
 * the road (busDrive.ts), a toll queue, a closed gate or a long signal happens at a real one, or not at all.
 */
export function busRunIncidents(seed: string, stops: BusRunStopIn[], night: boolean, marks?: readonly (readonly [km: number, kind: string])[]): Omit<BusIncident, "start" | "end">[] {
  const out: Omit<BusIncident, "start" | "end">[] = [];
  const longRun = stops[stops.length - 1]!.km - stops[0]!.km > 250;
  const cap = night && longRun ? 4 : longRun ? 3 : 2;
  for (let i = 0; i + 1 < stops.length && out.length < cap; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    const km = b.km - a.km;
    if (km < 3) continue;
    const r = seededRandom(`${seed}|leg${i}`);
    const r2 = seededRandom(`${seed}|leg${i}|size`);
    const city = !!b.sameCity || a.kind === "BOARDING" || b.kind === "DROPPING";
    let code: BusIncidentCode | null = null;
    if (a.state && b.state && a.state !== b.state && r < 0.7) code = "CHECKPOST";
    else if (city) code = r < (night ? 0.15 : 0.4) ? (r2 < 0.75 ? "TRAFFIC" : "SIGNAL") : null;
    else if (km > 40 && r < 0.16) code = "TOLL";
    else if (night && r < 0.27) code = "RAIN";
    else if (r < 0.33) code = "ROAD_WORKS";
    else if (r < 0.37) code = "LEVEL_CROSSING";
    else if (r < 0.385) code = "TYRE";
    if (!code) continue;
    let at = a.km + km * (0.2 + 0.6 * seededRandom(`${seed}|leg${i}|at`));
    const need = code === "TOLL" ? "T" : code === "LEVEL_CROSSING" ? "L" : code === "SIGNAL" ? "S" : null;
    if (marks && need) {
      const real = marks.filter(([k, kind]) => kind === need && k > a.km + 0.5 && k < b.km - 0.5);
      if (!real.length) continue;
      at = real[Math.floor(seededRandom(`${seed}|leg${i}|at`) * real.length)]![0];
    }
    const crawl = code === "TRAFFIC" || code === "ROAD_WORKS" || code === "RAIN";
    const crawlKm = crawl ? Math.min(km * 0.5, code === "RAIN" ? 6 + 8 * r2 : code === "ROAD_WORKS" ? 1.5 + 2.5 * r2 : 1 + 2 * r2) : 0;
    const crawlKmh = code === "RAIN" ? 30 : code === "ROAD_WORKS" ? 12 : 7;
    const minutes = crawl
      ? Math.round((crawlKm / crawlKmh) * 60)
      : Math.round(code === "CHECKPOST" ? 5 + 8 * r2 : code === "TOLL" ? 3 + 6 * r2 : code === "LEVEL_CROSSING" ? 3 + 5 * r2 : code === "TYRE" ? 15 + 12 * r2 : 2 + 3 * r2);
    out.push({ code, ...INCIDENTS[code], note: INCIDENTS[code].note(a.name), leg: i, km: Math.min(at, b.km - crawlKm - 0.3), stop: !crawl, crawlKm, minutes });
  }
  return out;
}

/** How early the bus gets to a stop when it has time in hand: mostly a minute or two, now and then 5–10 (ms). */
function earlyMs(seed: string, i: number, legMs: number): number {
  const r = seededRandom(`${seed}|early${i}`);
  const r2 = seededRandom(`${seed}|early${i}|n`);
  const min = r < 0.6 ? -1 + 3 * r2 : r < 0.9 ? 2 + 3 * r2 : 5 + 5 * r2;
  return Math.min(min * MIN, legMs * 0.15);
}

/** How long after its time the bus pulls out: half the time at once, half the time a minute or few (late boarders). */
function slipMs(seed: string, i: number, first: boolean): number {
  const r = seededRandom(`${seed}|slip${i}`);
  const r2 = seededRandom(`${seed}|slip${i}|n`);
  return Math.round((r < 0.5 ? (first ? 60 : 30) * r2 : first ? 120 + 180 * r2 : 60 + 120 * r2) * 1000);
}

/** Fastest a bus covers a stretch (ms): 90 km/h on the open road, with time to pull away and stop. */
const fastestMs = (km: number) => (km / 90) * 3_600_000 + 2 * MIN;

export interface BusRunOptions {
  /** Include the early running and departure slips (the real run); off for a forecast from what is known. */
  real: boolean;
  /** Which incidents to include (all when absent). */
  keep?: (inc: Omit<BusIncident, "start" | "end">, index: number) => boolean;
  /** Times already known for the first stops (a forecast starts from the real run). */
  fixed?: { upTo: number; arr: (number | null)[]; dep: (number | null)[] };
}

export function buildBusRun(seed: string, stops: BusRunStopIn[], allIncidents: Omit<BusIncident, "start" | "end">[], o: BusRunOptions): BusRun {
  const n = stops.length;
  const arr: (number | null)[] = new Array(n).fill(null);
  const dep: (number | null)[] = new Array(n).fill(null);
  const segs: BusRunSeg[] = [];
  const incidents: BusIncident[] = [];
  const inc = allIncidents.filter((x, k) => !o.keep || o.keep(x, k));
  for (let i = 0; i < n; i++) {
    const s = stops[i]!;
    const fixedHere = o.fixed && i <= o.fixed.upTo;
    if (i > 0) {
      const a = stops[i - 1]!;
      const t0 = dep[i - 1]!;
      const km = Math.max(0.2, s.km - a.km);
      const sch = s.schArr! - a.schDep!;
      const late = t0 - a.schDep!;
      // A late bus makes up a little on each stretch; one with time in hand gets in a minute or two early.
      const recover = late > 2 * MIN ? Math.min(late, sch * 0.12, 10 * MIN) : 0;
      const early = o.real ? earlyMs(seed, i, sch) : 0;
      const moving = Math.max(fastestMs(km), sch - recover - Math.max(0, late > 2 * MIN ? 0 : early));
      const here = inc.filter((x) => x.leg === i - 1);
      // Drive the stretch, standing or crawling where something happened.
      let t = t0;
      let k = a.km;
      const vNorm = km / moving; // km per ms
      const top = Math.min(95, Math.round(vNorm * 3_600_000 * 1.25));
      for (const x of here) {
        const tA = t + (x.km - k) / vNorm;
        segs.push({ t0: t, t1: tA, km0: k, km1: x.km, kind: "MOVE", top });
        const dur = x.minutes * MIN;
        const end = tA + dur;
        incidents.push({ ...x, start: tA, end });
        segs.push({ t0: tA, t1: end, km0: x.km, km1: x.km + x.crawlKm, kind: x.stop ? "DWELL" : "CRAWL", incident: incidents.length - 1 });
        t = end;
        k = x.km + x.crawlKm;
      }
      let tArr = t + (s.km - k) / vNorm;
      if (fixedHere && o.fixed!.arr[i] != null) tArr = o.fixed!.arr[i]!;
      segs.push({ t0: t, t1: Math.max(t + 1, tArr), km0: k, km1: s.km, kind: "MOVE", top });
      arr[i] = Math.max(t + 1, tArr);
    }
    if (i === n - 1) break;
    const t = arr[i];
    let d: number;
    if (fixedHere && o.fixed!.dep[i] != null) d = o.fixed!.dep[i]!;
    else if (i === 0) d = s.schDep! + (o.real ? slipMs(seed, 0, true) : 0);
    else if (s.kind === "DROPPING") d = t! + 2 * MIN; // passengers get off; the bus goes on
    else {
      // The bus never leaves before its time; a late bus keeps the halt short (a meal break to 10 minutes).
      const late = t! + (s.haltMin ?? 3) * MIN > s.schDep!;
      const halt = late ? ((s.haltMin ?? 0) >= 15 ? 10 : 2) * MIN : MIN;
      const slip = o.real ? slipMs(seed, i, false) : 0;
      d = Math.max(s.schDep! + slip, t! + halt);
    }
    if (i > 0) segs.push({ t0: arr[i]!, t1: d, km0: s.km, km1: s.km, kind: "DWELL", stop: i });
    dep[i] = d;
  }
  return { arr, dep, segs, incidents };
}

/** Where the bus is on a run at time `t`: road km from its first stop and speed (km/h). */
export function busMotionAt(segs: BusRunSeg[], t: number): { km: number; speedKmh: number; seg: BusRunSeg | null } {
  if (!segs.length) return { km: 0, speedKmh: 0, seg: null };
  if (t <= segs[0]!.t0) return { km: segs[0]!.km0, speedKmh: 0, seg: null };
  const seg = segs.find((s) => t >= s.t0 && t < s.t1) ?? null;
  if (!seg) {
    const last = segs[segs.length - 1]!;
    return { km: last.km1, speedKmh: 0, seg: null };
  }
  const T = seg.t1 - seg.t0;
  const D = seg.km1 - seg.km0;
  const e = t - seg.t0;
  if (seg.kind === "DWELL") return { km: seg.km0, speedKmh: 0, seg };
  if (seg.kind === "CRAWL") {
    // Stop and go: moving at walking pace, now and then standing.
    const v = D / T;
    const wob = Math.sin((e / 40_000) * Math.PI * 2);
    const speed = Math.max(0, v * 3_600_000 * (1 + 0.9 * wob));
    const km = seg.km0 + v * e - ((v * 0.9 * 40_000) / (2 * Math.PI)) * (Math.cos((e / 40_000) * Math.PI * 2) - 1);
    return { km: Math.min(seg.km1, Math.max(seg.km0, km)), speedKmh: Math.round(speed), seg };
  }
  // Pull away at about 0.6 m/s², run at an even road speed (a little faster and slower with the road), slow to a stop.
  const a = 0.6e-9; // km per ms²
  const disc = T * T - (4 * D) / a;
  const vc = disc > 0 ? ((T - Math.sqrt(disc)) * a) / 2 : (a * T) / 2;
  const ta = vc / a;
  let km: number;
  let v: number;
  if (e < ta) {
    v = a * e;
    km = 0.5 * a * e * e;
  } else if (e > T - ta) {
    const r = T - e;
    v = a * r;
    km = D - 0.5 * a * r * r;
  } else {
    const tc = T - 2 * ta;
    const waves = Math.max(1, Math.round(tc / 240_000));
    const w = (2 * Math.PI * waves) / Math.max(1, tc);
    const x = e - ta;
    v = vc * (1 + 0.08 * Math.sin(w * x));
    km = 0.5 * a * ta * ta + vc * x + ((vc * 0.08) / w) * (1 - Math.cos(w * x));
  }
  return { km: seg.km0 + Math.min(D, Math.max(0, km)), speedKmh: Math.round(Math.max(0, v) * 3_600_000), seg };
}

/** A point on the route at road km `km` (straight between bus stands). */
export function busPointAtKm(stops: { km: number; lat: number; lng: number }[], km: number): { lat: number; lng: number } {
  if (km <= stops[0]!.km) return { lat: stops[0]!.lat, lng: stops[0]!.lng };
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1]!;
    const b = stops[i]!;
    if (km <= b.km) {
      const f = b.km > a.km ? (km - a.km) / (b.km - a.km) : 1;
      return { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f };
    }
  }
  const z = stops[stops.length - 1]!;
  return { lat: z.lat, lng: z.lng };
}

/** Kilometres along a road line at each of its points. */
export function roadCum(poly: [number, number][]): number[] {
  const cum = [0];
  for (let i = 1; i < poly.length; i++) {
    const [la1, ln1] = poly[i - 1]!;
    const [la2, ln2] = poly[i]!;
    const x = (ln2 - ln1) * 111.32 * Math.cos(((la1 + la2) / 2) * (Math.PI / 180));
    const y = (la2 - la1) * 110.54;
    cum.push(cum[i - 1]! + Math.hypot(x, y));
  }
  return cum;
}

/**
 * The point on the real road at road km `km` from the first stop: within the stretch between two bus stands it goes
 * the same share of the way along the drawn road, so the bus follows every bend and ghat hairpin.
 */
export function busRoadPointAtKm(
  poly: [number, number][],
  cum: number[],
  legStarts: number[],
  stopsKm: number[],
  km: number,
): { lat: number; lng: number } {
  const n = stopsKm.length;
  let i = 0;
  while (i < n - 2 && km > stopsKm[i + 1]!) i++;
  const a = legStarts[i]!;
  const b = i + 1 < legStarts.length ? legStarts[i + 1]! : poly.length - 1;
  const span = stopsKm[i + 1]! - stopsKm[i]!;
  const f = span > 0 ? Math.min(1, Math.max(0, (km - stopsKm[i]!) / span)) : km >= stopsKm[i + 1]! ? 1 : 0;
  const target = cum[a]! + f * (cum[b]! - cum[a]!);
  let lo = a;
  let hi = b;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid]! <= target) lo = mid;
    else hi = mid;
  }
  const seg = cum[hi]! - cum[lo]!;
  const t = seg > 0 ? (target - cum[lo]!) / seg : 0;
  const p = poly[lo]!;
  const q = poly[hi]!;
  return { lat: p[0] + (q[0] - p[0]) * t, lng: p[1] + (q[1] - p[1]) * t };
}
