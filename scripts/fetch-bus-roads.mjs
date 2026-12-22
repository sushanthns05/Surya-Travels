// Fetches the road each Surya bus route drives (OpenStreetMap data via the public OSRM router), simplifies it
// (every bend kept to about 3 m) and writes functions/src/catalog/busRoads.json. Run once when routes change:
//   node scripts/fetch-bus-roads.mjs                    all routes
//   node scripts/fetch-bus-roads.mjs bengaluru-kumta    only the routes named; the others keep their road
// Only bus stand coordinates are sent.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { BUS_CORRIDORS } = require("../functions/lib/shared/busRoutes.js");

const TOL_M = 3;
const toXY = (lat0) => ([lat, lng]) => [lng * 111320 * Math.cos((lat0 * Math.PI) / 180), lat * 110540];
function simplify(pts) {
  if (pts.length < 3) return pts;
  const xy = pts.map(toXY(pts[0][0]));
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = xy[a], [bx, by] = xy[b];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * (xy[i][0] - ax) - dx * (xy[i][1] - ay)) / L;
      if (d > best) { best = d; bi = i; }
    }
    if (best > TOL_M) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
function decode(str, precision = 6) {
  let index = 0, lat = 0, lng = 0;
  const out = [], f = 10 ** precision;
  while (index < str.length) {
    for (const k of [0, 1]) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(index++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += d; else lng += d;
    }
    out.push([lat / f, lng / f]);
  }
  return out;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FILE = new URL("../functions/src/catalog/busRoads.json", import.meta.url);
const only = process.argv.slice(2);
const before = JSON.parse(readFileSync(FILE, "utf8"));
const out = only.length ? before : {};
for (const c of BUS_CORRIDORS) {
  if (only.length && !only.includes(`${c.from}-${c.to}`)) continue;
  const pts = [...c.start.map((p) => [p[2], p[3]]), ...c.via.map((p) => [p[3], p[4]]), ...c.end.map((p) => [p[2], p[3]])];
  const route = async (p) => {
    const url = `https://router.project-osrm.org/route/v1/driving/${p.map(([la, ln]) => `${ln},${la}`).join(";")}?overview=false&steps=true&geometries=polyline6`;
    const res = await fetch(url, { headers: { "User-Agent": "surya-bus-roads/1.0" } });
    const j = await res.json();
    if (j.code !== "Ok") throw new Error(`${c.from}-${c.to}: ${j.code} ${j.message ?? ""}`);
    return j;
  };
  let j = await route(pts);
  // A stop the router put far from where it is: fetch the route a stretch at a time instead.
  if (j.waypoints.some((w) => w.distance > 600)) {
    console.log(`${c.from}-${c.to}: refetching stretch by stretch`);
    const legsOne = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      await sleep(1100);
      const k = await route([pts[i], pts[i + 1]]);
      if (k.waypoints.some((w) => w.distance > 600)) throw new Error(`${c.from}-${c.to} stretch ${i}: stop far from the road`);
      legsOne.push(k.routes[0].legs[0]);
    }
    j = { routes: [{ legs: legsOne, distance: legsOne.reduce((n, l) => n + l.distance, 0) }] };
  }
  const r = j.routes[0];
  const legs = r.legs.map((leg) => {
    const line = [];
    for (const s of leg.steps) for (const p of decode(s.geometry)) {
      const last = line[line.length - 1];
      if (!last || last[0] !== p[0] || last[1] !== p[1]) line.push(p);
    }
    return { km: Math.round(leg.distance / 100) / 10, pts: simplify(line).map(([la, ln]) => [Math.round(la * 1e5) / 1e5, Math.round(ln * 1e5) / 1e5]) };
  });
  // Timetables are worked out from these distances: a small difference in a new download must not move them.
  const old = before[`${c.from}-${c.to}`];
  if (old?.length === legs.length) legs.forEach((l, i) => { if (Math.abs(l.km - old[i].km) <= Math.max(0.3, old[i].km * 0.02)) l.km = old[i].km; else console.log(`  leg ${i}: ${old[i].km} -> ${l.km} km`); });
  out[`${c.from}-${c.to}`] = legs;
  console.log(`${c.from}-${c.to}`, legs.length, "legs", Math.round(r.distance / 1000), "km", legs.reduce((n, l) => n + l.pts.length, 0), "points");
  await sleep(1200);
}
writeFileSync(FILE, JSON.stringify(out));
