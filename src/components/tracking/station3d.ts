/**
 * Stations drawn as buildings on the map: platforms raised beside the track, an arched glass roof the train stands
 * under, and the station house. The map is flat, so height is drawn as a shift towards the top of the screen.
 */
import L from "leaflet";
import { trackPointAt, TRAIN_KM } from "@shared";

export interface MapStation {
  id: string;
  name: string;
  code: string;
  /** Km along the drawn track where the front of a halted train stands. */
  at: number;
  /** MAIN: ends of the route and big junctions. STOP: a station the train stops at. HALT: a small substation. */
  size: "MAIN" | "STOP" | "HALT";
  /** Its times, shown on the name board while the station is open. */
  times?: string;
}

type P = [number, number];
const COLORS = {
  ground: "#e7e5e4",
  slab: "#d6dbe3",
  slabSide: "#7c8798",
  edge: "#facc15",
  wall: "#fdf0d5",
  wallSide: "#dcc39a",
  windows: "#1e3a5f",
  roof: "#b4532a",
  roofLight: "#d97745",
  steel: "#475569",
};

/**
 * Where the front of the train is drawn. At its first station the whole train stands along the platform, so its
 * front is a train's length ahead of the station point; that lead is given up over the first 3 km.
 */
export const drawnHead = (head: number) => head + TRAIN_KM * Math.max(0, 1 - head / 3);

/** Where the platforms of a station lie along the track (km). A train starting its journey stands wholly inside too. */
export function platformRange(s: MapStation, total: number): [number, number] {
  const len = Math.min(total, s.size === "HALT" ? 0.22 : TRAIN_KM + 0.04);
  const from = Math.min(Math.max(0, s.at - len + 0.02), total - len);
  return [from, from + len];
}

/**
 * Draws one station. `open` lifts the roof off, so the platforms and a train standing at them are in plain view;
 * `onClick` is called for a click anywhere on it. `trainPx` is how wide the train is drawn; panes "station" and "stationRoof" lie below and above it. */
export function drawStation(s: MapStation, poly: P[], cum: number[], zoom: number, mPerPx: number, trainPx: number, open = false, onClick?: () => void): L.LayerGroup {
  const g = L.layerGroup();
  const [k0, k1] = platformRange(s, cum[cum.length - 1] ?? 0);
  const len = k1 - k0;
  const px = (n: number) => n * mPerPx; // screen pixels in metres
  const grow = zoom >= 18 ? 2.1 : zoom >= 17 ? 1.5 : zoom >= 16 ? 1 : zoom >= 15 ? 0.72 : 0.5;

  /** The point at a share of the platform's length, so many metres to the right of the track and pixels up in the air. */
  const at = (share: number, side: number, up = 0): P => {
    const k = k0 + share * len;
    const p = trackPointAt(poly, cum, k) as P;
    const a = trackPointAt(poly, cum, Math.max(k0, k - 0.03)) as P;
    const b = trackPointAt(poly, cum, Math.min(k1, k + 0.03)) as P;
    const kx = 111_320 * Math.cos((p[0] * Math.PI) / 180);
    const [ex, ey] = [(b[1] - a[1]) * kx, (b[0] - a[0]) * 110_540];
    const d = Math.hypot(ex, ey) || 1;
    return [p[0] + ((-ex / d) * side + px(up)) / 110_540, p[1] + ((ey / d) * side) / kx];
  };
  const N = 8;
  const ring = (f: number, t: number, s0: number, s1: number, up = 0): P[] => [
    ...Array.from({ length: N + 1 }, (_, i) => at(f + ((t - f) * i) / N, s0, up)),
    ...Array.from({ length: N + 1 }, (_, i) => at(t - ((t - f) * i) / N, s1, up)),
  ];
  const fill = (ps: P[], color: string, opacity = 1, pane = "station") => L.polygon(ps, { stroke: false, fillColor: color, fillOpacity: opacity, interactive: false, pane }).addTo(g);
  const line = (ps: P[], color: string, weight: number, opts: L.PolylineOptions = {}) => L.polyline(ps, { color, weight, opacity: 1, lineCap: "butt", interactive: false, pane: "station", ...opts }).addTo(g);

  const inner = px(trainPx / 2 + 3.5);
  const wide = Math.max(7, px(11 * grow));
  const slabUp = Math.max(2, 3.5 * grow);
  // The side of the track nearer the bottom of the screen: things on the other side are drawn first.
  const low = at(0.5, 1)[0] < at(0.5, -1)[0] ? 1 : -1;

  /** A box standing on the ground: walls, then its flat top. */
  const box = (f: number, t: number, s0: number, s1: number, base: number, up: number, wall: string, wallSide: string, top: string, windows: boolean) => {
    const foot = [at(f, s0, base), at(t, s0, base), at(t, s1, base), at(f, s1, base)];
    const head = [at(f, s0, base + up), at(t, s0, base + up), at(t, s1, base + up), at(f, s1, base + up)];
    const faces = foot.map((p, i) => ({ i, j: (i + 1) % 4, lat: p[0] + foot[(i + 1) % 4]![0] })).sort((a, b) => b.lat - a.lat);
    const kx = Math.cos((foot[0]![0] * Math.PI) / 180);
    for (const { i, j } of faces) {
      const [p, q] = [foot[i]!, foot[j]!];
      const flat = Math.abs(q[1] - p[1]) * kx > Math.abs(q[0] - p[0]);
      fill([p, q, head[j]!, head[i]!], flat ? wall : wallSide);
      if (windows && zoom >= 16) {
        const mid = (a: P, b: P, x: number): P => [a[0] + (b[0] - a[0]) * x, a[1] + (b[1] - a[1]) * x];
        line([mid(mid(p, q, 0.08), mid(head[i]!, head[j]!, 0.08), 0.5), mid(mid(p, q, 0.92), mid(head[i]!, head[j]!, 0.92), 0.5)], COLORS.windows, up * 0.34, { dashArray: `${4 * grow} ${4 * grow}`, opacity: 0.85 });
      }
    }
    fill(head, top);
    return head;
  };

  const sides = s.size === "HALT" ? [low] : [-low, low];
  const outer = inner + wide;
  const ground = L.polygon(ring(-0.04, 1.04, -(outer + px(5)), outer + px(5)), { stroke: open, color: "#f59e0b", weight: 2.5, fillColor: COLORS.ground, fillOpacity: 0.95, interactive: Boolean(onClick), pane: "station" }).addTo(g);
  if (onClick) ground.on("click", onClick);

  // ── Platforms, each with a yellow line along its edge ──
  const slab = (side: number) => {
    for (let u = 0; u < slabUp; u++) fill(ring(0, 1, side * inner, side * outer, u), COLORS.slabSide);
    fill(ring(0, 1, side * inner, side * outer, slabUp), COLORS.slab);
    line(Array.from({ length: N + 1 }, (_, i) => at(i / N, side * (inner + px(1.6 * grow)), slabUp)), COLORS.edge, Math.max(1.2, 1.8 * grow));
    // People waiting.
    if (zoom >= 16)
      for (let i = 0; i < 16; i++) {
        const r = Math.abs(Math.sin((i + 1) * 12.9898 + s.code.charCodeAt(0) * 78.233 + side)) % 1;
        L.circleMarker(at(0.05 + (0.9 * (i + r)) / 16, side * (inner + wide * (0.45 + 0.4 * ((r * 7) % 1))), slabUp + 1.5 * grow), { radius: 1.5 * grow, stroke: false, fillColor: ["#0f2744", "#b91c1c", "#0f766e", "#7c3aed", "#c2410c"][Math.floor(r * 97) % 5], fillOpacity: 0.95, interactive: false, pane: "station" }).addTo(g);
      }
  };

  // ── The station house, on the far side of the track so it never hides the train ──
  const house = () => {
    const side = -low;
    const small = s.size === "HALT";
    const long = Math.min(0.5, Math.max(small ? 18 : 60, px((small ? 20 : s.size === "MAIN" ? 92 : 68) * grow)) / (len * 1000));
    const deep = Math.max(small ? 6 : 12, px((small ? 9 : 17) * grow));
    const up = (small ? 8 : 15) * grow;
    const back = side * (outer + px(2));
    const [f, t] = [0.5 - long / 2, 0.5 + long / 2];
    const shade = px(5 * grow);
    fill([at(f, back), at(t, back), at(t, back + side * (deep + shade)), at(f, back + side * (deep + shade))], "#0f172a", 0.16);
    const top = box(f, t, back, back + side * deep, 0, up, COLORS.wall, COLORS.wallSide, COLORS.roof, true);
    // A sloping roof: the half that catches the light, and its ridge.
    const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2 + px(4 * grow) / 110_540, (a[1] + b[1]) / 2];
    const [r0, r1] = [mid(top[0]!, top[3]!), mid(top[1]!, top[2]!)];
    const lowEdge = (top[0]![0] + top[1]![0]) / 2 < (top[2]![0] + top[3]![0]) / 2 ? [top[0]!, top[1]!] : [top[3]!, top[2]!];
    fill([top[0]!, top[1]!, r1, r0], COLORS.roof);
    fill([top[3]!, top[2]!, r1, r0], COLORS.roof);
    fill([lowEdge[0]!, lowEdge[1]!, r1, r0], COLORS.roofLight);
    line([r0, r1], "#7c2d12", Math.max(1, 1.4 * grow));
    if (s.size === "MAIN" && zoom >= 15) {
      // The clock tower.
      const w = long * 0.1;
      const c = back + side * deep * 0.5;
      box(0.5 - w, 0.5 + w, c - px(6 * grow), c + px(6 * grow), up * 0.7, up * 1.5, COLORS.wall, COLORS.wallSide, COLORS.roof, false);
      const face = at(0.5, c, up * 1.65);
      L.circleMarker([face[0] - px(6 * grow) / 110_540, face[1]], { radius: 3.4 * grow, color: COLORS.windows, weight: 1.2, fillColor: "#fff", fillOpacity: 1, interactive: false, pane: "station" }).addTo(g);
    }
  };
  if (zoom >= 15) house();
  for (const side of sides) slab(side);

  // ── Roof ──
  if (s.size === "HALT") {
    // A small shelter on the platform.
    if (zoom >= 15) {
      const [f, t] = [0.36, 0.64];
      const [a, b] = [low * (inner + wide * 0.35), low * (outer - px(0.5))];
      const up = slabUp + 8 * grow;
      for (const x of [f + 0.02, t - 0.02]) for (const y of [a, b]) line([at(x, y, slabUp), at(x, y, up)], COLORS.steel, 1.4, { pane: "stationRoof" });
      if (!open) fill(ring(f, t, a, b, up), "#0f766e", 1, "stationRoof");
      line([at(f, a, up), at(t, a, up)], "#ccfbf1", 1, { pane: "stationRoof" });
    }
    return g;
  }
  // An arched glass hall over the platforms and the track: the train is seen inside.
  const cover = s.size === "MAIN" ? 0.62 : 0.4;
  const [f, t] = [0.5 - cover / 2, 0.5 + cover / 2];
  const reach = inner + wide * 0.82;
  const eave = slabUp + 7 * grow;
  const rise = 13 * grow;
  const arch = (x: number) => eave + rise * Math.sqrt(Math.max(0, 1 - x * x));
  const roof = { pane: "stationRoof" };
  const BAYS = s.size === "MAIN" ? 7 : 5;
  for (let b = 0; b <= BAYS; b++) for (const x of [-1, 1]) line([at(f + ((t - f) * b) / BAYS, x * reach, slabUp), at(f + ((t - f) * b) / BAYS, x * reach, eave)], COLORS.steel, Math.max(1, 1.6 * grow), roof);
  const SLICES = 8;
  const order = Array.from({ length: SLICES }, (_, i) => i).sort((p, q) => (low === 1 ? p - q : q - p));
  for (const i of open ? [] : order) {
    const [x0, x1] = [-1 + (2 * i) / SLICES, -1 + (2 * (i + 1)) / SLICES];
    // Lighter towards the light at the top left, darker down the other side.
    const lit = ["#94a3b8", "#a8c0d6", "#c3dcee", "#e0f2fe"][Math.min(3, Math.floor(((1 - Math.abs((x0 + x1) / 2 + low * 0.25)) * 4)))] ?? "#94a3b8";
    const edge = (x: number, back: boolean) => Array.from({ length: N + 1 }, (_, k) => at(back ? t - ((t - f) * k) / N : f + ((t - f) * k) / N, x * reach, arch(x)));
    fill([...edge(x0, false), ...edge(x1, true)], lit, 0.42, "stationRoof");
  }
  for (let b = 0; b <= BAYS; b++) {
    const end = b === 0 || b === BAYS;
    line(Array.from({ length: 13 }, (_, k) => at(f + ((t - f) * b) / BAYS, (-1 + k / 6) * reach, arch(-1 + k / 6))), end ? "#0f2744" : "#f8fafc", Math.max(1, (end ? 2.4 : 1.3) * grow), { ...roof, opacity: open ? 0.18 : end ? 0.9 : 0.8 });
  }
  for (const x of [-1, 0, 1]) line(Array.from({ length: N + 1 }, (_, k) => at(f + ((t - f) * k) / N, x * reach, arch(x))), x ? "#0f2744" : "#f59e0b", Math.max(1, (x ? 1.8 : 1.6) * grow), { ...roof, opacity: open ? 0.18 : 0.9 });
  return g;
}

/** The yellow name board, below the station. */
export function stationBoard(s: MapStation, open = false): L.DivIcon {
  const text = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const name = text(s.name);
  return L.divIcon({
    className: "surya-station-board",
    html: `<span style="position:absolute;top:0;left:0;transform:translateX(-50%);display:inline-flex;flex-direction:column;align-items:center"><span style="display:flex"><span style="width:2px;height:6px;margin-right:34px;background:#334155"></span><span style="width:2px;height:6px;background:#334155"></span></span><span style="white-space:nowrap;border-radius:3px;border:2px solid #111827;background:#facc15;color:#111827;font:800 ${s.size === "HALT" ? 10 : 12}px/1.35 system-ui,sans-serif;padding:1px 7px;box-shadow:0 2px 5px rgba(0,0,0,.35)">${name} <span style="font-weight:600;opacity:.75">${s.code}</span></span>${open && s.times ? `<span style="margin-top:2px;white-space:nowrap;border-radius:3px;background:#0f2744;color:#fff;font:600 11px/1.5 system-ui,sans-serif;padding:0 7px">${text(s.times)}</span>` : ""}</span>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

/** Where the name board stands: just below the platform nearer the bottom of the screen. */
export function boardPoint(s: MapStation, poly: P[], cum: number[], mPerPx: number, trainPx: number): P {
  const [k0, k1] = platformRange(s, cum[cum.length - 1] ?? 0);
  const p = trackPointAt(poly, cum, (k0 + k1) / 2) as P;
  const [a, b] = [trackPointAt(poly, cum, k0) as P, trackPointAt(poly, cum, k1) as P];
  const kx = 111_320 * Math.cos((p[0] * Math.PI) / 180);
  const [ex, ey] = [Math.abs(b[1] - a[1]) * kx, Math.abs(b[0] - a[0]) * 110_540];
  const d = Math.hypot(ex, ey) || 1;
  // Beside a line running up the screen, the board goes below the platform's end.
  const down = (ex / d) * (trainPx / 2 + 30) * mPerPx + (ey / d) * (ey / 2 + 8 * mPerPx);
  return [p[0] - down / 110_540, p[1]];
}
