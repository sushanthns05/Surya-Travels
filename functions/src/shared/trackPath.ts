import { ghatOf, ghatRangeKm } from "./tracking";

/**
 * The line drawn on the map between two stations, and where a train is on it. Plains sections run straight;
 * on a ghat the track climbs in hairpin bends (switchbacks), with smaller curves along each leg, so zooming in
 * shows more of the winding. Where Surya has supplied points on the ghat, the drawn line passes through them;
 * the bends between those points are drawn, not surveyed. They are the same every time.
 */

export type LatLng = [number, number];

const KM_PER_DEG_LAT = 111.32;
/** Points are this far apart along a ghat leg (km): smooth even at the closest zoom. */
const STEP_KM = 0.03;

/**
 * Points the Shiradi ghat passes through (supplied by Surya Travels). The ghat has two lines down from Sakleshpur:
 * - Subrahmanya Road route: Sakleshpur 12.9454 N 75.7791 E, the Green Route (mid-ghat) point 12°58'0" N
 *   75°47'0" E, Subrahmanya Road 12.7315 N 75.5579 E.
 * - Mangaluru route: Sakleshpur, the Shiradi Ghat point 12°50'48" N 75°41'42" E, then on down towards the coast.
 */
const SAKLESHPUR: LatLng = [12.9454, 75.7791];
const GREEN_ROUTE: LatLng = [12.9667, 75.7833];
const SHIRADI_GHAT: LatLng = [12.8467, 75.695];
const SUBRAHMANYA_ROAD: LatLng = [12.7315, 75.5579];
/** Coastal stations reached down the Mangaluru route, without calling at Subrahmanya Road. */
const MANGALURU_ROUTE_FOOT = new Set(["MAJN", "MAQ", "UD"]);
/** On the Mangaluru route the ghat goes on this far past the Shiradi Ghat point (km) before the plain. */
const MANGALURU_ROUTE_BELOW_SHIRADI_KM = 20;

/** Km along the straight line from p towards q. */
function towards(p: LatLng, q: LatLng, km: number): LatLng {
  const d = flatKm(p, q);
  const f = d > 0 ? Math.min(1, km / d) : 0;
  return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
}

/** The ghat's axis, top to foot, through Surya's points, for the line this section is on; null when there are none. */
function anchoredAxis(g: { name: string; inside: string[]; downhill: boolean }, aCode: string, bCode: string, a: LatLng, b: LatLng): { key: string; axis: LatLng[] } | null {
  if (g.name !== "Shiradi ghat" || g.inside.includes(aCode) || g.inside.includes(bCode)) return null;
  const footCode = g.downhill ? bCode : aCode;
  const footPt = g.downhill ? b : a;
  if (MANGALURU_ROUTE_FOOT.has(footCode)) return { key: "mangaluru", axis: [SAKLESHPUR, SHIRADI_GHAT, towards(SHIRADI_GHAT, footPt, MANGALURU_ROUTE_BELOW_SHIRADI_KM)] };
  return { key: "subrahmanya", axis: [SAKLESHPUR, GREEN_ROUTE, SUBRAHMANYA_ROAD] };
}

function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** Ghat path in local km coordinates: s along the straight line, t to the side. Starts (0,0), ends (L,0). */
function switchbacks(L: number, seed: number): [number, number][] {
  // One hairpin every 3.5–5 km; legs swing about 0.8–1.1 × the hairpin spacing to each side.
  const spacing = 3.5 + (seed % 16) / 10;
  const n = Math.max(2, Math.round(L / spacing));
  const step = L / n;
  const amp = step * (0.8 + ((seed >>> 4) % 4) / 10);
  const legShare = 0.62; // part of each step covered by a leg; the rest by the bend
  const r = (step * (1 - legShare)) / 2; // bend radius
  const pts: [number, number][] = [];
  // Small curves along each leg (about 40 m to the side, a few per leg) for close zoom.
  const wiggle = (u: number, i: number) => 0.04 * Math.sin(u * Math.PI * (3 + ((seed >>> (i % 8)) % 3))) * Math.sin(u * Math.PI);
  let side = (seed >>> 9) % 2 ? 1 : -1;
  let s = 0;
  let t = 0;
  for (let i = 0; i < n; i++) {
    const last = i === n - 1;
    // Leg: across to the other side (the first starts on the line, the last ends on it).
    const t0 = t;
    const t1 = last ? 0 : side * amp;
    const s0 = s;
    const s1 = s + (last ? step : step * legShare);
    const ds = s1 - s0;
    const dt = t1 - t0;
    const nrm = Math.hypot(ds, dt) || 1;
    const k = Math.max(2, Math.ceil(nrm / STEP_KM));
    for (let j = i === 0 ? 0 : 1; j <= k; j++) {
      const u = j / k;
      const w = wiggle(u, i);
      pts.push([s0 + ds * u - (dt / nrm) * w, t0 + dt * u + (ds / nrm) * w]);
    }
    s = s1;
    t = t1;
    if (last) break;
    // Hairpin bend: a half circle outward, moving forward by 2r and ending on the same side.
    const cs = s + r;
    const kb = Math.max(6, Math.ceil((Math.PI * r) / STEP_KM));
    for (let j = 1; j <= kb; j++) {
      const a = Math.PI - (Math.PI * j) / kb;
      pts.push([cs + r * Math.cos(a), t + side * r * Math.sin(a)]);
    }
    s = cs + r;
    side = -side;
  }
  pts[pts.length - 1] = [L, 0];
  return pts;
}

/** Winding path from p to q (both included), built in the given order. */
function windingLeg(p: LatLng, q: LatLng, seedKey: string): LatLng[] {
  const kmPerDegLng = KM_PER_DEG_LAT * Math.cos(((p[0] + q[0]) / 2) * (Math.PI / 180));
  const ex = (q[1] - p[1]) * kmPerDegLng;
  const ey = (q[0] - p[0]) * KM_PER_DEG_LAT;
  const L = Math.hypot(ex, ey);
  if (L < 1) return [p, q];
  const ux = ex / L;
  const uy = ey / L;
  const pts = switchbacks(L, hash(seedKey)).map(([s, t]): LatLng => [p[0] + (uy * s + ux * t) / KM_PER_DEG_LAT, p[1] + (ux * s - uy * t) / kmPerDegLng]);
  pts[0] = p;
  pts[pts.length - 1] = q;
  return pts;
}

interface Drawn {
  path: LatLng[];
  /** Indexes of the ghat's first and last points in `path` (equal to 0 / last when there is no straight part). */
  g0: number;
  g1: number;
  /** Km of the section on the straight part before the ghat, and on the ghat. */
  preKm: number;
  ghatKm: number;
}

const near = (p: LatLng, q: LatLng) => Math.abs(p[0] - q[0]) < 1e-4 && Math.abs(p[1] - q[1]) < 1e-4;
const flatKm = (p: LatLng, q: LatLng) => Math.hypot((q[0] - p[0]) * KM_PER_DEG_LAT, (q[1] - p[1]) * KM_PER_DEG_LAT * Math.cos((p[0] * Math.PI) / 180));

const cache = new Map<string, Drawn>();

/**
 * Ghat lines with halts on them, end to end, and the km of each station and halt along the line. A train
 * stopping at the halts (a Local) runs over the same drawn track as an Express running straight through.
 */
const HALT_LINES: { from: string; to: string; spanKm: number; a: LatLng; b: LatLng; km: Record<string, number> }[] = [
  { from: "SKLR", to: "MAJN", spanKm: 134, a: SAKLESHPUR, b: [12.8712, 74.8768], km: { SKLR: 0, SRGH: 24.6, GNDY: 46, UPNG: 92, MAJN: 134 } },
  { from: "SKLR", to: "SBHR", spanKm: 110, a: SAKLESHPUR, b: SUBRAHMANYA_ROAD, km: { SKLR: 0, DNGL: 18, SBHR: 110 } },
];

/** Length (km) of the ghat line a halt's two neighbouring stations are the ends of, if it is one. */
export function haltLineSpanKm(aCode: string, bCode: string): number | null {
  return HALT_LINES.find((l) => (l.from === aCode && l.to === bCode) || (l.from === bCode && l.to === aCode))?.spanKm ?? null;
}

/** A section between two points of a halt line (not its two ends): that part of the line's drawn track. */
function haltLinePart(aCode: string, bCode: string, a: LatLng, b: LatLng, spanKm: number): Drawn | null {
  const line = HALT_LINES.find((l) => aCode in l.km && bCode in l.km && !((aCode === l.from && bCode === l.to) || (aCode === l.to && bCode === l.from)));
  if (!line || aCode === bCode) return null;
  const k0 = line.km[aCode]!;
  const k1 = line.km[bCode]!;
  const n = Math.max(2, Math.ceil(Math.abs(k1 - k0) / 0.1));
  const path: LatLng[] = [];
  for (let i = 0; i <= n; i++) path.push(pointOnSection(line.from, line.to, line.a, line.b, line.spanKm, k0 + ((k1 - k0) * i) / n));
  path[0] = a;
  path[path.length - 1] = b;
  return { path, g0: 0, g1: path.length - 1, preKm: 0, ghatKm: spanKm };
}

function drawSection(aCode: string, bCode: string, a: LatLng, b: LatLng, spanKm: number): Drawn {
  const key = `${aCode}|${bCode}|${a[0]},${a[1]}|${b[0]},${b[1]}|${spanKm}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const part = haltLinePart(aCode, bCode, a, b, spanKm);
  if (part) {
    cache.set(key, part);
    return part;
  }
  const straight: Drawn = { path: [a, b], g0: 0, g1: 1, preKm: 0, ghatKm: 0 };
  const range = spanKm > 0 ? ghatRangeKm(aCode, bCode, spanKm) : null;
  const g = ghatOf(aCode, bCode);
  let out = straight;
  if (range && g && range[1] - range[0] >= 2) {
    const ghatKm = range[1] - range[0];
    const at = (f: number): LatLng => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    // The ghat's axis, top to foot: through Surya's points where it has them, else along the straight line.
    const anchored = anchoredAxis(g, aCode, bCode, a, b);
    const axis: LatLng[] = anchored ? anchored.axis : g.downhill ? [at(range[0] / spanKm), at(range[1] / spanKm)] : [at(range[1] / spanKm), at(range[0] / spanKm)];
    // Built top to foot (so the bends are the same both ways), then turned round for an uphill train.
    const down: LatLng[] = [axis[0]!];
    for (let i = 1; i < axis.length; i++) down.push(...windingLeg(axis[i - 1]!, axis[i]!, `${g.name}|${anchored?.key ?? ""}|${i}`).slice(1));
    const ghat = g.downhill ? down : [...down].reverse();
    const start = ghat[0]!;
    const end = ghat[ghat.length - 1]!;
    const pre = near(a, start) ? [] : [a];
    const post = near(b, end) ? [] : [b];
    const path = [...pre, ...ghat, ...post];
    // The km not on the ghat go to the straight parts either side, in proportion to their length.
    const preLen = pre.length ? flatKm(a, start) : 0;
    const postLen = post.length ? flatKm(end, b) : 0;
    // A section that is "all ghat" by its stations (e.g. Hassan – Mangaluru) still has plain running either side.
    const ghatShare = (preLen + postLen > 0 && range[1] - range[0] >= spanKm - 1e-9) ? Math.min(g.km, spanKm) : ghatKm;
    const rest = spanKm - ghatShare;
    const preKm = preLen + postLen > 0 ? (rest * preLen) / (preLen + postLen) : 0;
    if (!pre.length) path[0] = a;
    if (!post.length) path[path.length - 1] = b;
    out = { path, g0: pre.length, g1: pre.length + ghat.length - 1, preKm, ghatKm: preLen + postLen > 0 ? ghatShare : spanKm };
  }
  if (cache.size > 2000) cache.delete(cache.keys().next().value as string);
  cache.set(key, out);
  return out;
}

/** The drawn track between two neighbouring stations (first point is A, last is B). */
export function sectionPath(aCode: string, bCode: string, a: LatLng, b: LatLng, spanKm: number): LatLng[] {
  return drawSection(aCode, bCode, a, b, spanKm).path;
}

/** Where a train `kmIn` km past A is on the drawn track: on a ghat it follows every bend. */
export function pointOnSection(aCode: string, bCode: string, a: LatLng, b: LatLng, spanKm: number, kmIn: number): LatLng {
  const d = drawSection(aCode, bCode, a, b, spanKm);
  const km = Math.min(Math.max(0, kmIn), Math.max(0, spanKm));
  const { path } = d;
  if (path.length === 2) {
    const f = spanKm > 0 ? km / spanKm : 0;
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }
  const walk = (from: number, to: number, share: number): LatLng => {
    if (to <= from) return path[from]!;
    let total = 0;
    for (let i = from; i < to; i++) total += flatKm(path[i]!, path[i + 1]!);
    let left = Math.min(1, Math.max(0, share)) * total;
    for (let i = from; i < to; i++) {
      const len = flatKm(path[i]!, path[i + 1]!);
      if (left <= len || i === to - 1) {
        const f = len > 0 ? Math.min(1, left / len) : 0;
        const p = path[i]!;
        const q = path[i + 1]!;
        return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
      }
      left -= len;
    }
    return path[to]!;
  };
  const postKm = spanKm - d.preKm - d.ghatKm;
  if (km < d.preKm) return walk(0, d.g0, km / d.preKm);
  if (km <= d.preKm + d.ghatKm) return walk(d.g0, d.g1, d.ghatKm > 0 ? (km - d.preKm) / d.ghatKm : 1);
  return walk(d.g1, path.length - 1, postKm > 0 ? (km - d.preKm - d.ghatKm) / postKm : 1);
}

/** The whole route drawn station to station, ghat bends included. */
export function routePath(stops: { code: string; distanceKm: number; lat: number | null; lng: number | null }[]): LatLng[] {
  const out: LatLng[] = [];
  let prev: (typeof stops)[number] | null = null;
  for (const s of stops) {
    if (s.lat === null || s.lng === null) continue;
    if (!prev) out.push([s.lat, s.lng]);
    else out.push(...sectionPath(prev.code, s.code, [prev.lat!, prev.lng!], [s.lat, s.lng], s.distanceKm - prev.distanceKm).slice(1));
    prev = s;
  }
  return out;
}
