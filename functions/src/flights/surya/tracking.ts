/**
 * Where Surya's own flights are, from two sources only: what staff report (left the gate, took off, landed) and readings
 * from a positioning device on board. Without a report nothing is assumed: the clock alone never moves an aircraft.
 */
import { db } from "../../lib/firebase";
import { fail } from "../../lib/errors";
import { freshness, type AircraftPosition, type FlightState, type TrackedAirport, type TrackedFlight } from "../../shared/flights";
import { SURYA_AIRLINE, suryaFlightName, type DepartureStep } from "../../shared/suryaFlights";
import { departures, keyOf, runOf, runsBetween, runsOn, suryaFlights, type Departure, type Run } from "./timetable";

export const SURYA_SOURCE = "Surya Airlines operations";
export const tracksCol = () => db().collection("suryaTracks");
const H = 3600_000;
const STATE: Record<DepartureStep, FlightState> = { SCHEDULED: "SCHEDULED", BOARDING: "SCHEDULED", LEFT_GATE: "DEPARTED", TOOK_OFF: "EN_ROUTE", LANDED: "LANDED", ARRIVED: "ARRIVED" };
const TEXT: Record<DepartureStep, string> = { SCHEDULED: "Scheduled", BOARDING: "Boarding", LEFT_GATE: "Left the gate", TOOK_OFF: "In the air", LANDED: "Landed", ARRIVED: "Arrived" };
export const trackId = (r: { f: { number: string }; date: string }) => `surya-${r.f.number}-${r.date}`;

const place = (a: Run["from"], terminal: string, gate: string): TrackedAirport => ({ iata: a.iata, icao: a.icao, name: a.name, city: a.city, timeZone: a.timeZone, lat: a.lat, lon: a.lon, terminal: terminal || null, gate: gate || null });
export function tracked(r: Run, d: Departure | undefined, now: number): TrackedFlight {
  const u = d?.update;
  const t = d?.times ?? {};
  const step = u?.step ?? "SCHEDULED";
  const delay = (u?.delayMin ?? 0) * 60_000;
  // Long after its time without a word from staff, "scheduled" would be a guess.
  const silent = step === "SCHEDULED" && !d?.cancelled && now > r.departEpoch + delay + 30 * 60_000;
  const state: FlightState = d?.cancelled ? "CANCELLED" : silent ? "UNKNOWN" : STATE[step];
  const gone = !["SCHEDULED", "BOARDING"].includes(step);
  const none = { scheduled: null, estimated: null, actual: null };
  const left = t.LEFT_GATE ?? t.TOOK_OFF ?? null;
  const p = d?.position;
  const position: AircraftPosition | null = p ? { lat: p.lat, lon: p.lon, altitudeFt: p.altitudeFt, groundspeedKt: p.speedKt, heading: p.heading, verticalSpeedFpm: p.climbFpm, trend: p.climbFpm === null ? null : p.climbFpm > 300 ? "climbing" : p.climbFpm < -300 ? "descending" : "level", at: p.at, measured: true } : null;
  const late = (actual: number | null, scheduled: number) => (actual !== null ? Math.round((actual - scheduled) / 60_000) : (u?.delayMin ?? null));
  return {
    id: trackId(r),
    ident: `SURYA${r.f.number}`,
    flightNumber: suryaFlightName(r.f.number),
    airline: { iata: SURYA_AIRLINE.iata, icao: null, name: SURYA_AIRLINE.name },
    registration: u?.registration || null,
    aircraftType: r.f.aircraft || null,
    origin: place(r.from, u?.fromTerminal ?? r.f.fromTerminal, u?.fromGate ?? ""),
    destination: place(r.to, u?.toTerminal ?? r.f.toTerminal, u?.toGate ?? ""),
    gateOut: { scheduled: r.departEpoch, estimated: delay ? r.departEpoch + delay : null, actual: left },
    takeOff: { ...none, actual: t.TOOK_OFF ?? null },
    landing: { ...none, actual: t.LANDED ?? null },
    gateIn: { scheduled: r.arriveEpoch, estimated: delay ? r.arriveEpoch + delay : null, actual: t.ARRIVED ?? null },
    departureDelayMin: state === "UNKNOWN" || (gone && left === null && !delay) ? null : late(left, r.departEpoch),
    // Under way, "on time" is a guess for a time nobody has reported.
    arrivalDelayMin: state === "UNKNOWN" || (gone && !t.ARRIVED && !delay) ? null : late(t.ARRIVED ?? null, r.arriveEpoch),
    state,
    statusText: d?.cancelled ? "Cancelled" : silent ? "No report yet" : TEXT[step],
    progressPercent: null,
    baggageClaim: u?.belt || null,
    position,
  };
}

/** A flight that is not on sale is a draft to the public, unless it has passengers or staff are running it. */
const isPublic = (r: Run, d: Departure | undefined) => r.f.onSale || !!d?.update || !!d?.cancelled || Object.keys(d?.orders ?? {}).length > 0;

/** Surya's flights leaving between two moments, as they stand now. */
export async function suryaBetween(start: number, end: number, now: number, only: (f: { number: string; from: string; to: string }) => boolean = () => true): Promise<TrackedFlight[]> {
  const runs = runsBetween((await suryaFlights()).filter(only), start, end);
  const recs = await departures(runs);
  return runs.filter((r) => isPublic(r, recs.get(keyOf(r.f.number, r.date)))).map((r) => tracked(r, recs.get(keyOf(r.f.number, r.date)), now));
}
export const suryaByNumber = (number: string, now: number) => suryaBetween(now - 36 * H, now + 47 * H, now, (f) => f.number === number);
export const suryaInAir = async (now: number) => (await suryaBetween(now - 26 * H, now + 2 * H, now)).filter((f) => f.position && f.state === "EN_ROUTE");

export async function suryaDetail(id: string, now: number) {
  const m = /^surya-(\d{1,4})-(\d{4}-\d{2}-\d{2})$/.exec(id);
  const f = m && (await suryaFlights()).find((x) => x.number === m[1]);
  if (!f || !runsOn(f, m[2]!)) return fail("not-found", "Flight not found.");
  const r = runOf(f, m[2]!);
  const k = keyOf(f.number, r.date);
  const rec = (await departures([r])).get(k);
  if (!isPublic(r, rec)) return fail("not-found", "Flight not found.");
  const flight = tracked(r, rec, now);
  const points = ((await tracksCol().doc(k).get()).data()?.points ?? []) as AircraftPosition[];
  const track = flight.position && points[points.length - 1]?.at !== flight.position.at ? [...points, flight.position] : points;
  return { flight, freshness: flight.position && ["DEPARTED", "EN_ROUTE"].includes(flight.state) ? freshness(flight.position, now) : null, track, route: [], fetchedAt: now, stale: false, source: SURYA_SOURCE, now };
}
