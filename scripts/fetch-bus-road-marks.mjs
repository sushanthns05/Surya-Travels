// Finds what is really on the road of each Surya bus route (OpenStreetMap data via the public Overpass server):
// traffic signals, speed bumps, toll plazas and railway level crossings, plus the sharp bends of the drawn road.
// Writes functions/src/catalog/busRoadMarks.json. Run after fetch-bus-roads.mjs:
//   node scripts/fetch-bus-road-marks.mjs                    all routes
//   node scripts/fetch-bus-road-marks.mjs bengaluru-kumta    only the routes named
// Only the map squares the roads cross are sent.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROADS = JSON.parse(readFileSync(new URL("../functions/src/catalog/busRoads.json", import.meta.url), "utf8"));
const FILE = new URL("../functions/src/catalog/busRoadMarks.json", import.meta.url);
const only = process.argv.slice(2);
const out = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};
const SERVERS = ["https://maps.mail.ru/osm/tools/overpass/api/interpreter", "https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const SIZE = 2; // degrees
const CACHE = join(tmpdir(), "surya-road-marks");
mkdirSync(CACHE, { recursive: true });
const NEAR_M = 16; // on this road, not on one beside it
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Everything in one map square: [{ lat, lon, tags }]. Squares are kept on disk, so an interrupted run carries on. */
async function square(la, ln) {
  const file = join(CACHE, `${SIZE}_${la}_${ln}.csv`);
  if (!existsSync(file)) {
    const box = [la, ln, la + SIZE, ln + SIZE].map((x) => Math.round(x * 100) / 100).join(",");
    const wanted = ["highway=traffic_signals", "crossing=traffic_signals", "traffic_calming", "barrier=toll_booth", "railway=level_crossing"];
    const query = `[out:csv(::lat,::lon,highway,crossing,traffic_calming,barrier,railway,::count;true;"|")][timeout:90];(${wanted.map((w) => `node[${w}](${box});`).join("")});out;out count;`;
    let text = null;
    for (let i = 0; i < 25 && text === null; i++) {
      if (i) await sleep(Math.min(15_000, 1500 * i));
      try {
        const res = await fetch(SERVERS[i % SERVERS.length], { method: "POST", headers: { "User-Agent": "surya-bus-roads/1.0", "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(query), signal: AbortSignal.timeout(100_000) });
        const t = await res.text();
        // A busy server can answer 200 with an error page or stop half way: the table must have its heading, and as
        // many rows as the count on its last line.
        const rows = t.trimEnd().split("\n");
        if (res.ok && t.startsWith("@lat|@lon|") && Number(rows.at(-1).split("|").at(-1)) === rows.length - 2) text = rows.slice(0, -1).join("\n");
      } catch { /* busy: try again */ }
    }
    if (text === null) throw new Error(`No answer for the square ${box}`);
    writeFileSync(file, text);
  }
  return readFileSync(file, "utf8").split("\n").slice(1).filter(Boolean).map((l) => {
    const [lat, lon, highway, crossing, traffic_calming, barrier, railway] = l.split("|");
    return { lat: +lat, lon: +lon, tags: { highway, crossing, traffic_calming, barrier, railway } };
  });
}

const kindOf = (t) =>
  t.barrier === "toll_booth" ? "T"
  : t.railway === "level_crossing" ? "L"
  : t.highway === "traffic_signals" || t.crossing === "traffic_signals" ? "S"
  : t.traffic_calming && !["island", "choker", "chicane", "no"].includes(t.traffic_calming) ? "B"
  : null;

/** Metres east and north of a point near the leg. */
const flat = (lat0, lng0) => ([la, ln]) => [(ln - lng0) * 111320 * Math.cos((lat0 * Math.PI) / 180), (la - lat0) * 110540];

function bends(xy, cum) {
  // Heading 25 m before and after each 10 m step; the sharpest point of each turn is the bend.
  const total = cum[cum.length - 1];
  const at = (m) => {
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cum[mid] <= m) lo = mid; else hi = mid; }
    const f = cum[hi] > cum[lo] ? (m - cum[lo]) / (cum[hi] - cum[lo]) : 0;
    return [xy[lo][0] + (xy[hi][0] - xy[lo][0]) * f, xy[lo][1] + (xy[hi][1] - xy[lo][1]) * f];
  };
  const turn = [];
  for (let m = 30; m < total - 30; m += 10) {
    const a = at(m - 25), b = at(m), c = at(m + 25);
    let d = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]);
    d = Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) * (180 / Math.PI);
    turn.push([m, d]);
  }
  const res = [];
  for (let i = 0; i < turn.length; i++) {
    const [m, d] = turn[i];
    if (d < 50) continue;
    if (turn.slice(Math.max(0, i - 4), i + 5).some(([, e], k, arr) => e > d || (e === d && k < Math.min(4, i) && arr))) continue;
    res.push([m / total, d >= 85 ? "H" : "C"]);
  }
  return res;
}

const keys = Object.keys(ROADS).filter((k) => !only.length || only.includes(k));
const squareOf = ([la, ln]) => `${Math.floor(la / SIZE) * SIZE},${Math.floor(ln / SIZE) * SIZE}`;
const squares = [...new Set(keys.flatMap((k) => ROADS[k].flatMap((l) => l.pts.map(squareOf))))];
const found = new Map();
let done = 0;
const todo = [...squares];
await Promise.all([1, 2].map(async () => {
  for (let q; (q = todo.shift()); ) {
    found.set(q, await square(...q.split(",").map(Number)));
    done++;
    console.log(`${done} of ${squares.length} map squares`);
  }
}));
{
  for (const key of keys) {
    const legs = ROADS[key];
    const result = [];
    const nodes = [...new Set(legs.flatMap((l) => l.pts.map(squareOf)))].flatMap((q) => found.get(q));
    for (const leg of legs) {
      const xyOf = flat(leg.pts[0][0], leg.pts[0][1]);
      const xy = leg.pts.map(xyOf);
      const cum = [0];
      for (let i = 1; i < xy.length; i++) cum.push(cum[i - 1] + Math.hypot(xy[i][0] - xy[i - 1][0], xy[i][1] - xy[i - 1][1]));
      const total = cum[cum.length - 1] || 1;
      const box = [Math.min(...xy.map((p) => p[0])) - 50, Math.max(...xy.map((p) => p[0])) + 50, Math.min(...xy.map((p) => p[1])) - 50, Math.max(...xy.map((p) => p[1])) + 50];
      const marks = [];
      for (const n of nodes) {
        const kind = kindOf(n.tags ?? {});
        if (!kind) continue;
        const [x, y] = xyOf([n.lat, n.lon]);
        if (x < box[0] || x > box[1] || y < box[2] || y > box[3]) continue;
        let best = Infinity, m = 0;
        for (let i = 1; i < xy.length; i++) {
          const [ax, ay] = xy[i - 1], dx = xy[i][0] - ax, dy = xy[i][1] - ay, L = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L));
          const d = Math.hypot(x - ax - t * dx, y - ay - t * dy);
          if (d < best) { best = d; m = cum[i - 1] + t * Math.sqrt(L); }
        }
        if (best <= NEAR_M) marks.push([m / total, kind]);
      }
      marks.push(...bends(xy, cum));
      marks.sort((a, b) => a[0] - b[0]);
      // One junction has several signal posts, one plaza several booths: keep one of each.
      const gap = { S: 70, T: 250, L: 60, B: 12, C: 30, H: 30 };
      const lastAt = {};
      const kept = marks.filter(([f, k]) => {
        const m = f * total;
        if (lastAt[k] !== undefined && m - lastAt[k] < gap[k]) return false;
        lastAt[k] = m;
        return true;
      });
      result.push(kept.map(([f, k]) => [Math.round(f * 1e5) / 1e5, k]));
    }
    out[key] = result;
    const n = {};
    for (const l of result) for (const [, k] of l) n[k] = (n[k] ?? 0) + 1;
    console.log(key, JSON.stringify(n));
  }
}
writeFileSync(FILE, JSON.stringify(out));
