/**
 * Bus stands drawn as places on the map: a yard with numbered bays, a canopy the bus stands under, a platform with
 * people waiting and the station building behind; smaller points are a roadside shelter. Everything is drawn in
 * screen pixels, turned to the road, and height is a shift towards the top of the screen.
 */
import L from "leaflet";

export interface MapBusStand {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** Which way the road runs past it (degrees from north, in the bus's direction). */
  heading: number;
  /** MAIN: a big bus station. STOP: a town's bus stand. SHELTER: a roadside point. */
  size: "MAIN" | "STOP" | "SHELTER";
  /** Its times, shown under the name board while the stand is open. */
  times?: string;
}

type XY = [number, number];
/** How large stands and the bus are drawn at each zoom. */
export const standScale = (zoom: number) => (zoom >= 19 ? 1.3 : zoom >= 18 ? 1.15 : zoom >= 17 ? 1 : 0.85);
/** Stands are drawn from this zoom on, where the bus is drawn from above. */
export const STAND_ZOOM = 16;

const BAY = 28;
const LAYOUT = {
  MAIN: { bays: 7, half: 118, hall: 92, deep: 46, high: 42 },
  STOP: { bays: 4, half: 74, hall: 54, deep: 34, high: 36 },
  SHELTER: { bays: 1, half: 58, hall: 0, deep: 0, high: 0 },
} as const;

const seeded = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (n: number) => {
    const x = Math.sin((h >>> 0) * 0.0001 + n * 127.1) * 43758.5453;
    return x - Math.floor(x);
  };
};

/** Direction of the road on the screen, and the side the stand is on: the left, unless that would put the building in front of the bays. */
function frame(heading: number) {
  const a = (heading * Math.PI) / 180;
  const f: XY = [Math.sin(a), -Math.cos(a)];
  const left: XY = [-Math.cos(a), -Math.sin(a)];
  const side = left[1] > 0.35 ? -1 : 1;
  return { f, out: [left[0] * side, left[1] * side] as XY, side };
}

/** The bay the bus uses at a stand. */
const bayOf = (s: MapBusStand) => (s.size === "SHELTER" ? 0 : 1 + Math.floor(seeded(s.id)(1) * (LAYOUT[s.size].bays - 2)));
const bayU = (s: MapBusStand, i: number) => (i - (LAYOUT[s.size].bays - 1) / 2) * BAY;

/** Where the bus stands while it is halted: metres-true place on the map for this zoom, and which way it faces. */
export function bayPlace(s: MapBusStand, zoom: number, mPerPx: number): { lat: number; lng: number; heading: number } {
  const { f, out, side } = frame(s.heading);
  const k = standScale(zoom);
  const [u, v] = s.size === "SHELTER" ? [0, 19] : [bayU(s, bayOf(s)), 80];
  const x = (f[0] * u + out[0] * v) * k * mPerPx;
  const y = (f[1] * u + out[1] * v) * k * mPerPx;
  return { lat: s.lat - y / 110_540, lng: s.lng + x / (111_320 * Math.cos((s.lat * Math.PI) / 180)), heading: s.size === "SHELTER" ? s.heading : s.heading - side * 90 };
}

const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const PEOPLE = ["#1d4ed8", "#b91c1c", "#0f766e", "#7c3aed", "#c2410c", "#be185d", "#334155"];
const COACHES = [["#e2e8f0", "#94a3b8", "#cbd5e1"], ["#bfdbfe", "#60a5fa", "#93c5fd"], ["#fecaca", "#ef4444", "#f87171"], ["#fde68a", "#d97706", "#fbbf24"]];

/** The two pictures of a stand: what lies under the bus, and the canopy over it. */
export function standSvg(s: MapBusStand, zoom: number, open: boolean, busHere: boolean): { base: string; roof: string; middle: XY; foot: XY } {
  const { f, out } = frame(s.heading);
  const k = standScale(zoom);
  const rnd = seeded(s.id);
  const { bays, half, hall, deep, high } = LAYOUT[s.size];
  const shelter = s.size === "SHELTER";
  /** u along the road, v away from it, h up. */
  const p = (u: number, v: number, h = 0): XY => [(f[0] * u + out[0] * v) * k, (f[1] * u + out[1] * v) * k - h * k];
  const n = (x: number) => Math.round(x * 10) / 10;
  const pts = (ps: XY[]) => ps.map(([x, y]) => `${n(x)},${n(y)}`).join(" ");
  const poly = (ps: XY[], fill: string, more = "") => `<polygon points="${pts(ps)}" fill="${fill}" ${more}/>`;
  const line = (ps: XY[], color: string, w: number, more = "") => `<polyline points="${pts(ps)}" fill="none" stroke="${color}" stroke-width="${n(w * k)}" ${more}/>`;
  const rect = (u0: number, u1: number, v0: number, v1: number, h = 0): XY[] => [p(u0, v0, h), p(u1, v0, h), p(u1, v1, h), p(u0, v1, h)];
  const at = (a: XY, b: XY, t: number): XY => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

  /** Walls that face the bottom of the screen, then the top. `face` draws on each wall: its foot from left to right, and its height. */
  const box = (u0: number, u1: number, v0: number, v1: number, h0: number, h1: number, wall: string, dark: string, top: string, face?: (a: XY, b: XY, height: number, front: boolean) => string) => {
    const foot = rect(u0, u1, v0, v1, h0);
    const middle = at(foot[0]!, foot[2]!, 0.5);
    const walls = foot
      .map((a, i) => ({ a, b: foot[(i + 1) % 4]!, i }))
      .filter(({ a, b }) => (a[1] + b[1]) / 2 > middle[1] + 0.05)
      .map(({ a, b, i }) => {
        const [l, r] = a[0] <= b[0] ? [a, b] : [b, a];
        const up = (h1 - h0) * k;
        const flat = Math.abs(r[0] - l[0]) > Math.abs(r[1] - l[1]);
        return poly([l, r, [r[0], r[1] - up], [l[0], l[1] - up]], flat ? wall : dark) + (face ? face(l, r, up, i === 0) : "");
      });
    return walls.join("") + (top === "none" ? "" : poly(rect(u0, u1, v0, v1, h1), top));
  };
  /** A pane on a wall: from share x0 to x1 along it, y0 to y1 up it. */
  const pane = (a: XY, b: XY, up: number, x0: number, x1: number, y0: number, y1: number, fill: string, more = "") => {
    const [l, r] = [at(a, b, x0), at(a, b, x1)];
    return poly([[l[0], l[1] - up * y0], [r[0], r[1] - up * y0], [r[0], r[1] - up * y1], [l[0], l[1] - up * y1]], fill, more);
  };
  const glass = (count: number, y0: number, y1: number) => (a: XY, b: XY, up: number) =>
    Array.from({ length: count }, (_, i) => pane(a, b, up, (i + 0.18) / count, (i + 0.82) / count, y0, y1, rnd(i + 40) > 0.35 ? "#fde68a" : "#7dd3fc", 'stroke="#1e3a5f" stroke-width=".6"')).join("");

  const person = (u: number, v: number, h: number, i: number, walk?: XY) => {
    const [x, y] = p(u, v, h);
    const move = walk ? (() => { const [x1, y1] = p(u + walk[0], v + walk[1], h); return `class="surya-walk" style="--dx:${n(x1 - x)}px;--dy:${n(y1 - y)}px;animation-duration:${(6 + rnd(i) * 7).toFixed(1)}s;animation-delay:-${(rnd(i + 3) * 9).toFixed(1)}s"`; })() : `class="surya-wait" style="animation-delay:-${(rnd(i + 5) * 3).toFixed(1)}s"`;
    const c = PEOPLE[Math.floor(rnd(i + 9) * PEOPLE.length)]!;
    return { y, svg: `<g transform="translate(${n(x)} ${n(y)}) scale(${n(k)})"><g ${move}><ellipse cx="1" cy=".4" rx="2.8" ry="1.3" fill="#0f172a" opacity=".28"/><path d="M-1.9 0V-4.6Q-1.9-6.6 0-6.6T1.9-4.6V0Z" fill="${c}"/><circle cy="-8" r="1.75" fill="${["#8d5524", "#c68642", "#6b3f1d"][i % 3]}"/></g></g>` };
  };
  const tree = (u: number, v: number, i: number) => {
    const [x, y] = p(u, v);
    const r = 7 + rnd(i) * 3;
    return { y, svg: `<g transform="translate(${n(x)} ${n(y)}) scale(${n(k)})"><ellipse cx="3" cy="1" rx="${n(r)}" ry="${n(r * 0.5)}" fill="#0f172a" opacity=".22"/><rect x="-1.2" y="-9" width="2.4" height="9" fill="#78350f"/><circle cy="-13" r="${n(r)}" fill="#166534"/><circle cx="-1.6" cy="-15" r="${n(r * 0.72)}" fill="#16a34a"/><circle cx="-2.6" cy="-17" r="${n(r * 0.36)}" fill="#4ade80" opacity=".7"/></g>` };
  };

  const under: string[] = [];
  /** Things standing up, drawn from the back of the screen to the front. */
  const things: { y: number; svg: string }[] = [];
  const roof: string[] = [];
  const back = shelter ? 60 : 124 + deep + 12;
  const ground = rect(-half, half, shelter ? 9 : 12, back);

  // ── Yard ──
  under.push(poly(ground.map(([x, y]) => [x + 3 * k, y + 5 * k] as XY), "#0f172a", 'opacity=".18"'));
  under.push(poly(ground, "#e7e5e4", `class="surya-stand-ground" style="pointer-events:auto;cursor:pointer" stroke="${open ? "#f59e0b" : "#a8a29e"}" stroke-width="${open ? 2.5 : 1}" stroke-linejoin="round"`));
  if (shelter) {
    under.push(poly([p(-half, 3), p(half, 3), p(half - 16, 30), p(-half + 16, 30)], "#4b5563"));
    under.push(line([p(-half + 4, 9), p(half - 4, 9)], "#f8fafc", 1.2, `stroke-dasharray="${7 * k} ${6 * k}"`));
    if (busHere) under.push(poly([p(-26, 8), p(26, 8), p(26, 29), p(-26, 29)], "#10b981", 'opacity=".35" class="surya-bay"'));
    under.push(box(-half + 16, half - 16, 31, 52, 0, 3, "#94a3b8", "#64748b", "#d6dbe3"));
    under.push(line([p(-half + 16, 32.5, 3), p(half - 16, 32.5, 3)], "#facc15", 1.8));
    things.push({ y: p(0, 46, 3)[1], svg: box(-18, 18, 44, 47, 3, 7, "#b45309", "#92400e", "#d97706") });
    for (const u of [-22, 22]) things.push({ y: p(u, 48)[1] - 0.1, svg: line([p(u, 48, 3), p(u, 48, 25)], "#475569", 1.8) });
    // The glass back, seen when it does not stand in front of the bench.
    things.push({ y: Math.min(p(0, 49)[1], p(0, 44)[1] - 1), svg: poly([p(-22, 49, 5), p(22, 49, 5), p(22, 49, 23), p(-22, 49, 23)], "#bae6fd", 'opacity=".45" stroke="#0369a1" stroke-width=".8"') });
    const post = p(-34, 38, 3);
    things.push({ y: post[1], svg: line([post, p(-34, 38, 27)], "#334155", 1.6) + `<g transform="translate(${n(post[0])} ${n(post[1] - 27 * k)}) scale(${n(k)})"><rect x="-8" y="-8" width="16" height="12" rx="2.5" fill="#1d4ed8" stroke="#fff" stroke-width="1.2"/><rect x="-4.6" y="-5.6" width="9.2" height="5.8" rx="1.3" fill="#fff"/><rect x="-3.6" y="-4.6" width="7.2" height="2.3" fill="#1d4ed8"/><circle cx="-2.6" cy="1.2" r="1.1" fill="#fff"/><circle cx="2.6" cy="1.2" r="1.1" fill="#fff"/></g>` });
    for (let i = 0; i < 5; i++) things.push(person(-26 + i * 12 + rnd(i) * 6, 37 + rnd(i + 7) * 5, 3, i, i === 4 ? [-22, 2] : undefined));
    things.push(tree(half - 9, 50, 2), tree(-half + 8, 48, 3));
    if (!open) roof.push(poly(rect(-25, 25, 37, 51, 25), "#0f766e", 'stroke="#ccfbf1" stroke-width="1"'), poly(rect(-25, 25, 37, 41, 25.5), "#14b8a6"));
    else roof.push(poly(rect(-25, 25, 37, 51, 25), "none", 'stroke="#0f766e" stroke-width="1" stroke-dasharray="3 3" opacity=".6"'));
  } else {
    const reach = (bays * BAY) / 2;
    under.push(poly(rect(-half + 3, half - 3, 12, 107), "#4b5563"));
    // Gates to the road, in at one end and out at the other.
    for (const u of [-half + 24, half - 24]) under.push(poly([p(u - 17, 1), p(u + 17, 1), p(u + 13, 14), p(u - 13, 14)], "#4b5563"));
    for (const [u, t] of [[-half + 24, "IN"], [half - 24, "OUT"]] as const) { const q = p(u, 22); under.push(`<text x="${n(q[0])}" y="${n(q[1] + 3 * k)}" text-anchor="middle" font-size="${n(8 * k)}" font-weight="800" fill="#f8fafc" opacity=".85" font-family="system-ui,sans-serif">${t}</text>`); }
    under.push(line([p(-half + 42, 34), p(half - 42, 34)], "#fde68a", 1.4, `stroke-dasharray="${9 * k} ${7 * k}"`));
    const mine = bayOf(s);
    for (let i = 0; i <= bays; i++) under.push(line([p(-reach + i * BAY, 56), p(-reach + i * BAY, 106)], "#f8fafc", 1.5));
    if (busHere) under.push(poly(rect(bayU(s, mine) - BAY / 2 + 1, bayU(s, mine) + BAY / 2 - 1, 54, 106), "#10b981", 'opacity=".4" class="surya-bay"'));
    // The platform the bays end at.
    under.push(box(-half + 6, half - 6, 107, 125, 0, 4, "#94a3b8", "#64748b", "#d6dbe3"));
    under.push(line([p(-half + 7, 108.5, 4), p(half - 7, 108.5, 4)], "#facc15", 2));
    under.push(poly(rect(-half + 6, half - 6, 125, back - 3), "#d6d3d1"));

    // Other buses in the yard, nose to the platform.
    for (let i = 0; i < bays; i++) {
      if (i === mine || rnd(i + 60) > 0.55) continue;
      const u = bayU(s, i);
      const [top, side, light] = COACHES[Math.floor(rnd(i + 70) * COACHES.length)]!;
      under.push(poly(rect(u - 8, u + 12, 58, 104).map(([x, y]) => [x, y + 2] as XY), "#0f172a", 'opacity=".3"'));
      things.push({
        y: p(u, 80)[1],
        svg: box(u - 9, u + 9, 58, 102, 2, 14, side!, side!, top!, (a, b, up) => pane(a, b, up, 0.06, 0.94, 0.42, 0.84, "#1e293b")) +
          poly(rect(u - 5.5, u + 5.5, 72, 84, 14.5), light!) + poly(rect(u - 7.5, u + 7.5, 96, 101, 14.5), "#1e293b"),
      });
    }
    // Bay numbers on the platform's edge.
    for (let i = 0; i < bays; i++) {
      const q = p(bayU(s, i), 112, 4);
      const on = busHere && i === mine;
      things.push({ y: q[1], svg: `<g transform="translate(${n(q[0])} ${n(q[1])}) scale(${n(k)})"><rect x="-.7" y="-13" width="1.4" height="13" fill="#334155"/><rect x="-5.5" y="-20" width="11" height="9" rx="2" fill="${on ? "#059669" : "#0f2744"}" stroke="#fff" stroke-width=".9"/><text y="-13.2" text-anchor="middle" font-size="7" font-weight="800" fill="#fff" font-family="system-ui,sans-serif">${i + 1}</text></g>` });
    }
    const crowd = s.size === "MAIN" ? 18 : 10;
    for (let i = 0; i < crowd; i++) {
      const u = -half + 16 + ((2 * half - 32) * (i + rnd(i))) / crowd;
      things.push(person(u, 114 + rnd(i + 20) * 8, 4, i, i % 3 === 0 ? [(u > 0 ? -1 : 1) * (18 + rnd(i) * 26), 0] : undefined));
    }
    // Passengers going to the bus.
    if (busHere) for (let i = 0; i < 4; i++) things.push(person(bayU(s, mine) - 15 + i * 2, 109 + i * 3, 4, i + 30, [0, 3]));

    // ── The station building ──
    const [b0, b1] = [128, 128 + deep];
    under.push(poly(rect(-hall, hall, b0, b1).map(([x, y]) => [x + 7 * k, y + 5 * k] as XY), "#0f172a", 'opacity=".2"'));
    const middleY = p(0, (b0 + b1) / 2)[1];
    if (open) {
      // The roof is off: the waiting hall, its benches and the ticket counters.
      let inside = poly(rect(-hall, hall, b0, b1), "#fef3c7", 'stroke="#92400e" stroke-width="1"');
      for (let u = -hall + 12; u < hall - 6; u += 12) inside += line([p(u, b0), p(u, b1)], "#fde68a", 0.8);
      const kit: { y: number; svg: string }[] = [];
      const desks = Math.max(2, Math.round(hall / 26));
      for (let i = 0; i < desks; i++) {
        const u = -hall + 14 + i * 22;
        kit.push({ y: p(u, b1 - 7)[1], svg: box(u - 8, u + 8, b1 - 9, b1 - 5, 0, 7, "#0f766e", "#115e59", "#5eead4") }, person(u, b1 - 3, 0, i + 50), person(u + 1, b1 - 13, 0, i + 55));
      }
      for (let r = 0; r < (s.size === "MAIN" ? 3 : 2); r++)
        for (let u = -hall + 16; u < hall - 14; u += 26) {
          const v = b0 + 7 + r * 8;
          if (v > b1 - 14) continue;
          kit.push({ y: p(u, v)[1], svg: box(u - 9, u + 9, v - 1.4, v + 1.4, 1, 4.5, "#1d4ed8", "#1e40af", "#60a5fa") });
          if (rnd(u + r * 31) > 0.35) kit.push(person(u - 5 + rnd(u) * 10, v, 4, Math.abs(Math.round(u)) + r * 7 + 80));
        }
      inside += kit.sort((a, b) => a.y - b.y).map((x) => x.svg).join("");
      inside += box(-hall, hall, b0, b1, 0, 4, "rgba(253,240,213,.92)", "rgba(220,195,154,.92)", "none");
      things.push({ y: middleY, svg: inside });
    } else {
      const sign = (a: XY, b: XY, up: number, front: boolean) => {
        const w = Math.hypot(b[0] - a[0], b[1] - a[1]);
        let g = glass(Math.max(2, Math.round(w / (15 * k))), 0.1, 0.46)(a, b, up);
        if (!front || Math.abs(b[0] - a[0]) < w * 0.45) return g;
        g += pane(a, b, up, 0, 1, 0.62, 0.95, "#1d4ed8");
        const c = at(a, b, 0.5);
        const [dx, dy] = [(b[0] - a[0]) / w, (b[1] - a[1]) / w];
        return g + `<text transform="matrix(${dx.toFixed(3)} ${dy.toFixed(3)} 0 1 ${n(c[0])} ${n(c[1] - up * 0.69)})" text-anchor="middle" font-size="${n(up * 0.27)}" font-weight="800" letter-spacing="1" fill="#fff" font-family="system-ui,sans-serif">BUS STATION</text>`;
      };
      let house = box(-hall, hall, b0, b1, 0, high, "#fdf0d5", "#dcc39a", "#e2e8f0", sign);
      house += poly(rect(-hall + 3, hall - 3, b0 + 3, b1 - 3, high), "#f1f5f9", 'stroke="#94a3b8" stroke-width=".8"');
      // On the roof: solar panels, a water tank, and at a big station a taller middle with a clock.
      const roofThings: { y: number; svg: string }[] = [];
      for (let i = 0; i < (s.size === "MAIN" ? 4 : 2); i++) {
        const u = hall - 14 - i * 13;
        roofThings.push({ y: p(u, b0 + deep / 2)[1], svg: poly([p(u - 5, b0 + 7, high + 1), p(u + 5, b0 + 7, high + 1), p(u + 5, b1 - 8, high + 5), p(u - 5, b1 - 8, high + 5)], "#1e3a8a", 'stroke="#93c5fd" stroke-width=".8"') });
      }
      const tank = p(-hall + 13, b1 - 11, high);
      roofThings.push({ y: tank[1], svg: `<g transform="translate(${n(tank[0])} ${n(tank[1])}) scale(${n(k)})"><path d="M-5 0V-8H5V0Q0 3-5 0" fill="#0f172a"/><ellipse cy="-8" rx="5" ry="2.4" fill="#334155"/></g>` });
      if (s.size === "MAIN") {
        const face = p(0, b0 + 6, high + 14);
        roofThings.push({ y: p(0, b0 + deep / 2)[1], svg: box(-17, 17, b0 + 6, b1 - 6, high, high + 15, "#fdf0d5", "#dcc39a", "#b4532a") + `<g transform="translate(${n(face[0])} ${n(face[1] - 9 * k)}) scale(${n(k)})"><circle r="6.5" fill="#fff" stroke="#0f2744" stroke-width="1.6"/><path d="M0 0V-4.2M0 0L2.8 1.6" stroke="#0f2744" stroke-width="1.2" stroke-linecap="round"/></g>` });
      }
      house += roofThings.sort((a, b) => a.y - b.y).map((x) => x.svg).join("");
      things.push({ y: middleY, svg: house });
    }
    for (const [i, [u, v]] of ([[-half + 9, back - 9], [half - 9, back - 9], [-half + 11, 46], [half - 11, 46]] as XY[]).entries()) things.push(tree(u, v, i));

    // ── The canopy over the bays: a ridge above every bay, on steel posts ──
    const [c0, c1, eave] = [64, 116, 20];
    for (let i = 0; i <= bays; i++) for (const v of [c0 + 2, c1 - 3]) roof.push(line([p(-reach + i * BAY, v, v > 107 ? 4 : 0), p(-reach + i * BAY, v, eave)], "#475569", 1.8, open ? 'opacity=".35"' : ""));
    for (let i = 0; i < bays; i++) {
      const [u0, um, u1] = [-reach + i * BAY, -reach + (i + 0.5) * BAY, -reach + (i + 1) * BAY];
      const slope = (a: number, ha: number, b: number, hb: number): XY[] => [p(a, c0, ha), p(b, c0, hb), p(b, c1, hb), p(a, c1, ha)];
      // Over the Surya bus the sheets are clearer, so it is seen standing inside.
      const o = open ? 0 : busHere && i === mine ? 0.34 : 0.8;
      const edge = `stroke="#0f2744" stroke-width=".7" stroke-opacity="${open ? 0.25 : 0.6}" fill-opacity="${o}"`;
      const lit = f[0] >= 0 ? ["#38bdf8", "#0284c7"] : ["#0284c7", "#38bdf8"];
      roof.push(poly(slope(u0, eave, um, eave + 6), lit[0]!, edge), poly(slope(um, eave + 6, u1, eave), lit[1]!, edge));
      if (!open) roof.push(line([p(um, c0, eave + 6), p(um, c1, eave + 6)], "#e0f2fe", 1.2));
    }
  }

  const wrap = (body: string) => `<svg width="1" height="1" style="position:absolute;left:0;top:0;overflow:visible;pointer-events:none" aria-hidden="true">${body}</svg>`;
  const ys = ground.map((q) => q[1]);
  const xs = ground.map((q) => q[0]);
  return {
    base: wrap(under.join("") + things.sort((a, b) => a.y - b.y).map((x) => x.svg).join("")),
    roof: wrap(roof.join("")),
    middle: p(0, (12 + back) / 2, 8),
    // Just below the stand, clear of the road where that runs beneath it.
    foot: [(Math.min(...xs) + Math.max(...xs)) / 2, Math.max(...ys, 8 * k) + 6],
  };
}

/** The blue name board under a stand. */
const boardHtml = (s: MapBusStand, open: boolean, [x, y]: XY) =>
  `<span style="position:absolute;left:${Math.round(x)}px;top:${Math.round(y)}px;transform:translateX(-50%);display:inline-flex;flex-direction:column;align-items:center;pointer-events:auto;cursor:pointer"><span style="white-space:nowrap;border-radius:4px;border:2px solid #fff;background:#1d4ed8;color:#fff;font:800 ${s.size === "SHELTER" ? 11 : 12}px/1.4 system-ui,sans-serif;padding:1px 8px;box-shadow:0 2px 5px rgba(0,0,0,.4)">${esc(s.name)}</span>${open && s.times ? `<span style="margin-top:2px;white-space:nowrap;border-radius:3px;background:#0f2744;color:#fff;font:600 11px/1.5 system-ui,sans-serif;padding:0 7px">${esc(s.times)}</span>` : ""}</span>`;

let styled = false;
function addStyle() {
  if (styled || typeof document === "undefined") return;
  styled = true;
  const el = document.createElement("style");
  el.textContent =
    "@keyframes surya-walk{0%,100%{transform:translate(0,0)}45%,55%{transform:translate(var(--dx),var(--dy))}}.surya-walk{animation:surya-walk 9s ease-in-out infinite}@keyframes surya-wait{0%,100%{transform:translateY(0)}50%{transform:translateY(-.7px)}}.surya-wait{animation:surya-wait 2.6s ease-in-out infinite}@keyframes surya-bay{0%,100%{opacity:.22}50%{opacity:.5}}.surya-bay{animation:surya-bay 2s ease-in-out infinite}@media (prefers-reduced-motion: reduce){.surya-walk,.surya-wait,.surya-bay{animation:none}}";
  document.head.appendChild(el);
}

/** Draws one stand: panes "station" and "standRoof" lie below and above the bus. */
export function drawStand(s: MapBusStand, zoom: number, open: boolean, busHere: boolean, onClick: () => void): L.LayerGroup {
  addStyle();
  const g = L.layerGroup();
  const { base, roof, foot } = standSvg(s, zoom, open, busHere);
  const icon = (html: string) => L.divIcon({ className: "surya-bus-stand", html, iconSize: [0, 0], iconAnchor: [0, 0] });
  L.marker([s.lat, s.lng], { icon: icon(base), pane: "station", keyboard: false }).on("click", onClick).addTo(g);
  L.marker([s.lat, s.lng], { icon: icon(roof), pane: "standRoof", interactive: false, keyboard: false }).addTo(g);
  L.marker([s.lat, s.lng], { icon: icon(boardHtml(s, open, foot)), pane: "standRoof", title: open ? "Close the bus stand" : `See inside ${s.name}`, alt: s.name }).on("click", onClick).addTo(g);
  return g;
}
