/**
 * Surya Link lines: direct trains between major cities that no other Surya line connects (for example
 * Bengaluru–Tirupati). Lines are generated, not hand-written: for each unconnected pair of major cities (longest
 * first) a line is laid along the straight path between them, stopping at every other major city within reach of
 * that path, with intermediate stations on long gaps. Each line then connects every pair of cities it stops at, so
 * about 225 lines connect all of the cities below. Distances are straight-line × 1.15 between consecutive stops;
 * conventional running time assumes 58 km/h (the Surya speed factor is applied later).
 *
 * The output is deterministic: the same inputs always give the same lines, numbers and names.
 */
import { STATIONS, getStation } from "../shared/stations";
import { getStationCoords, haversineKm } from "../tracking/geo";
import type { GeoPoint } from "../tracking/types";

type StopSpec = [code: string, km: number, minutes: number];
export interface LinkCorridor<S> {
  cc: number;
  stops: StopSpec[];
  services: S[];
}

/** Main station of each major city, state capital and pilgrimage centre that should have direct trains. */
export const LINK_HUBS = (
  "SBC MYS MAQ UBL BGM KLBG BAY DWR SMET HAS UD KAWR RC TPTY MAS CBE MDU TPJ SA ED TEN CAPE TVC ERS CLT PGT CAN " +
  "HYB BZA VSKP GNT NLR KCG WL RJY BBS PURI CTC HWH ASN NJP GHY RNC DHN PNBE GAYA BSB LKO CNB AGC NDLS JP JU AII UDZ " +
  "ADI ST BRC RJT BPL JBP INDB GWL NGP R BSP CSMT PUNE NK AWB SUR KOP MAO JAT ASR LDH CDG UMB DDN HW SVDK"
).split(" ");

export const LINK_CC_BASE = 2000;
const DETOUR = 1.15;
const KMH = 58;

const P = (code: string): GeoPoint => getStationCoords(code)!;
const cityOf = (code: string) => getStation(code)?.city ?? code;

/** Position of p relative to segment a→b: fraction along it (t) and distance from it in km (d). */
function project(a: GeoPoint, b: GeoPoint, p: GeoPoint): { t: number; d: number } {
  const kx = Math.cos((a.lat * Math.PI) / 180) * 111.32;
  const ky = 110.57;
  const ax = a.lng * kx, ay = a.lat * ky, bx = b.lng * kx, by = b.lat * ky, px = p.lng * kx, py = p.lat * ky;
  const dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy || 1;
  const t = ((px - ax) * dx + (py - ay) * dy) / L2;
  return { t, d: Math.hypot(px - (ax + t * dx), py - (ay + t * dy)) };
}

/** Intermediate stations for a long gap between two consecutive stops, nearest the path at even spacing. */
function fillers(a: string, b: string, taken: Set<string>): string[] {
  const gap = haversineKm(P(a), P(b));
  const marks = gap > 420 ? [1 / 3, 2 / 3] : gap > 200 ? [0.5] : [];
  const out: string[] = [];
  for (const m of marks) {
    let best: { code: string; score: number } | null = null;
    for (const s of STATIONS) {
      // Halts are served by Local trains only, and minor stations by their own line's: link trains never call at them.
      if (s.halt || s.minor || taken.has(s.code) || out.includes(s.code) || !getStationCoords(s.code)) continue;
      const { t, d } = project(P(a), P(b), P(s.code));
      if (t < m - 0.15 || t > m + 0.15 || d > 35) continue;
      const score = Math.abs(t - m) * gap + d;
      if (!best || score < best.score || (score === best.score && s.code < best.code)) best = { code: s.code, score };
    }
    if (best) out.push(best.code);
  }
  return out;
}

/**
 * Lines for every pair of major cities not already connected by `existing` corridors (in both directions).
 * `services(line, cityA, cityB, km)` gives the services of each new line.
 */
export function buildCityLinks<S>(existing: { stops: StopSpec[] }[], services: (cityA: string, cityB: string, km: number) => S[]): LinkCorridor<S>[] {
  // One hub per city, in list order.
  const seen = new Set<string>();
  const hubs = LINK_HUBS.filter((h) => {
    const st = getStation(h);
    if (!st || !getStationCoords(h) || seen.has(st.city)) return false;
    seen.add(st.city);
    return true;
  });
  const covered = new Set<string>();
  const cover = (codes: string[]) => {
    const cities = codes.map(cityOf);
    for (let i = 0; i < cities.length; i++) for (let j = i + 1; j < cities.length; j++) covered.add(`${cities[i]}>${cities[j]}`), covered.add(`${cities[j]}>${cities[i]}`);
  };
  for (const c of existing) cover(c.stops.map((s) => s[0]));

  const pairs: [string, string, number][] = [];
  for (let i = 0; i < hubs.length; i++)
    for (let j = i + 1; j < hubs.length; j++) {
      const d = haversineKm(P(hubs[i]!), P(hubs[j]!));
      if (d >= 60) pairs.push([hubs[i]!, hubs[j]!, d]);
    }
  pairs.sort((x, y) => y[2] - x[2] || x[0].localeCompare(y[0]) || x[1].localeCompare(y[1]));

  const lines: LinkCorridor<S>[] = [];
  for (const [a, b, d] of pairs) {
    if (covered.has(`${cityOf(a)}>${cityOf(b)}`)) continue;
    const reach = Math.min(120, 0.15 * d);
    const mids = hubs
      .filter((h) => h !== a && h !== b)
      .map((h) => ({ h, ...project(P(a), P(b), P(h)) }))
      .filter((x) => x.t > 0.03 && x.t < 0.97 && x.d <= reach)
      .sort((x, y) => x.t - y.t || x.h.localeCompare(y.h))
      .map((x) => x.h);
    const main = [a, ...mids, b];
    const taken = new Set(main);
    const codes: string[] = [main[0]!];
    for (let k = 1; k < main.length; k++) {
      for (const f of fillers(main[k - 1]!, main[k]!, taken)) {
        taken.add(f);
        codes.push(f);
      }
      codes.push(main[k]!);
    }
    let km = 0;
    const stops: StopSpec[] = codes.map((code, k) => {
      if (k > 0) km += haversineKm(P(codes[k - 1]!), P(code)) * DETOUR;
      return [code, Math.round(km), Math.round((km / KMH) * 60)];
    });
    cover(codes);
    lines.push({ cc: LINK_CC_BASE + lines.length, stops, services: services(cityOf(a), cityOf(b), stops[stops.length - 1]![1]) });
  }
  return lines;
}
