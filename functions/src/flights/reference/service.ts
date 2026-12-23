/**
 * Airports, airlines and countries. The app ships with a copy of the public data; an administrator can import a newer
 * one, which is kept in the database (flightReference) and used from then on.
 */
import { FieldValue } from "firebase-admin/firestore";
import tzLookup from "@photostructure/tz-lookup";
import SHIPPED from "../data/reference.json";
import type { CallContext } from "../../lib/context";
import { writeAuditAsync } from "../../lib/audit";
import { db } from "../../lib/firebase";
import { fail } from "../../lib/errors";
import type { AirlineRef, Airport } from "../../shared/flights";
import { SURYA_AIRLINE } from "../../shared/suryaFlights";
import { AIRLINES_URL, AIRPORTS_URL, buildAirlines, buildAirports, buildCountries, COUNTRIES_URL, type AirlineRow, type AirportRow } from "./build";

interface Data { builtAt: number; airports: AirportRow[]; countries: Record<string, string>; airlines: AirlineRow[] }
interface Index { data: Data; airports: Map<string, Airport>; byIcao: Map<string, Airport>; airlines: Map<string, AirlineRef>; airlinesByIcao: Map<string, AirlineRef>; search: { a: Airport; text: string }[] }
const SIZES = ["large", "medium", "small"] as const;
const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function index(data: Data): Index {
  const airports = new Map<string, Airport>();
  for (const [iata, icao, name, city, cc, lat, lon, elevationFt, timeZone, size] of data.airports)
    airports.set(iata, { iata, icao: icao || null, name, city, countryCode: cc, country: data.countries[cc] ?? cc, lat, lon, elevationFt, timeZone, size: SIZES[size] });
  const airlines = new Map<string, AirlineRef>(data.airlines.map(([iata, icao, name, cc]) => [iata, { iata, icao: icao || null, name, countryCode: cc || null }]));
  const list = [...airports.values()];
  // Earlier and other names, such as Bombay: for finding an airport, not for showing.
  const other = new Map(data.airports.map((r) => [r[0], r[10]] as const).filter((x) => x[1]));
  return {
    data,
    airports,
    airlines,
    byIcao: new Map(list.filter((a) => a.icao).map((a) => [a.icao!, a])),
    airlinesByIcao: new Map([...airlines.values()].filter((a) => a.icao).map((a) => [a.icao!, a])),
    search: list.map((a) => ({ a, text: plain(`${a.city} | ${a.name} | ${a.country}${other.has(a.iata) ? ` | ${other.get(a.iata)}` : ""}`) })),
  };
}
let current = index(SHIPPED as unknown as Data);
let checkedAt = 0;
const CHUNK = 500;
const col = () => db().collection("flightReference");

/** Loads a newer imported copy, looking for one at most every 10 minutes. */
export async function ensureReference(): Promise<void> {
  if (Date.now() - checkedAt < 600_000) return;
  checkedAt = Date.now();
  try {
    const meta = (await col().doc("current").get()).data() as { builtAt: number; airportParts: number; airlineParts: number; countries: string } | undefined;
    if (!meta || meta.builtAt <= current.data.builtAt) return;
    const read = async (kind: string, n: number) => (await Promise.all(Array.from({ length: n }, (_, i) => col().doc(`${meta.builtAt}_${kind}_${i}`).get()))).flatMap((s) => JSON.parse((s.data() as { rows: string }).rows));
    const [airports, airlines] = await Promise.all([read("airports", meta.airportParts), read("airlines", meta.airlineParts)]);
    current = index({ builtAt: meta.builtAt, airports, airlines, countries: JSON.parse(meta.countries) });
  } catch (e) {
    console.warn("[flights] imported airport list not loaded:", (e as Error).message);
  }
}

export const airport = (code: string | null | undefined): Airport | null => (code ? (current.airports.get(code) ?? current.byIcao.get(code) ?? null) : null);
export const airline = (code: string | null | undefined): AirlineRef | null => (code ? (code === SURYA.iata ? SURYA : (current.airlines.get(code) ?? current.airlinesByIcao.get(code) ?? null)) : null);
export const referenceInfo = () => ({ airports: current.airports.size, airlines: current.airlines.size, countries: Object.keys(current.data.countries).length, updatedAt: current.data.builtAt, sources: ["OurAirports (public domain)", "Wikidata (CC0)"] });
export const countryList = () => Object.entries(current.data.countries).map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name));

export function searchAirports(q: string, limit = 10): Airport[] {
  const t = plain(q.trim());
  if (!t) return [];
  const code = t.toUpperCase();
  const scored: { a: Airport; s: number }[] = [];
  for (const { a, text } of current.search) {
    const at = text.indexOf(t);
    const s = a.iata === code || a.icao === code ? 0 : text.startsWith(t) ? 1 : at > 0 && /[\s|(/-]/.test(text[at - 1]!) ? 2 : at > 0 && t.length > 2 ? 3 : -1;
    if (s >= 0) scored.push({ a, s: s * 10 + SIZES.indexOf(a.size) });
  }
  return scored.sort((x, y) => x.s - y.s || x.a.city.localeCompare(y.a.city)).slice(0, limit).map((x) => x.a);
}
export function listAirports(q: { country?: string; text?: string; page: number; pageSize: number }) {
  const t = plain(q.text ?? "").trim();
  const all = current.search.filter(({ a, text }) => (!q.country || a.countryCode === q.country) && (!t || text.includes(t) || a.iata === t.toUpperCase() || a.icao === t.toUpperCase())).map((x) => x.a);
  all.sort((a, b) => SIZES.indexOf(a.size) - SIZES.indexOf(b.size) || a.city.localeCompare(b.city));
  return { total: all.length, airports: all.slice(q.page * q.pageSize, (q.page + 1) * q.pageSize) };
}
const SURYA: AirlineRef = { ...SURYA_AIRLINE, icao: null, countryCode: "IN" };
export function listAirlines(text = ""): AirlineRef[] {
  const t = plain(text).trim();
  return [SURYA, ...current.airlines.values()].filter((a) => !t || plain(a.name).includes(t) || a.iata === t.toUpperCase() || a.icao === t.toUpperCase());
}

/** Admin import: downloads the public data and stores it as a new copy. The copy in use changes only if all of it is there. */
export async function importReference(ctx: CallContext) {
  const get = async (url: string) => {
    const r = await fetch(url, { headers: { Accept: "text/csv", "User-Agent": "flight-reference-import/1.0" }, signal: AbortSignal.timeout(50_000) }).catch(() => null);
    return r?.ok ? r.text() : fail("unavailable", "The public airport data could not be downloaded. Nothing was changed.");
  };
  const [a, c, l] = await Promise.all([get(AIRPORTS_URL), get(COUNTRIES_URL), get(AIRLINES_URL)]);
  const data: Data = { builtAt: ctx.now, airports: buildAirports(a, tzLookup), countries: buildCountries(c), airlines: buildAirlines(l) };
  if (data.airports.length < current.airports.size * 0.9 || data.airlines.length < current.airlines.size * 0.7) fail("failed-precondition", "The downloaded data is much smaller than the data in use, so nothing was changed.");
  const parts = (rows: unknown[]) => Array.from({ length: Math.ceil(rows.length / CHUNK) }, (_, i) => rows.slice(i * CHUNK, (i + 1) * CHUNK));
  const batch = db().batch();
  // Rows are kept as text: Firestore does not store arrays inside arrays.
  parts(data.airports).forEach((rows, i) => batch.set(col().doc(`${data.builtAt}_airports_${i}`), { rows: JSON.stringify(rows) }));
  parts(data.airlines).forEach((rows, i) => batch.set(col().doc(`${data.builtAt}_airlines_${i}`), { rows: JSON.stringify(rows) }));
  await batch.commit();
  await col().doc("current").set({ builtAt: data.builtAt, airportParts: parts(data.airports).length, airlineParts: parts(data.airlines).length, countries: JSON.stringify(data.countries), importedBy: ctx.uid, createdAt: FieldValue.serverTimestamp() });
  const before = referenceInfo();
  current = index(data);
  await writeAuditAsync(ctx, { action: "flight.reference.import", entityType: "flightReference", entityId: String(data.builtAt), before, after: referenceInfo() });
  return referenceInfo();
}
