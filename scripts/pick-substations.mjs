/**
 * Picks Surya's substations (halts) from the real railway stations on OpenStreetMap, and lays the Local lines whose
 * trains stop at them. Uses the map squares that fetch-rail-tracks.mjs has downloaded and the tracks it has traced.
 *
 *   npm --prefix functions run build
 *   node scripts/fetch-rail-tracks.mjs      (tracks of today's trains)
 *   node scripts/pick-substations.mjs       (writes shared/substations.ts, catalog/localLines.json and catalog/passingHalts.json)
 *   npm --prefix functions run build && node scripts/fetch-rail-tracks.mjs   (tracks of the new Local trains)
 *
 * A Local line is 60 to 220 km of a Surya route on a real railway, with 1 to 5 substations: about one every 45 km.
 * Each line stops at every Surya station on its way. Stretches a Local train already serves get no second line. All
 * distances are measured along the traced track. Map data © OpenStreetMap contributors (ODbL).
 */
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const LIB = process.env.SURYA_LIB ?? "../functions/lib";
const { buildDemoTrains, haltsBetween } = require(`${LIB}/catalog/demoCatalog.js`);
const { trainTrack } = require(`${LIB}/tracking/railTrack.js`);
const { STATIONS, getStation } = require(`${LIB}/shared/index.js`);
const TRACKS = JSON.parse(readFileSync(new URL("../functions/src/catalog/railTracks.json", import.meta.url), "utf8"));
const DIR = process.env.TRACK_DIR ?? join(tmpdir(), "surya-rail-tracks");

const SPACING_KM = 45;
const MAX_HALTS = 5;
const LINE_KM = [60, 220];
const MIN_LINE_KM = 25;

const kmBetween = (a, b) => Math.hypot((b[0] - a[0]) * 110.54, (b[1] - a[1]) * 111.32 * Math.cos((((a[0] + b[0]) / 2) * Math.PI) / 180));
const isPicked = (s) => s.halt && s.lat !== undefined;
const isNewLocal = (t) => t.type === "Local" && /^6/.test(t.number);

// ---------- Real stations ----------
const cleanName = (n) => n.replace(/\([^)]*\)/g, " ").replace(/\b(railway|station|halt|junction|jn\.?|train|terminus)\b/gi, " ").replace(/\s+/g, " ").trim();
const used = new Set(STATIONS.filter((s) => !isPicked(s)).map((s) => s.code));
const known = Object.entries(TRACKS.stations).filter(([c]) => used.has(c)).map(([, at]) => at);
const real = new Map();
for (const f of readdirSync(DIR)) {
  if (!/^\d+_\d+\.json$/.test(f)) continue;
  for (const e of JSON.parse(readFileSync(join(DIR, f), "utf8")).elements) {
    const t = e.tags;
    if (e.type !== "node" || !/^(station|halt)$/.test(t?.railway ?? "")) continue;
    if (/subway|light_rail|monorail|metro/i.test([t.station, t.network, t.operator, t.subway === "yes" ? "subway" : "", t.usage].join(" "))) continue;
    const code = (t.ref ?? "").toUpperCase();
    const name = cleanName(t["name:en"] ?? t.name ?? "");
    if (!/^[A-Z]{2,5}$/.test(code) || used.has(code) || real.has(code) || !/^[A-Za-z][A-Za-z .'&-]{2,28}$/.test(name)) continue;
    const at = [e.lat, e.lon];
    if (known.some((k) => Math.abs(k[0] - at[0]) < 0.05 && kmBetween(k, at) < 4)) continue; // a Surya station is already there
    real.set(code, { code, name, at });
  }
}
console.log(`${real.size} real stations to choose from`);
// Surya's own stations and older halts too: where they stand on the traced lines.
const suryas = Object.entries(TRACKS.stations).filter(([c]) => used.has(c)).map(([code, at]) => ({ code, at, surya: true, halt: !!(getStation(code)?.halt || getStation(code)?.minor) }));
const cells = new Map();
for (const s of [...real.values(), ...suryas]) {
  const k = `${Math.floor(s.at[0] * 5)}_${Math.floor(s.at[1] * 5)}`;
  (cells.get(k) ?? cells.set(k, []).get(k)).push(s);
}

// ---------- What is on a stretch, and how far along ----------
const cache = new Map();
/** The length of the line from a to b (km), and the stations on it: [station, km from a]. */
function stretch(a, b) {
  const key = `${a}>${b}`;
  if (cache.has(key)) return cache.get(key);
  const t = trainTrack([{ code: a, distanceKm: 0 }, { code: b, distanceKm: 1000 }]);
  const best = new Map();
  const km = t.cum[t.cum.length - 1];
  const near = new Set();
  t.poly.forEach(([y, x]) => {
    for (const dy of [-0.03, 0.03]) for (const dx of [-0.03, 0.03]) near.add(`${Math.floor((y + dy) * 5)}_${Math.floor((x + dx) * 5)}`);
  });
  for (const s of [...near].flatMap((k) => cells.get(k) ?? [])) {
    if (s.code === a || s.code === b) continue;
    const kx = 111.32 * Math.cos((s.at[0] * Math.PI) / 180);
    for (let i = 1; i < t.poly.length; i++) {
      const [p, q] = [t.poly[i - 1], t.poly[i]];
      if (Math.min(p[0], q[0]) > s.at[0] + 0.01 || Math.max(p[0], q[0]) < s.at[0] - 0.01) continue;
      const [ax, ay, dx, dy] = [(p[1] - s.at[1]) * kx, (p[0] - s.at[0]) * 110.54, (q[1] - p[1]) * kx, (q[0] - p[0]) * 110.54];
      const l2 = dx * dx + dy * dy;
      const u = l2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / l2)) : 0;
      const off = Math.hypot(ax + u * dx, ay + u * dy);
      if (off < 0.2 && off < (best.get(s.code)?.off ?? 1)) best.set(s.code, { s, off, km: t.cum[i - 1] + u * (t.cum[i] - t.cum[i - 1]) });
    }
  }
  const out = { km, on: [...best.values()].map((x) => [x.s, x.km]).sort((x, y) => x[1] - y[1]) };
  cache.set(key, out);
  return out;
}

// ---------- Local lines ----------
const trains = buildDemoTrains("2026-12-24").filter((t) => !isNewLocal(t));
const own = new Set(TRACKS.own);
const pairKey = (a, b) => (a < b ? `${a}>${b}` : `${b}>${a}`);
const covered = new Set();
// Stretches the Local trains of today already serve (between two full stations).
for (const t of trains) {
  if (t.type !== "Local") continue;
  const full = t.stops.filter((s) => !getStation(s.code)?.halt);
  for (let i = 1; i < full.length; i++) covered.add(pairKey(full[i - 1].code, full[i].code));
}
const chosen = new Map(); // code -> station
// Real stations a Local line runs past without stopping: no other line may make a substation of them.
const closed = new Set();
for (const k of covered) if (TRACKS.pairs[k]) for (const [s] of stretch(...k.split(">")).on) if (!s.surya) closed.add(s.code);
const lines = [];
/** Substations for one line: those already chosen that lie on it first, then evenly spread. */
function choose(stops, all) {
  const total = stops[stops.length - 1].km - stops[0].km;
  const picked = [];
  const clear = (x, gap) => stops.every((p) => Math.abs(p.km - x.km) >= 5) && picked.every((p) => p.s.code !== x.s.code && Math.abs(p.km - x.km) >= gap);
  for (const x of all) if (picked.length < MAX_HALTS && chosen.has(x.s.code) && clear(x, 5)) picked.push(x);
  const want = Math.min(MAX_HALTS, Math.max(1, Math.round(total / SPACING_KM)));
  // Not beside a substation of another line running close by.
  const free = all.filter((x) => !chosen.has(x.s.code) && !closed.has(x.s.code) && ![...chosen.values()].some((c) => kmBetween(c.at, x.s.at) < 12));
  while (picked.length < want) {
    let best = null;
    for (const x of free) {
      if (!clear(x, 12)) continue;
      // The one furthest from everything the line already stops at.
      const room = Math.min(...stops.map((p) => Math.abs(p.km - x.km)), ...picked.map((p) => Math.abs(p.km - x.km)));
      if (!best || room > best.room) best = { x, room };
    }
    if (!best) break;
    picked.push(best.x);
  }
  return picked;
}
function add(stops, all, must = null) {
  // Two Surya stations at one place (Bangarapet and Bangarpet East): one stop.
  stops = stops.filter((s, i) => i === 0 || s.km - stops[i - 1].km >= 1);
  const total = stops[stops.length - 1].km - stops[0].km;
  if (total < MIN_LINE_KM) return;
  const halts = must ? all.filter((x) => must.includes(x.s.code)) : choose(stops, all);
  if (!halts.length) return;
  for (const h of halts) chosen.set(h.s.code, h.s);
  for (const x of all) if (!chosen.has(x.s.code)) closed.add(x.s.code);
  lines.push([...stops, ...halts.map((h) => ({ code: h.s.code, km: h.km }))].sort((x, y) => x.km - y.km).map((s) => [s.code, Math.round((s.km - stops[0].km) * 10) / 10]));
}
const candidates = (a, b, from) => stretch(a, b).on.filter(([s]) => !s.surya).map(([s, km]) => ({ s, km: from + km }));
// The Green Route ghat (Sakleshpur - Subrahmanya Road): its own stations.
add([{ code: "SKLR", km: 0 }, { code: "SBHR", km: stretch("SKLR", "SBHR").km }], candidates("SKLR", "SBHR", 0), ["KGVL", "YDK", "SVGL"]);
covered.add("SBHR>SKLR");

const routes = new Map();
for (const t of trains) if (!t.serviceEndDate && t.type !== "Local" && !routes.has(t.routeId)) routes.set(t.routeId, t);
for (const t of routes.values()) {
  let stops = null;
  let all = [];
  const flush = () => {
    if (stops) add(stops, all);
    stops = null;
    all = [];
  };
  for (let i = 1; i < t.stops.length; i++) {
    const [a, b] = [t.stops[i - 1].code, t.stops[i].code];
    const k = pairKey(a, b);
    if (own.has(k) || !TRACKS.pairs[k]) {
      flush();
      continue;
    }
    // Every Surya station on the way is a stop of the Local line, even where this route runs through it.
    const { km, on } = stretch(a, b);
    const way = [{ code: a, km: 0 }];
    for (const [s, at] of on) if (s.surya && !s.halt && at - way[way.length - 1].km > 2 && km - at > 2) way.push({ code: s.code, km: at });
    way.push({ code: b, km });
    const cand = candidates(a, b, 0);
    for (let j = 1; j < way.length; j++) {
      const [p, q] = [way[j - 1], way[j]];
      const key = pairKey(p.code, q.code);
      const len = q.km - p.km;
      if (covered.has(key) || len > LINE_KM[1] || stops?.some((s) => s.code === q.code)) {
        flush();
        continue;
      }
      if (stops && stops[stops.length - 1].km + len > LINE_KM[1]) flush();
      covered.add(key);
      stops ??= [{ code: p.code, km: 0 }];
      const base = stops[stops.length - 1].km;
      for (const c of cand) if (c.km > p.km && c.km < q.km) all.push({ s: c.s, km: base + c.km - p.km });
      stops.push({ code: q.code, km: base + len });
      if (base + len >= 130) flush();
    }
  }
  flush();
}

// ---------- Which substations each stretch of any train runs past ----------
// ONLY_PASSING=1 keeps the substations and Local lines as they are and adds what is missing here (new stretches).
const ONLY_PASSING = process.env.ONLY_PASSING === "1";
const PASSING_FILE = new URL("../functions/src/catalog/passingHalts.json", import.meta.url);
const passing = ONLY_PASSING ? JSON.parse(readFileSync(PASSING_FILE, "utf8")) : {};
if (ONLY_PASSING) {
  chosen.clear();
  for (const s of STATIONS.filter(isPicked)) chosen.set(s.code, { code: s.code, at: [s.lat, s.lng] });
}
for (const t of trains) {
  for (let i = 1; i < t.stops.length; i++) {
    const [a, b] = [t.stops[i - 1].code, t.stops[i].code].sort();
    const k = `${a}>${b}`;
    if (k in passing || !TRACKS.pairs[k]) continue;
    const { km, on } = stretch(a, b);
    const hits = new Map(on.filter(([s]) => (s.surya ? s.halt : chosen.has(s.code))).map(([s, at]) => [s.code, at / km]));
    const known = haltsBetween(a, b).map((h) => h.code).filter((c) => (getStation(c)?.halt || getStation(c)?.minor) && !isPicked(getStation(c)));
    // The older halts keep to the lines they belong to; where the map has not found one, its share of the way stays.
    for (const c of [...hits.keys()]) if (!chosen.has(c) && !known.includes(c)) hits.delete(c);
    for (const h of haltsBetween(a, b)) if (known.includes(h.code) && !hits.has(h.code)) hits.set(h.code, h.fraction);
    let list = [...hits].filter(([, f]) => f * km > 0.8 && (1 - f) * km > 0.8).sort((x, y) => x[1] - y[1]);
    // At most 5 on one stretch, spread along it.
    while (list.length > MAX_HALTS) {
      let worst = 1;
      const gap = (j) => (list[j + 1]?.[1] ?? 1) - (list[j - 1]?.[1] ?? 0);
      for (let j = 0; j < list.length; j++) if (chosen.has(list[j][0]) && (!chosen.has(list[worst][0]) || gap(j) < gap(worst))) worst = j;
      list.splice(worst, 1);
    }
    passing[k] = list.map(([c, f]) => [c, +f.toFixed(4)]);
  }
}

// ---------- Writing ----------
if (ONLY_PASSING) {
  writeFileSync(PASSING_FILE, `{\n${Object.keys(passing).sort().map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(passing[k])}`).join(",\n")}\n}\n`);
  console.log(`${Object.keys(passing).length} stretches`);
  process.exit(0);
}
const full = STATIONS.filter((s) => !s.halt && TRACKS.stations[s.code]);
const stateOf = (at) => full.reduce((b, s) => {
  const d = kmBetween(TRACKS.stations[s.code], at);
  return d < b.d ? { d, state: s.state } : b;
}, { d: Infinity, state: "" }).state;
const rows = [...chosen.values()].sort((a, b) => a.code.localeCompare(b.code));
const states = [...new Set(rows.map((s) => stateOf(s.at)))].sort();
writeFileSync(
  new URL("../functions/src/shared/substations.ts", import.meta.url),
  `/** Substations (halts) at real railway stations, from OpenStreetMap (© OpenStreetMap contributors, ODbL). Written by scripts/pick-substations.mjs. */\nexport const SUBSTATION_STATES = ${JSON.stringify(states)};\n/** [code, name, state (number in the list above), latitude, longitude] */\nexport const SUBSTATION_ROWS: [string, string, number, number, number][] = [\n${rows.map((s) => `  ${JSON.stringify([s.code, s.name, states.indexOf(stateOf(s.at)), +s.at[0].toFixed(4), +s.at[1].toFixed(4)])},`).join("\n")}\n];\n`,
);
writeFileSync(
  PASSING_FILE,
  `{\n${Object.keys(passing).sort().map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(passing[k])}`).join(",\n")}\n}\n`,
);
writeFileSync(new URL("../functions/src/catalog/localLines.json", import.meta.url), `[\n${lines.map((l) => `  ${JSON.stringify(l)}`).join(",\n")}\n]\n`);
const n = lines.map((l) => l.filter(([c]) => chosen.has(c)).length);
console.log(`${lines.length} Local lines, ${chosen.size} substations; per line ${[1, 2, 3, 4, 5].map((k) => `${k}:${n.filter((x) => x === k).length}`).join(" ")}; ${routes.size} routes; line km ${Math.min(...lines.map((l) => l.at(-1)[1]))}-${Math.max(...lines.map((l) => l.at(-1)[1]))}`);
const pn = Object.values(passing).map((l) => l.length);
console.log(`${pn.length} stretches: ${[0, 1, 2, 3, 4, 5, 6].map((k) => `${k} substations:${pn.filter((x) => x === k).length}`).join(" ")}`);
