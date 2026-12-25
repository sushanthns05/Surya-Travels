/**
 * Plans the suggested international flights of Surya Airlines: one airport in every country that has one, out and back.
 * Writes functions/src/shared/suryaDraftWorld.ts. Run: node scripts/plan-surya-world.mjs
 * Times are suggestions from distance and local clocks in January 2027. No airport slot or opening hour is known here.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { zoneAt } from "../functions/src/shared/zones.ts";

const ref = JSON.parse(readFileSync(new URL("../functions/src/flights/data/reference.json", import.meta.url), "utf8"));
const air = new Map(ref.airports.map((a) => [a[0], a]));
const names = new Map(Object.entries(ref.countries));

// Airports by region. "from" is where the flight starts; T marks a turboprop, for a short runway.
const REGIONS = {
  Asia: { base: 1000, BLR: "CMB MLE DAC KTM PBH RGN BKK KUL SIN PNH VTE HAN CGK BWN MNL TPE HKG PEK ICN NRT FNJ UBN TAS ALA BSZ DYU ASB GYD TBS EVN IST DXB DOH BAH KWI MCT JED AMM TLV", SIN: "DIL" },
  Europe: { base: 2000, BLR: "LCA ATH SOF OTP BEG SKP PRN TIA TGD SJJ ZAG LJU VIE BTS BUD PRG WAW VNO RIX TLL HEL ARN OSL CPH BER AMS BRU LUX ZRH CDG LHR DUB KEF FCO MLA MAD LIS MSQ RMO" },
  Africa: { base: 3000, BLR: "CAI TUN ALG CMN NKC DSS BJL OXB CKY FNA ROB ABJ ACC LFW COO LOS NIM OUA NDJ BGF DLA SSG LBV TMS BZV FIH NBJ SID JUB ADD ASM JIB NBO EBB KGL BJM DAR LLW LUN HRE MPM WDH GBE JNB SHO MSU TNR MRU SEZ HAH" },
  Americas: { base: 4000, BLR: "JFK YYZ", MAD: "MEX GUA BZE SAL TGU MGA SJO PTY HAV NAS KIN SDQ CAP SKB ANU UVF SVD BGI GND POS BOG CCS GEO PBM UIO LIM VVI GRU ASU MVD EZE SCL", BGI: "DOM/T" },
  Oceania: { base: 5000, BLR: "SYD AKL POM NAN", NAN: "VLI HIR TBU APW FUN/T TRW MAJ PNI INU", SIN: "ROR" },
};
const DAILY = new Set("CMB MLE DAC KTM BKK KUL SIN DXB DOH LHR CDG MAD JFK NAN".split(" "));
// Onward flights leave a base after the flight from Bengaluru has landed there, on the date it lands.
const HUB_FIRST = ["SIN", "MAD", "NAN", "BGI"];
const PAIRS = [[1, 4], [2, 5], [3, 6], [0, 3], [1, 5], [2, 6], [0, 4]];

const rad = Math.PI / 180;
const km = (a, b) => 12742 * Math.asin(Math.sqrt(Math.sin(((b[5] - a[5]) * rad) / 2) ** 2 + Math.cos(a[5] * rad) * Math.cos(b[5] * rad) * Math.sin(((b[6] - a[6]) * rad) / 2) ** 2));
const offset = (zone) => { const t = Date.UTC(2027, 0, 15, 12); const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zoneAt(zone, t), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(t).map((x) => [x.type, x.value])); return (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - t) / 60000; };
const five = (n) => Math.round(n / 5) * 5;
const block = (d, kind) => five(kind === "T" ? 25 + (d / 480) * 60 : 40 + (d / 830) * 60);
const TURN = { T: 45, N: 60, W: 120 };
/** The flight home from Barbados waits for the one from Dominica. */
const WAIT_AT = { BGI: 360 };
const day = (m) => Math.floor(m / 1440);
const hm = (m) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };
const clock = (m) => ((m % 1440) + 1440) % 1440;

const jobs = Object.entries(REGIONS).flatMap(([region, r]) => { let i = 0; return Object.entries(r).filter(([k]) => k !== "base").flatMap(([from, list]) => list.split(" ").map((x) => { const [to, t] = x.split("/"); return { region, from, to, no: r.base + 1 + 2 * i++, turbo: !!t }; })); });
const seen = new Set();
for (const j of jobs) { if (!air.has(j.to)) throw new Error(`Unknown airport ${j.to}`); const cc = air.get(j.to)[4]; if (seen.has(cc)) throw new Error(`Two airports in ${cc}`); seen.add(cc); }

const used = new Map(); // flights leaving a base in each hour, to spread them out
const landed = new Map(); // at a base: local minutes when the Bengaluru flight arrives, and the days it does
const LABEL = { ANU: "St John's", ATH: "Athens", BRU: "Brussels", CCS: "Caracas", CDG: "Paris", DOM: "Dominica", KUL: "Kuala Lumpur", LJU: "Ljubljana", LLW: "Lilongwe", MCT: "Muscat", MRU: "Port Louis", MVD: "Montevideo", NRT: "Tokyo", OTP: "Bucharest", PTY: "Panama City", SHO: "Manzini", SID: "Sal", SKP: "Skopje", TIA: "Tirana", TPE: "Taipei", ZAG: "Zagreb" };
const rows = [];
const busy = [];
let pair = 0;
const order = [...jobs.filter((j) => HUB_FIRST.includes(j.to)).sort((a, b) => HUB_FIRST.indexOf(a.to) - HUB_FIRST.indexOf(b.to)), ...jobs.filter((j) => !HUB_FIRST.includes(j.to))];
for (const j of order) {
  const a = air.get(j.from), b = air.get(j.to);
  const far = km(a, b);
  const kind = j.turbo ? "T" : far <= 4500 ? "N" : "W";
  const fly = block(far, kind);
  const shift = offset(b[8]) - offset(a[8]);
  const hub = landed.get(j.from);
  const days = DAILY.has(j.to) ? [0, 1, 2, 3, 4, 5, 6] : hub && hub.days.length < 7 ? hub.days : PAIRS[pair++ % PAIRS.length];
  let best = null;
  for (let dep = hub ? hub.at + 90 : 0; dep < 1440; dep += 5) {
    const arr = dep + fly + shift;
    let back = arr + TURN[kind];
    if (clock(back) < 360) back += 360 - clock(back); // wait on the ground until 06:00
    const home = back + fly - shift;
    const night = (m, w) => (clock(m) < 360 ? (360 - clock(m)) * w : 0);
    // Reasonable hours at the far end matter most, then an even spread, then a short wait.
    const cost = night(arr, 4) + (clock(arr) > 1350 ? 300 : 0) + night(dep, hub ? 4 : 0.3) + night(home, 0.3) + (back - arr - TURN[kind]) + (used.get(`${j.from}${Math.floor(dep / 30)}`) ?? 0) * 45 * (days.length / 2) + (HUB_FIRST.includes(j.to) && clock(arr) > 660 ? (clock(arr) - 660) * 5 : 0);
    if (!best || cost < best.cost) best = { cost, dep, arr, back, home };
  }
  if (!best) throw new Error(`No time for ${j.from}-${j.to}`);
  if (WAIT_AT[j.to]) { best.back = best.arr + WAIT_AT[j.to]; best.home = best.back + fly - shift; }
  used.set(`${j.from}${Math.floor(best.dep / 30)}`, (used.get(`${j.from}${Math.floor(best.dep / 30)}`) ?? 0) + days.length / 2);
  const starts = hub?.starts ?? 0;
  if (HUB_FIRST.includes(j.to)) landed.set(j.to, { at: clock(best.arr), days: days.map((d) => (d + day(best.arr)) % 7), starts: starts + day(best.arr) });
  const fare = Math.round((4000 + far * 4.2) / 500) * 500 - 1;
  const later = day(best.back);
  rows.push([String(j.no), j.from, j.to, hm(best.dep), hm(best.arr), day(best.arr), [...days].sort().join(""), starts, kind, fare]);
  rows.push([String(j.no + 1), j.to, j.from, hm(best.back), hm(best.home), day(best.home) - later, days.map((d) => (d + later + 7) % 7).sort().join(""), starts + later, kind, fare]);
  for (const d of days) busy.push({ kind, start: d * 1440 + best.dep, end: d * 1440 + best.home + TURN[kind] });
}
rows.sort((x, y) => x[0] - y[0]);
const places = Object.fromEntries([...new Set(rows.flatMap((r) => [r[1], r[2]]))].sort().map((c) => [c, `${LABEL[c] ?? air.get(c)[3].replace(/\s*\(.*?\)/g, "")}, ${names.get(air.get(c)[4]) ?? air.get(c)[4]}`]));
const fleet = Object.fromEntries(["W", "N", "T"].map((k) => { const l = busy.filter((x) => x.kind === k); let most = 0; for (let t = 0; t < 10080; t += 5) most = Math.max(most, l.reduce((n, x) => n + [-2, -1, 0, 1].filter((w) => x.start + w * 10080 <= t && t < x.end + w * 10080).length, 0)); return [k, most]; }));
writeFileSync(new URL("../functions/src/shared/suryaDraftWorld.ts", import.meta.url), `/** Written by scripts/plan-surya-world.mjs. Suggested international flights: change the script, not this file. */
export type WorldRow = [number: string, from: string, to: string, depart: string, arrive: string, arriveDay: number, days: string, startsLater: number, aircraft: "T" | "N" | "W", fareRupees: number];
/** The most aircraft away from their base at one moment, by kind. */
export const WORLD_FLEET = ${JSON.stringify(fleet)};
export const WORLD_PLACES: Record<string, string> = ${JSON.stringify(places)};
export const WORLD_FLIGHTS: WorldRow[] = [
${rows.map((r) => `  ${JSON.stringify(r)},`).join("\n")}
];
`);
const perDay = [0, 1, 2, 3, 4, 5, 6].map((d) => rows.filter((r) => r[1] === "BLR" && r[6].includes(d)).length);
console.log({ countries: seen.size, flights: rows.length, weekly: rows.reduce((n, r) => n + r[6].length, 0), fleet, fromBengaluruPerDay: perDay.join(" "), hubs: Object.fromEntries([...landed].map(([k, v]) => [k, `${hm(v.at)} days ${v.days.join("")}`])) });
