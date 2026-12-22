import RAIL_TRACKS from "../catalog/railTracks.json";
import { haltsBetween } from "../catalog/demoCatalog";
import { roadCum, sectionPath, type TrackAnchor, trackLengthAt, type TrackMark, type TrackMarkKind, trackPointAt } from "../shared";
import { getStationCoords } from "./geo";
import type { GeoPoint, TrainLiveStatus } from "./types";

/**
 * The real railway line each train runs on, from catalog/railTracks.json (scripts/fetch-rail-tracks.mjs): the lines
 * between Surya's neighbouring stops, with their level crossings, bridges and tunnels.
 */
const DATA = RAIL_TRACKS as unknown as {
  lines: string[];
  marks: [TrackMarkKind, number, number][][];
  pairs: Record<string, number[]>;
  stations: Record<string, [number, number]>;
};

export interface TrainTrack {
  poly: [number, number][];
  cum: number[];
  /** Stations and halts on the line. */
  anchors: TrackAnchor[];
  marks: TrackMark[];
}
type P = [number, number];

const kmBetween = (a: P, b: P) => Math.hypot((b[0] - a[0]) * 110.54, (b[1] - a[1]) * 111.32 * Math.cos((((a[0] + b[0]) / 2) * Math.PI) / 180));

const decoded = new Map<number, P[]>();
/** A line's points (Google's encoded polyline, 5 decimals). */
function line(n: number): P[] {
  const hit = decoded.get(n);
  if (hit) return hit;
  const s = DATA.lines[n]!;
  const out: P[] = [];
  let i = 0;
  let lat = 0;
  let lng = 0;
  const next = () => {
    let r = 0;
    let shift = 0;
    let b: number;
    do {
      b = s.charCodeAt(i++) - 63;
      r |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return r & 1 ? ~(r >> 1) : r >> 1;
  };
  while (i < s.length) {
    lat += next();
    lng += next();
    out.push([lat / 1e5, lng / 1e5]);
  }
  if (decoded.size > 6000) decoded.clear();
  decoded.set(n, out);
  return out;
}

/** Where a station is on the map: on its railway line. */
export function trackStation(code: string): GeoPoint | null {
  const p = DATA.stations[code];
  return p ? { lat: p[0], lng: p[1] } : getStationCoords(code);
}

/** Lines from a to b: the traced stretch, or (for a train whose stops were edited) by way of other Surya stations. */
const known = new Map<string, number[] | null>();
let around: Map<string, [string, number][]> | null = null;
function lineList(a: string, b: string): number[] | null {
  const direct = a < b ? DATA.pairs[`${a}>${b}`] : DATA.pairs[`${b}>${a}`];
  if (direct) return a < b ? direct : [...direct].reverse().map((x) => -x);
  const key = `${a}>${b}`;
  if (known.has(key)) return known.get(key)!;
  if (!around) {
    around = new Map();
    for (const k of Object.keys(DATA.pairs)) {
      const [p, q] = k.split(">") as [string, string];
      const [x, y] = [DATA.stations[p], DATA.stations[q]];
      if (!x || !y) continue;
      const d = kmBetween(x, y);
      for (const [m, n] of [[p, q], [q, p]] as const) (around.get(m) ?? around.set(m, []).get(m)!).push([n, d]);
    }
  }
  let found: number[] | null = null;
  const [s, e] = [DATA.stations[a], DATA.stations[b]];
  if (s && e) {
    const limit = kmBetween(s, e) * 1.4 + 5;
    const dist = new Map([[a, 0]]);
    const from = new Map<string, string>();
    const open = new Set([a]);
    while (open.size) {
      let u = "";
      for (const c of open) if (!u || dist.get(c)! < dist.get(u)!) u = c;
      open.delete(u);
      if (u === b) break;
      for (const [v, d] of around.get(u) ?? []) {
        const t = dist.get(u)! + d;
        if (t > limit || t >= (dist.get(v) ?? Infinity)) continue;
        dist.set(v, t);
        from.set(v, u);
        open.add(v);
      }
    }
    if (from.has(b)) {
      found = [];
      for (let v = b; v !== a; v = from.get(v)!) found.unshift(...lineList(from.get(v)!, v)!);
    }
  }
  if (known.size > 2000) known.clear();
  known.set(key, found);
  return found;
}

const EASE_KM = 0.4;
/** Moves the start of a line by `off`, easing back to its own course over 400 m, as a train changes tracks. */
function eased(pts: P[], off: P): P[] {
  const cum = roadCum(pts);
  const len = Math.min(EASE_KM, cum[cum.length - 1]!);
  const out: P[] = [];
  const put = (p: P, d: number) => {
    const f = len > 0 && d < len ? 1 - d / len : 0;
    const s = f * f * (3 - 2 * f);
    out.push([p[0] + off[0] * s, p[1] + off[1] * s]);
  };
  pts.forEach((p, i) => {
    if (i > 0 && cum[i - 1]! < len) {
      const n = Math.ceil((Math.min(cum[i]!, len) - cum[i - 1]!) / 0.04);
      for (let k = 1; k <= n; k++) {
        const d = cum[i - 1]! + ((Math.min(cum[i]!, len) - cum[i - 1]!) * k) / n;
        if (d < cum[i]! - 1e-6) put(trackPointAt(pts, cum, d), d);
      }
    }
    put(p, cum[i]!);
  });
  return out;
}

interface Leg {
  pts: P[];
  marks: [TrackMarkKind, number, number][]; // km from the leg's start
}
const legs = new Map<string, Leg>();
function legPath(a: string, b: string, spanKm: number): Leg | null {
  const key = `${a}>${b}`;
  const hit = legs.get(key);
  if (hit) return hit;
  const pa = trackStation(a);
  const pb = trackStation(b);
  if (!pa || !pb) return null;
  const start: P = [pa.lat, pa.lng];
  const end: P = [pb.lat, pb.lng];
  const list = lineList(a, b);
  let pts: P[] = [start];
  const marks: Leg["marks"] = [];
  if (!list?.length) pts = sectionPath(a, b, start, end, spanKm);
  else {
    let km = 0;
    for (const n of list) {
      let l = line(Math.abs(n) - 1);
      if (n < 0) l = [...l].reverse();
      const at = pts[pts.length - 1]!;
      const off: P = [at[0] - l[0]![0], at[1] - l[0]![1]];
      if (kmBetween(at, l[0]!) > 0.002) l = eased(l, off);
      const cum = roadCum(l);
      const len = cum[cum.length - 1]!;
      const own = DATA.marks[Math.abs(n) - 1] ?? [];
      for (const [kind, x, y] of n > 0 ? own : [...own].reverse()) marks.push([kind, km + (n > 0 ? x : 1 - y) * len, km + (n > 0 ? y : 1 - x) * len]);
      km += len + kmBetween(at, l[0]!);
      pts.push(...l.slice(1));
    }
    const last = pts[pts.length - 1]!;
    if (kmBetween(last, end) > 0.002) pts = eased([...pts].reverse(), [end[0] - last[0], end[1] - last[1]]).reverse();
    pts[0] = start;
    pts[pts.length - 1] = end;
  }
  // Points a metre or two apart only make the line look as if it doubled back.
  const last = pts.length - 1;
  let at: P | null = null;
  pts = pts.filter((p, i) => {
    if (i > 0 && at && ((kmBetween(at, p) < 0.004 && i < last) || (i < last && kmBetween(p, pts[last]!) < 0.004))) return false;
    at = p;
    return true;
  });
  const leg = { pts, marks };
  if (legs.size > 1500) legs.clear();
  legs.set(key, leg);
  return leg;
}

/** How far along a line the nearest point to `p` is, and how far off the line `p` is (km). */
function nearestOn(pts: P[], cum: number[], p: P): { len: number; off: number } {
  const k = 111.32 * Math.cos((p[0] * Math.PI) / 180);
  let best = { len: 0, off: Infinity };
  for (let i = 1; i < pts.length; i++) {
    const ax = (pts[i - 1]![1] - p[1]) * k;
    const ay = (pts[i - 1]![0] - p[0]) * 110.54;
    const dx = (pts[i]![1] - pts[i - 1]![1]) * k;
    const dy = (pts[i]![0] - pts[i - 1]![0]) * 110.54;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off) best = { len: cum[i - 1]! + t * (cum[i]! - cum[i - 1]!), off };
  }
  return best;
}

type Stop = { code: string; distanceKm: number };
const tracks = new Map<string, TrainTrack | null>();
/** The track of a train with these stops; null when a station's place is not known. */
export function trainTrack(stops: readonly Stop[]): TrainTrack | null {
  const key = stops.map((s) => `${s.code}${s.distanceKm}`).join("|");
  const hit = tracks.get(key);
  if (hit !== undefined) return hit;
  const track = build(stops);
  if (tracks.size > 150) tracks.delete(tracks.keys().next().value as string);
  tracks.set(key, track);
  return track;
}

function build(stops: readonly Stop[]): TrainTrack | null {
  const poly: P[] = [];
  const anchors: [number, number][] = [];
  const marks: TrackMark[] = [];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1]!;
    const b = stops[i]!;
    const span = b.distanceKm - a.distanceKm;
    const leg = legPath(a.code, b.code, span);
    if (!leg) return null;
    const cum = roadCum(leg.pts);
    const total = cum[cum.length - 1]!;
    // Halts the train runs through, where they really are on the line.
    const on: { km: number; len: number }[] = [];
    for (const h of haltsBetween(a.code, b.code)) {
      const at = DATA.stations[h.code];
      if (!at) continue;
      const near = nearestOn(leg.pts, cum, at);
      const km = a.distanceKm + span * h.fraction;
      const prev = on[on.length - 1] ?? { km: a.distanceKm, len: 0 };
      // At a point of the line already there, when one is close enough.
      const at10 = cum.findIndex((c) => Math.abs(c - near.len) < 0.01);
      if (at10 > 0) near.len = cum[at10]!;
      if (near.off < 0.6 && near.len > prev.len + 0.8 && near.len < total - 0.8 && km > prev.km + 0.5) on.push({ km, len: near.len });
    }
    const base = poly.length ? poly.length - 1 : 0;
    if (!poly.length) anchors.push([a.distanceKm, 0]);
    const legAnchors: [number, number][] = [[a.distanceKm, 0], ...on.map((x): [number, number] => [x.km, x.len]), [b.distanceKm, total]];
    let next = 0;
    leg.pts.forEach((p, j) => {
      if (j === 0) {
        if (!poly.length) poly.push(p);
        return;
      }
      while (next < on.length && on[next]!.len < cum[j]! - 1e-9) {
        poly.push(trackPointAt(leg.pts, cum, on[next]!.len));
        anchors.push([on[next]!.km, poly.length - 1]);
        next++;
      }
      poly.push(p);
      while (next < on.length && Math.abs(on[next]!.len - cum[j]!) <= 1e-9) {
        anchors.push([on[next]!.km, poly.length - 1]);
        next++;
      }
    });
    if (poly.length - 1 > base) anchors.push([b.distanceKm, poly.length - 1]);
    // From km along the line to timetable km.
    const toKm = (len: number) => {
      let k = 0;
      while (k < legAnchors.length - 2 && len > legAnchors[k + 1]![1]) k++;
      const [k0, l0] = legAnchors[k]!;
      const [k1, l1] = legAnchors[k + 1]!;
      return Math.round((k0 + (l1 > l0 ? Math.min(1, Math.max(0, (len - l0) / (l1 - l0))) : 0) * (k1 - k0)) * 1000) / 1000;
    };
    for (const [kind, x, y] of leg.marks) {
      const mark: TrackMark = [toKm(x), kind, toKm(y)];
      const before = marks[marks.length - 1];
      // Two halves of one bridge or tunnel, or the two crossings of a double line.
      if (before && before[1] === kind && mark[0] - before[2] < 0.03) marks[marks.length - 1] = [before[0], kind, kind === "L" ? before[2] : Math.max(before[2], mark[2])];
      else marks.push(mark);
    }
  }
  if (poly.length < 2) return null;
  const rounded = poly.map(([y, x]): P => [Math.round(y * 1e5) / 1e5, Math.round(x * 1e5) / 1e5]);
  return { poly: rounded, cum: roadCum(rounded), anchors, marks };
}

/** Where a train is at a timetable km. */
export function trackPoint(track: TrainTrack, km: number): GeoPoint {
  const [lat, lng] = trackPointAt(track.poly, track.cum, trackLengthAt(track.anchors, track.cum, km));
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

/** The timetable km nearest to a GPS point, and how far it is from the line (km). */
export function projectOnTrack(track: TrainTrack, p: GeoPoint): { km: number; offKm: number } {
  const { len, off } = nearestOn(track.poly, track.cum, [p.lat, p.lng]);
  const { anchors, cum } = track;
  let i = 0;
  while (i < anchors.length - 2 && len > cum[anchors[i + 1]![1]]!) i++;
  const [k0, p0] = anchors[i]!;
  const [k1, p1] = anchors[i + 1]!;
  const d = cum[p1]! - cum[p0]!;
  return { km: k0 + (d > 0 ? Math.min(1, Math.max(0, (len - cum[p0]!) / d)) : 0) * (k1 - k0), offKm: off };
}

/** A status without the line, for a page that already has it. */
export const liteTrainStatus = (s: TrainLiveStatus): TrainLiveStatus => ({ ...s, routePolyline: [], trackAnchors: undefined, trackMarks: undefined, lite: true });
