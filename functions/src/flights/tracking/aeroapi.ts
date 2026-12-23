/** FlightAware AeroAPI v4: https://www.flightaware.com/aeroapi/portal/documentation */
import { fail } from "../../lib/errors";
import type { AircraftPosition, FlightState, FlightTimes, TrackedAirport, TrackedFlight } from "../../shared/flights";
import { airline, airport } from "../reference/service";
import { aeroKey } from "../settings";
import { countError, spend } from "../usage";

const API = "https://aeroapi.flightaware.com/aeroapi";
type J = Record<string, any>;
type FetchLike = typeof fetch;
let fetcher: FetchLike | null = null;
/** Tests replace the network call. */
export const setAeroFetch = (f: FetchLike | null) => { fetcher = f; };

/** `usd` is the listed price of one result set (15 records). */
export async function aero(op: string, path: string, usd: number, pages = 1): Promise<J | null> {
  const key = aeroKey();
  if (!key) return fail("failed-precondition", "The flight tracking provider is not configured yet.");
  await spend("flightaware", op, usd * pages);
  const r = await (fetcher ?? fetch)(`${API}${path}`, { headers: { "x-apikey": key, Accept: "application/json" }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (r?.ok) return (await r.json()) as J;
  if (r?.status === 404) return null;
  await countError("flightaware");
  console.warn("[flights] AeroAPI request failed", { op, status: r?.status ?? "no answer" });
  return fail(r?.status === 429 ? "resource-exhausted" : "failed-precondition", r?.status === 401 || r?.status === 403 ? "The flight tracking provider refused the request. Please tell support." : "Live flight data is not available right now. Please try again in a few minutes.");
}

const ms = (s: unknown) => (typeof s === "string" && s ? Date.parse(s) : null);
const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : null);
const times = (f: J, k: string): FlightTimes => ({ scheduled: ms(f[`scheduled_${k}`]), estimated: ms(f[`estimated_${k}`]), actual: ms(f[`actual_${k}`]) });
function place(p: J | null | undefined, terminal: unknown, gate: unknown): TrackedAirport {
  const a = airport(p?.code_iata) ?? airport(p?.code_icao);
  return { iata: p?.code_iata ?? a?.iata ?? null, icao: p?.code_icao ?? a?.icao ?? null, name: p?.name ?? a?.name ?? null, city: p?.city ?? a?.city ?? null, timeZone: p?.timezone ?? a?.timeZone ?? null, lat: a?.lat ?? null, lon: a?.lon ?? null, terminal: (terminal as string) || null, gate: (gate as string) || null };
}
export function mapPosition(p: J | null | undefined): AircraftPosition | null {
  const at = ms(p?.timestamp);
  if (!p || at === null || num(p.latitude) === null || num(p.longitude) === null) return null;
  return {
    lat: p.latitude,
    lon: p.longitude,
    altitudeFt: num(p.altitude) === null ? null : p.altitude * 100,
    groundspeedKt: num(p.groundspeed),
    heading: num(p.heading),
    // AeroAPI says whether an aircraft climbs or descends, but not how fast.
    verticalSpeedFpm: null,
    trend: p.altitude_change === "C" ? "climbing" : p.altitude_change === "D" ? "descending" : p.altitude_change === "-" ? "level" : null,
    at,
    // P: projected, V: virtual event. Neither was received from the aircraft.
    measured: !!p.update_type && !["P", "V"].includes(p.update_type),
  };
}
function stateOf(f: J): FlightState {
  if (f.cancelled) return "CANCELLED";
  if (f.diverted) return "DIVERTED";
  if (f.actual_in) return "ARRIVED";
  if (f.actual_on) return "LANDED";
  if (f.actual_off) return "EN_ROUTE";
  if (f.actual_out) return "DEPARTED";
  if (f.scheduled_out || f.scheduled_off) return "SCHEDULED";
  return f.last_position ? "EN_ROUTE" : "UNKNOWN";
}
const mins = (s: unknown) => (num(s) === null ? null : Math.round((s as number) / 60));
export function mapFlight(f: J): TrackedFlight {
  const code = f.operator_iata ?? f.operator_icao ?? f.operator ?? null;
  const known = airline(f.operator_icao) ?? airline(f.operator_iata);
  return {
    id: String(f.fa_flight_id),
    ident: f.ident,
    flightNumber: f.ident_iata ?? f.ident,
    airline: { iata: f.operator_iata ?? known?.iata ?? null, icao: f.operator_icao ?? known?.icao ?? null, name: known?.name ?? code },
    registration: f.registration ?? null,
    aircraftType: f.aircraft_type ?? null,
    origin: place(f.origin, f.terminal_origin, f.gate_origin),
    destination: place(f.destination, f.terminal_destination, f.gate_destination),
    gateOut: times(f, "out"),
    takeOff: times(f, "off"),
    landing: times(f, "on"),
    gateIn: times(f, "in"),
    departureDelayMin: mins(f.departure_delay),
    arrivalDelayMin: mins(f.arrival_delay),
    state: stateOf(f),
    statusText: f.status ?? "",
    progressPercent: num(f.progress_percent),
    baggageClaim: f.baggage_claim ?? null,
    position: mapPosition(f.last_position),
  };
}
