// Traces the railway line between every two neighbouring stops of Surya's trains and writes
// functions/src/catalog/railTracks.json. Lines, level crossings, bridges, tunnels and station places are
// OpenStreetMap data (Overpass, in map squares saved in the temp folder). Where there is no railway (Surya's own
// lines, such as the Mangaluru line down the Shiradi ghat) the track follows the lie of the land beside the road
// (public OSRM router), smoothed to railway curves. Only station coordinates are sent. Run when routes change:
//   npm --prefix functions run build && node scripts/fetch-rail-tracks.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const LIB = process.env.SURYA_LIB ?? "../functions/lib";
const { buildDemoTrains, haltsBetween } = require(`${LIB}/catalog/demoCatalog.js`);
const { getStationCoords } = require(`${LIB}/tracking/geo.js`);
const { getStation } = require(`${LIB}/shared/index.js`);
const OUT = new URL("../functions/src/catalog/railTracks.json", import.meta.url);
const DIR = join(tmpdir(), "surya-rail-tracks");
mkdirSync(DIR, { recursive: true });
const HEADERS = { "User-Agent": "surya-bus-roads/1.0" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- What is needed: every pair of neighbouring stops, once whichever way it runs ----------
const trains = buildDemoTrains("2026-12-24");
const pairs = new Map(); // "A>B" (codes in order) -> timetable km
for (const t of trains)
  for (let i = 1; i < t.stops.length; i++) {
    const [a, b] = [t.stops[i - 1], t.stops[i]];
    const [p, q] = a.code < b.code ? [a.code, b.code] : [b.code, a.code];
    if (!pairs.has(`${p}>${q}`)) pairs.set(`${p}>${q}`, b.distanceKm - a.distanceKm);
  }
// Neighbours before Pandavapura became a stop: runs that left earlier, and trains until the timetable is loaded.
if (!pairs.has("MYA>SRGP")) pairs.set("MYA>SRGP", 31);
const codes = new Set([...pairs.keys()].flatMap((k) => k.split(">")));
for (const k of pairs.keys()) for (const h of haltsBetween(...k.split(">"))) codes.add(h.code);

// ---------- Map squares ----------
const SIZE = 2;
const squares = new Set();
for (const k of pairs.keys()) {
  const [a, b] = k.split(">").map(getStationCoords);
  if (!a || !b) continue;
  const n = Math.ceil(Math.max(Math.abs(a.lat - b.lat), Math.abs(a.lng - b.lng)) / 0.2) + 1;
  for (let i = 0; i <= n; i++)
    for (const [dy, dx] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
      const la = a.lat + ((b.lat - a.lat) * i) / n + dy;
      const ln = a.lng + ((b.lng - a.lng) * i) / n + dx;
      squares.add(`${Math.floor(la / SIZE) * SIZE}_${Math.floor(ln / SIZE) * SIZE}`);
    }
}
const SERVERS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass-api.de/api/interpreter"];
const todo = [...squares].filter((q) => !existsSync(join(DIR, `${q}.json`)));
if (process.env.PARTIAL !== "1")
  await Promise.all(
    [0, 1, 2].map(async () => {
      for (let q; (q = todo.shift()); ) {
        const [la, ln] = q.split("_").map(Number);
        const box = `${la},${ln},${la + SIZE},${ln + SIZE}`;
        const query = `[out:json][timeout:120][maxsize:536870912];(way[railway~"^(rail|narrow_gauge)$"][service!~"^(yard|spur)$"](${box}););out body geom qt;(node[railway~"^(level_crossing|signal|station|halt)$"](${box}););out body qt;`;
        let ok = false;
        for (let i = 0; i < 30 && !ok; i++) {
          try {
            const res = await fetch(SERVERS[i % 8 === 7 ? 1 : 0], { method: "POST", headers: { ...HEADERS, "Content-Type": "application/x-www-form-urlencoded" }, body: `data=${encodeURIComponent(query)}`, signal: AbortSignal.timeout(130_000) });
            const text = await res.text();
            // A busy server can answer 200 with an error page, or stop half way and say so in "remark".
            if (!res.ok || JSON.parse(text).remark) throw new Error("busy");
            writeFileSync(join(DIR, `${q}.json`), text);
            ok = true;
          } catch {
            await wait(2000 + 500 * i);
          }
        }
        if (!ok) throw new Error(`Map square ${q} could not be fetched; run again (saved squares are reused).`);
        console.log(`${q} saved, ${todo.length} left`);
      }
    }),
  );

// ---------- The network ----------
const KY = 110.574;
const kx = (lat) => 111.32 * Math.cos((lat * Math.PI) / 180);
const dist = (a, b) => Math.hypot((b[0] - a[0]) * KY, (b[1] - a[1]) * kx((a[0] + b[0]) / 2));
const pos = new Map(); // node id -> [lat, lng]
const ways = new Map();
const crossings = new Set();
const stationNodes = [];
for (const q of squares) {
  const f = join(DIR, `${q}.json`);
  if (!existsSync(f)) continue;
  for (const e of JSON.parse(readFileSync(f, "utf8")).elements) {
    if (e.type === "way") {
      if (ways.has(e.id) || !e.geometry) continue;
      e.nodes.forEach((id, i) => e.geometry[i] && pos.set(id, [e.geometry[i].lat, e.geometry[i].lon]));
      const t = e.tags;
      const slow = t.service ? 1.6 : t.usage === "industrial" || t.usage === "tourism" || t.usage === "military" ? 2.5 : t.usage === "main" ? 1 : 1.05;
      ways.set(e.id, { nodes: e.nodes.filter((id) => pos.has(id)), slow, bridge: Boolean(t.bridge && t.bridge !== "no"), tunnel: Boolean(t.tunnel && t.tunnel !== "no") });
    } else if (e.tags.railway === "level_crossing") crossings.add(e.id);
    else if (e.tags.railway !== "signal" && !/subway|light_rail|monorail/.test(`${e.tags.station} ${e.tags.subway === "yes" ? "subway" : ""}`)) stationNodes.push({ at: [e.lat, e.lon], ref: (e.tags.ref ?? "").toUpperCase(), name: e.tags["name:en"] ?? e.tags.name ?? "" });
  }
}
console.log(`${ways.size} lines, ${pos.size} points, ${stationNodes.length} stations on the map`);

// Pieces of line in a grid, to find the lines near a place.
const CELL = 0.02;
const grid = new Map();
for (const [id, w] of ways)
  for (let i = 1; i < w.nodes.length; i++) {
    const [a, b] = [pos.get(w.nodes[i - 1]), pos.get(w.nodes[i])];
    const steps = Math.ceil(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) / CELL) + 1;
    const seen = new Set();
    for (let s = 0; s <= steps; s++) seen.add(`${Math.floor((a[0] + ((b[0] - a[0]) * s) / steps) / CELL)}_${Math.floor((a[1] + ((b[1] - a[1]) * s) / steps) / CELL)}`);
    for (const c of seen) (grid.get(c) ?? grid.set(c, []).get(c)).push([id, i]);
  }
/** The nearest point of each line within `radius` km of `p`: [way, piece, share along the piece, km away]. */
function linesNear(p, radius) {
  const r = Math.ceil(radius / (CELL * 100));
  const best = new Map();
  const cy = Math.floor(p[0] / CELL);
  const cx = Math.floor(p[1] / CELL);
  for (let y = cy - r; y <= cy + r; y++)
    for (let x = cx - r; x <= cx + r; x++)
      for (const [id, i] of grid.get(`${y}_${x}`) ?? []) {
        const w = ways.get(id);
        const [a, b] = [pos.get(w.nodes[i - 1]), pos.get(w.nodes[i])];
        const k = kx(p[0]);
        const [ax, ay, bx, by] = [(a[1] - p[1]) * k, (a[0] - p[0]) * KY, (b[1] - p[1]) * k, (b[0] - p[0]) * KY];
        const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = len2 ? Math.min(1, Math.max(0, -(ax * (bx - ax) + ay * (by - ay)) / len2)) : 0;
        const d = Math.hypot(ax + t * (bx - ax), ay + t * (by - ay));
        if (d <= radius && (!best.has(id) || d < best.get(id)[3])) best.set(id, [id, i, t, d]);
      }
  return [...best.values()].sort((a, b) => a[3] - b[3]);
}

// Where each Surya station is: the map's station with the same code (or name) near its place in our list, else that place.
const norm = (s) => s.toLowerCase().replace(/\b(junction|jn|railway|station|halt|road|rd|town|city|central|cantt?\.?|cantonment)\b/g, "").replace(/[^a-z]/g, "");
const alike = (a, b) => a.length > 3 && b.length > 3 && (a === b || (Math.abs(a.length - b.length) <= 2 && (a.startsWith(b.slice(0, -1)) || b.startsWith(a.slice(0, -1)))));
const place = new Map();
const moved = [];
// Two Surya stations never share one station of the map: the one with its code there has it, the other keeps its own place.
const taken = new Map();
for (const c of codes) for (const s of stationNodes) if (s.ref === c) taken.set(s, c);
for (const c of codes) {
  const g = getStationCoords(c);
  if (!g) continue;
  const own = [g.lat, g.lng];
  const mapped = getStation(c)?.halt && getStation(c)?.lat !== undefined ? linesNear(own, 0.4)[0] : null;
  if (mapped) {
    // A substation taken from this map (scripts/pick-substations.mjs): exactly there.
    const w = ways.get(mapped[0]);
    const [a, b] = [pos.get(w.nodes[mapped[1] - 1]), pos.get(w.nodes[mapped[1]])];
    place.set(c, { at: [a[0] + (b[0] - a[0]) * mapped[2], a[1] + (b[1] - a[1]) * mapped[2]], rail: true, halt: true });
    continue;
  }
  const halt = Boolean(getStation(c)?.halt);
  const n = norm(getStation(c)?.name ?? "");
  const close = stationNodes.map((s) => ({ s, d: dist(own, s.at) })).filter((x) => x.d < (halt ? 25 : 20)).sort((x, y) => x.d - y.d);
  const named = close.filter((x) => alike(norm(x.s.name), n));
  const coded = halt ? null : close.find((x) => x.s.ref === c && (x.d < 8 || named.includes(x)));
  const hit = coded ?? named.find((x) => x.d < (halt ? 25 : 8) && ![...taken].some(([s, o]) => o !== c && dist(s.at, x.s.at) < 0.6)) ?? null;
  if (hit) taken.set(hit.s, c);
  const at = hit ? hit.s.at : own;
  const near = linesNear(at, hit ? 0.6 : halt ? 0 : 2.5)[0];
  if (hit && !halt && hit.d > 3) moved.push(`${c} ${hit.d.toFixed(1)} km`);
  if (near) {
    const w = ways.get(near[0]);
    const [a, b] = [pos.get(w.nodes[near[1] - 1]), pos.get(w.nodes[near[1]])];
    place.set(c, { at: [a[0] + (b[0] - a[0]) * near[2], a[1] + (b[1] - a[1]) * near[2]], rail: true, halt });
  } else place.set(c, { at, rail: false, halt, known: Boolean(hit) });
}
console.log(`${[...place.values()].filter((p) => p.rail).length} of ${place.size} Surya stations are on a railway; moved more than 3 km: ${moved.join(", ") || "none"}`);

// At a station a train can change from any of its lines to another ("hub"). The points used become points of the lines.
const hubOf = new Map(); // node id -> hub number
const hubs = [];
const inserts = new Map(); // way -> [[piece, share, id]]
let newId = -1;
function addHub(at, radius, code) {
  const members = [];
  for (const [id, i, t] of linesNear(at, radius)) {
    const w = ways.get(id);
    const long = dist(pos.get(w.nodes[i - 1]), pos.get(w.nodes[i]));
    // A point already there (within 5 m) is used again: two points on one spot would cut the line between them.
    const SAME_KM = 0.005;
    let node = inserts.get(id)?.find((x) => x[0] === i && Math.abs(x[1] - t) * long < SAME_KM)?.[2];
    if (node !== undefined) void 0;
    else if (t * long < SAME_KM) node = w.nodes[i - 1];
    else if ((1 - t) * long < SAME_KM) node = w.nodes[i];
    else {
      node = newId--;
      const [a, b] = [pos.get(w.nodes[i - 1]), pos.get(w.nodes[i])];
      pos.set(node, [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      (inserts.get(id) ?? inserts.set(id, []).get(id)).push([i, t, node]);
    }
    members.push(node);
  }
  hubs.push({ code, at, members: [...new Set(members)] });
  for (const m of members) (hubOf.get(m) ?? hubOf.set(m, []).get(m)).push(hubs.length - 1);
}
const hubByCode = new Map();
for (const [c, p] of place) {
  if (!p.rail) continue;
  hubByCode.set(c, hubs.length);
  addHub(p.at, 0.3, c); // a big station's platforms are spread out
}
for (const s of stationNodes) addHub(s.at, 0.12, null);
for (const [id, list] of inserts) {
  const w = ways.get(id);
  const out = [];
  w.nodes.forEach((n, i) => {
    for (const [, , node] of list.filter((x) => x[0] === i).sort((a, b) => a[1] - b[1])) out.push(node);
    out.push(n);
  });
  w.nodes = out;
}

// Edges: the line between two points where something meets, with its shape.
const uses = new Map();
for (const w of ways.values()) w.nodes.forEach((n, i) => uses.set(n, (uses.get(n) ?? 0) + (i === 0 || i === w.nodes.length - 1 ? 1 : 2)));
const isVertex = (n) => uses.get(n) !== 2 || hubOf.has(n);
const byEnd = new Map(); // node -> pieces of way starting or ending there, before joining
const pieces = [];
for (const w of ways.values()) {
  let from = 0;
  for (let i = 1; i < w.nodes.length; i++) {
    if (i < w.nodes.length - 1 && !isVertex(w.nodes[i])) continue;
    const nodes = w.nodes.slice(from, i + 1);
    from = i;
    const p = { nodes, slow: w.slow, bridge: w.bridge, tunnel: w.tunnel, used: false };
    pieces.push(p);
    for (const n of [nodes[0], nodes[nodes.length - 1]]) (byEnd.get(n) ?? byEnd.set(n, []).get(n)).push(p);
  }
}
const edges = []; // { a, b, nodes, km, cost, spans: [kind, km0, km1] }
const out = new Map(); // node -> [edge number, +1 | -1]
for (const start of pieces) {
  if (start.used) continue;
  // Grow both ways through points where only two pieces meet.
  const chain = [[start, false]];
  start.used = true;
  for (const dir of [1, 0])
    for (;;) {
      const [p, rev] = dir ? chain[chain.length - 1] : chain[0];
      const end = (dir ? !rev : rev) ? p.nodes[p.nodes.length - 1] : p.nodes[0];
      const next = isVertex(end) ? null : (byEnd.get(end) ?? []).find((x) => !x.used);
      if (!next) break;
      next.used = true;
      const r = dir ? next.nodes[0] !== end : next.nodes[next.nodes.length - 1] !== end;
      dir ? chain.push([next, r]) : chain.unshift([next, r]);
    }
  const nodes = [];
  const spans = [];
  let km = 0;
  let cost = 0;
  for (const [p, rev] of chain) {
    const ns = rev ? [...p.nodes].reverse() : p.nodes;
    const k0 = km;
    ns.forEach((n, i) => {
      if (i === 0 && nodes.length) return;
      if (nodes.length) km += dist(pos.get(nodes[nodes.length - 1]), pos.get(n));
      nodes.push(n);
      if (crossings.has(n)) spans.push(["L", km, km]);
    });
    cost += (km - k0) * p.slow;
    if (p.bridge || p.tunnel) spans.push([p.tunnel ? "U" : "B", k0, km]);
  }
  if (nodes.length < 2 || km <= 0) continue;
  const n = edges.length;
  edges.push({ a: nodes[0], b: nodes[nodes.length - 1], nodes, km, cost, spans });
  (out.get(nodes[0]) ?? out.set(nodes[0], []).get(nodes[0])).push([n, 1]);
  (out.get(nodes[nodes.length - 1]) ?? out.set(nodes[nodes.length - 1], []).get(nodes[nodes.length - 1])).push([n, -1]);
}
console.log(`${edges.length} edges, ${hubs.length} station hubs`);

// ---------- Tracing ----------
const bearing = (p, q) => Math.atan2((q[1] - p[1]) * kx(p[0]), (q[0] - p[0]) * KY);
/** Direction of travel over the first (or last) 40 m or so of an edge. */
function dirAt(e, sign, atEnd) {
  const ns = sign > 0 ? e.nodes : e.headings ?? (e.headings = [...e.nodes].reverse());
  if (!atEnd) {
    let i = 1;
    while (i < ns.length - 1 && dist(pos.get(ns[0]), pos.get(ns[i])) < 0.04) i++;
    return bearing(pos.get(ns[0]), pos.get(ns[i]));
  }
  let i = ns.length - 2;
  while (i > 0 && dist(pos.get(ns[i]), pos.get(ns[ns.length - 1])) < 0.04) i--;
  return bearing(pos.get(ns[i]), pos.get(ns[ns.length - 1]));
}
for (const e of edges) e.dirs = [dirAt(e, 1, false), dirAt(e, 1, true), dirAt(e, -1, false), dirAt(e, -1, true)];
const turn = (a, b) => Math.abs(((((b - a) * 180) / Math.PI + 540) % 360) - 180);
const CHANGE_KM = 0.4; // changing line at a station
const REVERSE_KM = 25; // the engine running round to the other end: only when there is no other way

function trace(fromHub, toHub) {
  const goal = new Set(hubs[toHub].members);
  const target = hubs[toHub].at;
  const crow = dist(hubs[fromHub].at, target);
  const limit = crow * 3 + 60;
  const best = new Map();
  const prev = new Map();
  const heap = [];
  const push = (f, g, key) => {
    heap.push([f, g, key]);
    for (let i = heap.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  const go = (n, sign, g, from) => {
    const e = edges[n];
    const key = sign > 0 ? n * 2 : n * 2 + 1;
    const cost = g + e.cost;
    if (cost > limit || cost >= (best.get(key) ?? Infinity)) return;
    best.set(key, cost);
    prev.set(key, from);
    push(cost + dist(pos.get(sign > 0 ? e.b : e.a), target), cost, key);
  };
  for (const m of hubs[fromHub].members) for (const [n, s] of out.get(m) ?? []) go(n, s, 0, null);
  while (heap.length) {
    const [, g, key] = pop();
    if (g > best.get(key)) continue;
    const n = key >> 1;
    const sign = key & 1 ? -1 : 1;
    const e = edges[n];
    const end = sign > 0 ? e.b : e.a;
    if (goal.has(end)) {
      const path = [];
      for (let k = key; k !== null; k = prev.get(k)) path.unshift(k & 1 ? -((k >> 1) + 1) : (k >> 1) + 1);
      return { path, km: path.reduce((x, p) => x + edges[Math.abs(p) - 1].km, 0) };
    }
    const dir = e.dirs[sign > 0 ? 1 : 3];
    const step = (node, extra) => {
      for (const [m, s] of out.get(node) ?? []) {
        const back = turn(dir, edges[m].dirs[s > 0 ? 0 : 2]) > 60;
        if (m === n && s !== sign && !hubOf.has(end)) continue;
        go(m, s, g + extra + (back ? REVERSE_KM : 0), key);
      }
    };
    step(end, 0);
    for (const h of hubOf.get(end) ?? []) for (const m of hubs[h].members) if (m !== end) step(m, CHANGE_KM);
  }
  return null;
}

// ---------- Lines Surya has where there is no railway ----------
async function osrm(points) {
  const url = `https://router.project-osrm.org/route/v1/driving/${points.map((p) => `${p[1].toFixed(5)},${p[0].toFixed(5)}`).join(";")}?overview=full&geometries=geojson&continue_straight=true`;
  const file = join(DIR, `road_${points.map((p) => p.map((x) => x.toFixed(4)).join("_")).join("__").slice(0, 180)}.json`);
  if (!existsSync(file)) {
    for (let i = 0; ; i++) {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(30_000) }).catch(() => null);
      const j = res?.ok ? await res.json() : null;
      if (j?.code === "Ok") {
        writeFileSync(file, JSON.stringify(j.routes[0].geometry.coordinates.map(([x, y]) => [y, x])));
        await wait(1100);
        break;
      }
      if (i > 5) return null;
      await wait(2500 * (i + 1));
    }
  }
  return JSON.parse(readFileSync(file, "utf8"));
}
/**
 * A road's course eased to curves a train can take: points every 50 m, averaged over about 600 m, twice. The line runs
 * 120 m beside the road, from `lead` km after each end.
 */
function asRailway(pts, start, end, lead = 0) {
  const step = 0.05;
  let line = [pts[0]];
  let left = step;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1];
    let d = dist(a, pts[i]);
    while (d >= left) {
      a = [a[0] + ((pts[i][0] - a[0]) * left) / d, a[1] + ((pts[i][1] - a[1]) * left) / d];
      line.push(a);
      d = dist(a, pts[i]);
      left = step;
    }
    left -= d;
  }
  line.push(pts[pts.length - 1]);
  for (let round = 0; round < 3; round++) {
    if (round === 1) {
      const on = line;
      line = on.map((p, i) => {
        const [q, r] = [on[Math.max(0, i - 4)], on[Math.min(on.length - 1, i + 4)]];
        const [dx, dy] = [(r[1] - q[1]) * kx(p[0]), (r[0] - q[0]) * KY];
        const l = Math.hypot(dx, dy) || 1;
        const side = 0.12 * Math.min(1, Math.max(0, Math.min(i, on.length - 1 - i) * step - lead));
        return [p[0] + ((dx / l) * side) / KY, p[1] - ((dy / l) * side) / kx(p[0])];
      });
    }
    line = line.map((_, i) => {
      const r = Math.min(6, i, line.length - 1 - i);
      let y = 0;
      let x = 0;
      for (let j = i - r; j <= i + r; j++) (y += line[j][0]), (x += line[j][1]);
      return [y / (2 * r + 1), x / (2 * r + 1)];
    });
  }
  // The ends run into the station gently.
  const ease = (from, at) => {
    const off = [at[0] - from[0], at[1] - from[1]];
    return (d) => (d < 1 ? [off[0] * (1 - d) ** 2, off[1] * (1 - d) ** 2] : [0, 0]);
  };
  const [e0, e1] = [ease(line[0], start), ease(line[line.length - 1], end)];
  return line.map((p, i) => {
    const [u, v] = [e0(i * step), e1((line.length - 1 - i) * step)];
    return [p[0] + u[0] + v[0], p[1] + u[1] + v[1]];
  });
}

// ---------- Writing ----------
const TOL_KM = 0.003;
function simplify(pts) {
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const k = kx(pts[0][0]);
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay, bx, by] = [pts[a][1] * k, pts[a][0] * KY, pts[b][1] * k, pts[b][0] * KY];
    const L = Math.hypot(bx - ax, by - ay);
    let top = -1;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = [pts[i][1] * k - ax, pts[i][0] * KY - ay];
      const d = L > 1e-9 ? Math.abs((by - ay) * x - (bx - ax) * y) / L : Math.hypot(x, y);
      if (d > top) (top = d), (at = i);
    }
    if (top > TOL_KM) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}
/** Google's encoded polyline, 5 decimals. */
function encode(pts) {
  let s = "";
  let [py, px] = [0, 0];
  const put = (v) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    while (n >= 0x20) {
      s += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
      n >>= 5;
    }
    s += String.fromCharCode(n + 63);
  };
  for (const [la, ln] of pts) {
    const [y, x] = [Math.round(la * 1e5), Math.round(ln * 1e5)];
    put(y - py);
    put(x - px);
    [py, px] = [y, x];
  }
  return s;
}

// The Mangaluru line: Surya's own, down the Shiradi ghat through its halts.
const PLATEAU = ["HAS", "SKLR"];
const COAST = ["MAJN", "MAQ", "UD"];
const GHAT_LINE = ["SKLR", "SRGH", "UPNG", "MAJN"]; // passes Gundya on the way
const TOWN = { GNDY: [12.82812, 75.56995], UPNG: [12.8375, 75.2475] };
for (const [c, at] of Object.entries({ ...TOWN, SRGH: place.get("SRGH")?.at })) if (at && place.has(c)) place.set(c, { at, rail: false, halt: true, known: true });
const lines = []; // { shape, spans }
const index = new Map(); // edge number (1-based) -> number in `lines` (1-based)
const own = new Map();
const use = (p) => {
  const n = Math.abs(p);
  if (!index.has(n)) {
    const e = edges[n - 1];
    lines.push({ shape: e.nodes.map((x) => pos.get(x)), spans: e.spans, km: e.km });
    index.set(n, lines.length);
  }
  return index.get(n) * Math.sign(p);
};
async function ownLine(key, points) {
  if (!own.has(key)) {
    const road = await osrm(points);
    const length = (pts) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : 0), 0);
    // Where the road goes a long way round (a river, a range of hills), Surya's line does not.
    const shape = road && road.length > 1 && length(road) <= length(points) * 1.6 + 8 ? asRailway(road, points[0], points[points.length - 1]) : points;
    lines.push({ shape, spans: [], km: shape.reduce((s, p, i) => (i ? s + dist(shape[i - 1], p) : 0), 0) });
    own.set(key, lines.length);
  }
  return own.get(key);
}
/** The first `km` of the railway from one station towards another. */
function leaving(from, to, km) {
  const pts = [];
  let d = 0;
  for (const n of trace(hubByCode.get(from), hubByCode.get(to)).path) {
    const nodes = n > 0 ? edges[n - 1].nodes : [...edges[-n - 1].nodes].reverse();
    for (const x of nodes) {
      const q = pos.get(x);
      if (pts.length) d += dist(pts[pts.length - 1], q);
      pts.push(q);
      if (d >= km) return pts;
    }
  }
  return pts;
}
/** The Mangaluru line leaves Sakleshpur and enters Mangaluru Junction on the railway there, and joins the ghat course in between. */
async function mangaluruLine() {
  if (!own.has("mangaluru")) {
    const road = await osrm(GHAT_LINE.map((c) => TOWN[c] ?? place.get(c).at));
    const west = leaving("SKLR", "SBHR", 2);
    const east = leaving("MAJN", "BANT", 2).reverse();
    const nearest = (p) => road.reduce((b, q, i) => (dist(q, p) < dist(road[b], p) ? i : b), 0);
    const on = (i, dir) => {
      for (let d = 0; d < 1.5; i += dir) d += dist(road[i], road[i + dir]);
      return i;
    };
    const pts = [...west, ...road.slice(on(nearest(west[west.length - 1]), 1), on(nearest(east[0]), -1) + 1), ...east];
    const shape = asRailway(pts, west[0], east[east.length - 1], 2);
    lines.push({ shape, spans: [], km: shape.reduce((s, p, i) => (i ? s + dist(shape[i - 1], p) : 0), 0) });
    own.set("mangaluru", lines.length);
  }
  return own.get("mangaluru");
}
const result = {};
const odd = [];
const ownPairs = new Set();
let ownCount = 0;
let traced = 0;
for (const [k, span] of pairs) {
  const [a, b] = k.split(">");
  const [pa, pb] = [place.get(a), place.get(b)];
  if (!pa || !pb) continue;
  const inland = PLATEAU.includes(a) ? a : PLATEAU.includes(b) ? b : null;
  const coast = COAST.includes(a) ? a : COAST.includes(b) ? b : null;
  if (inland && coast) {
    const ghat = await mangaluruLine();
    if (process.env.PARTIAL === "1" && (!hubByCode.has(coast) || !hubByCode.has("MAJN"))) continue;
    const up = inland === "HAS" ? trace(hubByCode.get("HAS"), hubByCode.get("SKLR"))?.path : [];
    const on = coast === "MAJN" ? [] : trace(hubByCode.get("MAJN"), hubByCode.get(coast))?.path;
    if (!up || !on) continue;
    const path = [...up.map(use), ghat, ...on.map(use)];
    result[k] = a === inland ? path : path.reverse().map((x) => -x);
    ownPairs.add(k);
    ownCount++;
    continue;
  }
  const crow = dist(pa.at, pb.at);
  const t = pa.rail && pb.rail && hubByCode.has(a) && hubByCode.has(b) ? trace(hubByCode.get(a), hubByCode.get(b)) : null;
  // A way round far longer than Surya's timetable distance is not the line Surya runs on.
  if (t && t.km <= Math.max(crow * 1.5 + 8, span * 1.45 + 5)) {
    result[k] = t.path.map(use);
    traced++;
    if (t.km > span * 1.3 + 3 || t.km < span * 0.7 - 3) odd.push(`${k} ${t.km.toFixed(0)}/${span}`);
    continue;
  }
  if (process.env.PARTIAL === "1") continue;
  result[k] = [await ownLine(k, [pa.at, pb.at])];
  ownPairs.add(k);
  ownCount++;
}
const file = {
  lines: lines.map((l) => encode(simplify(l.shape))),
  // On each line: [what, share of the line where it starts, share where it ends]. L level crossing, B bridge, U tunnel.
  marks: lines.map((l) => l.spans.filter(([w, x, y]) => w === "L" || y - x >= (w === "U" ? 0.03 : 0.05)).map(([w, x, y]) => [w, +(x / l.km).toFixed(4), +(y / l.km).toFixed(4)])),
  pairs: result,
  // Stretches on Surya's own line, where there is no railway.
  own: Object.keys(result).filter((k) => ownPairs.has(k)),
  stations: Object.fromEntries([...place].filter(([, p]) => p.rail || p.known || !p.halt).map(([c, p]) => [c, p.at.map((x) => +x.toFixed(5))])),
};
writeFileSync(OUT, `${JSON.stringify(file)}\n`);
// The length of every stretch along its track (km): the timetable's distances and running times come from these.
const kmOf = (k) => Math.max(1, Math.round(result[k].reduce((n, x) => n + lines[Math.abs(x) - 1].km, 0) * 10) / 10);
writeFileSync(new URL("railKm.json", OUT), `{\n${Object.keys(result).sort().map((k) => `  ${JSON.stringify(k)}: ${kmOf(k)}`).join(",\n")}\n}\n`);
console.log(`${pairs.size} stretches: ${traced} on real railway, ${ownCount} on Surya's own lines; ${lines.length} lines, ${(JSON.stringify(file).length / 1e6).toFixed(2)} MB`);
console.log(`length far from the timetable's (${odd.length}): ${odd.slice(0, 40).join(", ")}`);
