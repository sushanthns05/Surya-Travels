/**
 * Live flights for everyone from one shared cache: a thousand people watching a flight cost the same as one. Every
 * answer says when the data was fetched, and an old answer shown because the source failed is marked `stale`.
 */
import { AppError, fail } from "../../lib/errors";
import { freshness, parseFlightNumber, type AircraftPosition, type TrackedFlight } from "../../shared/flights";
import { airline, airport, ensureReference } from "../reference/service";
import { aeroKey } from "../settings";
import { SURYA_SOURCE, suryaBetween, suryaByNumber, suryaDetail, suryaInAir } from "../surya/tracking";
import { aero, mapFlight, mapPosition } from "./aeroapi";

interface Entry { at: number; value: unknown }
const cache = new Map<string, Entry>();
const loading = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 600;
export interface Fetched<T> { value: T; fetchedAt: number; stale: boolean }

async function shared<T>(key: string, ttlSec: number, load: () => Promise<T>): Promise<Fetched<T>> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlSec * 1000) return { value: hit.value as T, fetchedAt: hit.at, stale: false };
  let work = loading.get(key) as Promise<T> | undefined;
  if (!work) {
    work = load().then((value) => {
      cache.delete(key);
      cache.set(key, { at: Date.now(), value });
      if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
      return value;
    });
    loading.set(key, work);
    work.finally(() => loading.delete(key)).catch(() => undefined);
  }
  try {
    const value = await work;
    return { value, fetchedAt: cache.get(key)?.at ?? Date.now(), stale: false };
  } catch (e) {
    if (hit && e instanceof AppError) return { value: hit.value as T, fetchedAt: hit.at, stale: true };
    throw e;
  }
}
export const clearFlightCache = () => cache.clear();

const SOURCE = "FlightAware AeroAPI";
const BOTH = `${SURYA_SOURCE}, ${SOURCE}`;
const H = 3600_000;
/** An answer from Surya's own records alone. `onlySurya` tells the page that other airlines are missing from it. */
const ownAnswer = (flights: TrackedFlight[], now: number) => ({ flights, fetchedAt: now, stale: false, source: SURYA_SOURCE, onlySurya: !aeroKey(), now });
const iso = (t: number) => encodeURIComponent(new Date(t).toISOString().slice(0, 19) + "Z");
const list = (j: Record<string, any> | null, key: string): TrackedFlight[] => ((j?.[key] ?? []) as Record<string, any>[]).filter((f) => f.fa_flight_id).map(mapFlight);

function byTime(flights: TrackedFlight[], now: number): TrackedFlight[] {
  const t = (f: TrackedFlight) => f.takeOff.actual ?? f.gateOut.estimated ?? f.gateOut.scheduled ?? f.takeOff.scheduled ?? 0;
  const rank = (f: TrackedFlight) => (["EN_ROUTE", "DEPARTED"].includes(f.state) ? 0 : Math.abs(t(f) - now));
  return [...flights].sort((a, b) => rank(a) - rank(b));
}
/** Runs of one flight number from yesterday to tomorrow, the one flying now (or next) first. */
export async function flightsByNumber(text: string, now: number) {
  await ensureReference();
  const p = parseFlightNumber(text) ?? fail("invalid-argument", "Enter a flight number such as AI101 or 6E123");
  if (p.airline === "SURYA") return ownAnswer(byTime(await suryaByNumber(p.number, now), now), now);
  const ident = `${airline(p.airline)?.icao ?? p.airline}${p.number}`;
  const slot = Math.floor(now / 3600_000) * 3600_000;
  const r = await shared(`ident:${ident}`, 60, async () => list(await aero("flight", `/flights/${encodeURIComponent(ident)}?ident_type=designator&start=${iso(slot - 36 * 3600_000)}&end=${iso(slot + 47 * 3600_000)}&max_pages=1`, 0.005), "flights"));
  return { flights: byTime(r.value, now), fetchedAt: r.fetchedAt, stale: r.stale, source: SOURCE, onlySurya: false, now };
}

const FA_ID = /^[A-Za-z0-9:_-]{6,80}$/;
/** One flight with its latest position, flown track and filed route. */
export async function flightDetail(id: string, now: number) {
  await ensureReference();
  if (id.startsWith("surya-")) return suryaDetail(id, now);
  if (!FA_ID.test(id)) fail("invalid-argument", "Flight not found.");
  const enc = encodeURIComponent(id);
  const f = await shared(`flight:${id}`, 60, async () => list(await aero("flight", `/flights/${enc}?ident_type=fa_flight_id&max_pages=1`, 0.005), "flights")[0] ?? null);
  const flight = f.value ?? fail("not-found", "Flight not found.");
  const air = ["EN_ROUTE", "DEPARTED", "DIVERTED"].includes(flight.state);
  const flown = air || ["LANDED", "ARRIVED"].includes(flight.state);
  const optional = <T>(w: Promise<Fetched<T>>) => w.catch(() => null);
  const [pos, track, route] = await Promise.all([
    air ? optional(shared(`pos:${id}`, 60, async () => mapPosition((await aero("position", `/flights/${enc}/position`, 0.01))?.last_position))) : null,
    flown ? optional(shared(`track:${id}`, air ? 180 : 86_400, async () => (((await aero("track", `/flights/${enc}/track`, 0.012))?.positions ?? []) as Record<string, any>[]).map(mapPosition).filter((p): p is AircraftPosition => !!p))) : null,
    flight.state !== "CANCELLED" ? optional(shared(`route:${id}`, 6 * 3600, async () => (((await aero("route", `/flights/${enc}/route`, 0.01))?.fixes ?? []) as Record<string, any>[]).filter((x) => typeof x.latitude === "number" && typeof x.longitude === "number").map((x) => ({ name: String(x.name ?? ""), lat: x.latitude as number, lon: x.longitude as number })))) : null,
  ]);
  // The newest report, whichever request brought it.
  const last = track?.value[track.value.length - 1] ?? null;
  const position = [pos?.value ?? null, flight.position, last].filter((p): p is AircraftPosition => !!p).sort((a, b) => b.at - a.at)[0] ?? null;
  return {
    flight: { ...flight, position },
    freshness: position && air ? freshness(position, now) : null,
    track: track?.value ?? [],
    route: route?.value ?? [],
    fetchedAt: Math.min(f.fetchedAt, pos?.fetchedAt ?? f.fetchedAt),
    stale: f.stale || (pos?.stale ?? false),
    source: SOURCE,
    now,
  };
}

/** Aircraft in the air now: of one airline, to and from one airport, or in one part of the map. */
export async function flightsInAir(q: { airline?: string; airport?: string; box?: [number, number, number, number] }, now: number) {
  await ensureReference();
  const [s, w, n, e] = q.box ?? [-90, -180, 90, 180];
  const code = q.airport && (airport(q.airport)?.iata ?? fail("not-found", "Airport not found."));
  const mine = q.airline && q.airline !== "SURYA" ? [] : (await suryaInAir(now)).filter((f) => (!code || f.origin.iata === code || f.destination.iata === code) && f.position!.lat >= s && f.position!.lat <= n && f.position!.lon >= w && f.position!.lon <= e);
  if (q.airline === "SURYA" || (!aeroKey() && !q.airline)) return { ...ownAnswer(mine, now), more: false };
  let query: string;
  if (q.airline) query = `-airline ${airline(q.airline)?.icao ?? fail("not-found", "Airline not found.")}`;
  else if (q.airport) query = `-originOrDestination ${airport(q.airport)?.icao ?? fail("not-found", "Airport not found.")}`;
  // Whole two-degree steps, so that people looking at about the same area share one answer.
  else if (q.box) query = `-latlong "${q.box.map((v, i) => Math.max(i % 2 ? -180 : -90, Math.min(i % 2 ? 180 : 90, (i < 2 ? Math.floor(v / 2) : Math.ceil(v / 2)) * 2))).join(" ")}" -filter airline`;
  else return fail("invalid-argument", "Choose an airline, an airport or an area.");
  const r = await shared(`air:${query}`, 120, async () => {
    const j = await aero("search", `/flights/search?query=${encodeURIComponent(query)}&max_pages=2`, 0.05, 2);
    return { flights: list(j, "flights").filter((f) => f.position), more: !!j?.links?.next };
  });
  return { flights: [...mine, ...r.value.flights], more: r.value.more, fetchedAt: r.fetchedAt, stale: r.stale, source: mine.length ? BOTH : SOURCE, onlySurya: false, now };
}

export async function airportBoard(code: string, kind: "departures" | "arrivals", now: number, airlineCode?: string) {
  await ensureReference();
  const a = airport(code) ?? fail("not-found", "Airport not found.");
  const time = (f: TrackedFlight) => { const t = kind === "departures" ? f.gateOut : f.gateIn; const u = kind === "departures" ? f.takeOff : f.landing; return t.actual ?? t.estimated ?? t.scheduled ?? u.actual ?? u.estimated ?? u.scheduled ?? 0; };
  const mine = (await suryaBetween(now - 28 * H, now + 24 * H, now, (f) => (kind === "departures" ? f.from : f.to) === a.iata)).filter((f) => time(f) > now - 2 * H && time(f) < now + 24 * H && (!airlineCode || airlineCode === "SURYA"));
  if (airlineCode === "SURYA" || !aeroKey()) return { ...ownAnswer(mine.sort((x, y) => time(x) - time(y)), now), airport: a, kind };
  const at = encodeURIComponent(a.icao ?? a.iata);
  const get = (type: string, usd: number) => shared(`board:${a.iata}:${type}`, 120, async () => list(await aero("board", `/airports/${at}/flights/${type}?max_pages=2`, usd, 2), type));
  const [next, past] = await Promise.all([get(`scheduled_${kind}`, 0.005), get(kind, 0.005)]);
  const seen = new Set<string>();
  const flights = [...mine, ...past.value.filter((f) => time(f) > now - 2 * 3600_000), ...next.value].filter((f) => !seen.has(f.id) && seen.add(f.id)).filter((f) => !airlineCode || f.airline.iata === airlineCode || f.airline.icao === airlineCode).sort((x, y) => time(x) - time(y));
  return { airport: a, kind, flights, fetchedAt: Math.min(next.fetchedAt, past.fetchedAt), stale: next.stale || past.stale, source: mine.length ? BOTH : SOURCE, onlySurya: false, now };
}

export async function flightsOnRoute(from: string, to: string, now: number) {
  await ensureReference();
  const [a, b] = [airport(from) ?? fail("not-found", "Airport not found."), airport(to) ?? fail("not-found", "Airport not found.")];
  const mine = await suryaBetween(now - 6 * H, now + 24 * H, now, (f) => f.from === a.iata && f.to === b.iata);
  if (!aeroKey()) return ownAnswer(mine, now);
  const slot = Math.floor(now / 3600_000) * 3600_000;
  const r = await shared(`route:${a.iata}-${b.iata}`, 300, async () => {
    const j = await aero("route.flights", `/airports/${a.icao ?? a.iata}/flights/to/${b.icao ?? b.iata}?connection=nonstop&start=${iso(slot - 6 * 3600_000)}&end=${iso(slot + 24 * 3600_000)}&max_pages=1`, 0.05);
    // Each result is a journey made of segments; non-stop journeys have one.
    return ((j?.flights ?? []) as Record<string, any>[]).flatMap((x) => (Array.isArray(x.segments) ? x.segments : [x])).filter((x) => x.fa_flight_id).map(mapFlight);
  });
  return { flights: [...mine, ...r.value], fetchedAt: r.fetchedAt, stale: r.stale, source: mine.length ? BOTH : SOURCE, onlySurya: false, now };
}

export async function aircraftType(code: string) {
  if (!/^[A-Z0-9]{2,4}$/.test(code)) return fail("invalid-argument", "Aircraft type not found.");
  const r = await shared(`type:${code}`, 30 * 86_400, async () => {
    const j = await aero("aircraft.type", `/aircraft/types/${code}`, 0.015);
    return j ? { code, manufacturer: (j.manufacturer as string) ?? null, model: (j.type as string) ?? null, description: (j.description as string) ?? null, engines: (j.engine_count as number) ?? null } : null;
  });
  return { type: r.value, source: SOURCE };
}
