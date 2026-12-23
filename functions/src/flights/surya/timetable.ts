/** Surya Airlines' timetable (suryaFlights), as staff entered it, and one record per dated departure (suryaDepartures). */
import { FieldValue } from "firebase-admin/firestore";
import type { CallContext } from "../../lib/context";
import { writeAuditAsync } from "../../lib/audit";
import { db } from "../../lib/firebase";
import { fail } from "../../lib/errors";
import { addDays, todayIST } from "../../shared";
import type { Airport } from "../../shared/flights";
import type { DepartureStep, DepartureUpdate, SuryaDepartureRow, SuryaFlight } from "../../shared/suryaFlights";
import { suryaDraft, type DraftRegion } from "../../shared/suryaDraft";
import { airport, ensureReference } from "../reference/service";
import { localToEpoch } from "../time";

export const flightsCol = () => db().collection("suryaFlights");
export const departuresCol = () => db().collection("suryaDepartures");
export const keyOf = (number: string, date: string) => `${number}_${date}`;

export interface Departure {
  number: string;
  date: string;
  /** Seats taken by tickets, by order. */
  orders: Record<string, { cabin: string; seats: number }>;
  /** Seats kept while a customer pays, by booking. They fall free by themselves at `until`. */
  holds: Record<string, { cabin: string; seats: number; until: number }>;
  update?: DepartureUpdate | null;
  times?: Partial<Record<DepartureStep, number>>;
  cancelled?: { at: number; reason: string } | null;
  position?: { lat: number; lon: number; at: number; altitudeFt: number | null; speedKt: number | null; heading: number | null; climbFpm: number | null } | null;
  trackedAt?: number;
}
export const emptyDeparture = (number: string, date: string): Departure => ({ number, date, orders: {}, holds: {} });

let cache: { at: number; list: SuryaFlight[] } | null = null;
export const forgetSuryaFlights = () => { cache = null; };
export async function suryaFlights(fresh = false): Promise<SuryaFlight[]> {
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.list;
  const list = (await flightsCol().get()).docs.map((d) => d.data() as unknown as SuryaFlight).sort((a, b) => Number(a.number) - Number(b.number));
  cache = { at: Date.now(), list };
  return list;
}
export const hasSuryaFlights = async (now = Date.now()) => (await suryaFlights()).some((f) => f.onSale && f.lastDate >= todayIST(now));

/** Does this flight run on this date (the calendar date at the airport it leaves from)? */
export const runsOn = (f: SuryaFlight, date: string) => date >= f.firstDate && date <= f.lastDate && f.days.includes(new Date(`${date}T00:00:00Z`).getUTCDay());

export interface Run { f: SuryaFlight; date: string; from: Airport; to: Airport; departLocal: string; arriveLocal: string; departEpoch: number; arriveEpoch: number }
export function runOf(f: SuryaFlight, date: string): Run {
  const from = airport(f.from) ?? fail("not-found", "Airport not found.");
  const to = airport(f.to) ?? fail("not-found", "Airport not found.");
  const departLocal = `${date}T${f.departTime}`;
  const arriveLocal = `${addDays(date, f.arriveDay)}T${f.arriveTime}`;
  return { f, date, from, to, departLocal, arriveLocal, departEpoch: localToEpoch(departLocal, from.timeZone), arriveEpoch: localToEpoch(arriveLocal, to.timeZone) };
}
/** Runs whose departure falls between two moments. */
export function runsBetween(flights: SuryaFlight[], start: number, end: number): Run[] {
  const first = addDays(new Date(start).toISOString().slice(0, 10), -1);
  const out: Run[] = [];
  for (let d = first; Date.parse(`${d}T00:00:00Z`) <= end + 86_400_000; d = addDays(d, 1)) for (const f of flights) if (runsOn(f, d)) {
    const r = runOf(f, d);
    if (r.departEpoch >= start && r.departEpoch <= end) out.push(r);
  }
  return out.sort((a, b) => a.departEpoch - b.departEpoch);
}
export async function departures(runs: { f: { number: string }; date: string }[]): Promise<Map<string, Departure>> {
  // A board covers many flights on a few dates: one question instead of one for each flight.
  if (runs.length > 4) {
    const dates = [...new Set(runs.map((r) => r.date))];
    const all = await Promise.all(Array.from({ length: Math.ceil(dates.length / 10) }, (_, i) => departuresCol().where("date", "in", dates.slice(i * 10, i * 10 + 10)).get()));
    return new Map(all.flatMap((s) => s.docs.map((d) => [d.id, d.data() as unknown as Departure] as const)));
  }
  const keys = runs.map((r) => keyOf(r.f.number, r.date));
  const snaps = await Promise.all(keys.map((k) => departuresCol().doc(k).get()));
  return new Map(snaps.flatMap((s, i) => (s.exists ? [[keys[i]!, s.data() as unknown as Departure] as const] : [])));
}
/** Seats taken in a cabin: ticketed, and held by customers who are paying. */
export function taken(d: Departure | undefined, cabin: string, now: number, except?: string): { sold: number; held: number } {
  const sum = (l: { cabin: string; seats: number }[]) => l.filter((x) => x.cabin === cabin).reduce((n, x) => n + x.seats, 0);
  return { sold: sum(Object.values(d?.orders ?? {})), held: sum(Object.entries(d?.holds ?? {}).filter(([id, h]) => id !== except && h.until > now).map(([, h]) => h)) };
}

export const km = (a: Airport, b: Airport) => {
  const r = Math.PI / 180;
  return 12_742 * Math.asin(Math.sqrt(Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2));
};
export async function saveSuryaFlight(ctx: CallContext, i: { flight: SuryaFlight; isNew: boolean }) {
  await ensureReference();
  const f = i.flight;
  const run = runOf(f, f.firstDate);
  const minutes = (run.arriveEpoch - run.departEpoch) / 60_000;
  const far = km(run.from, run.to);
  // Catches a wrong time or day: no airliner flies faster than about 1,100 km/h over the ground.
  if (minutes < Math.max(15, (far / 1100) * 60) || minutes > 24 * 60) fail("invalid-argument", `These times give a flight of ${Math.round(minutes)} minutes for ${Math.round(far)} km. Check the arrival time and its day.`, { fields: { arriveTime: "Check the arrival time and its day" } });
  const ref = flightsCol().doc(f.number);
  const before = (await ref.get()).data() as unknown as SuryaFlight | undefined;
  if (i.isNew && before) fail("already-exists", `Flight ${f.number} already exists. Open it from the list to change it.`);
  if (!i.isNew && !before) fail("not-found", "Flight not found.");
  if (before) {
    const own = (await departuresCol().where("number", "==", f.number).get()).docs.map((d) => d.data() as unknown as Departure).filter((d) => !d.cancelled && d.date >= addDays(todayIST(ctx.now), -2) && (Object.keys(d.orders).length || Object.values(d.holds).some((h) => h.until > ctx.now)));
    const moved = (["from", "to", "departTime", "arriveTime", "arriveDay"] as const).some((k) => before[k] !== f[k]);
    // Passengers hold tickets for these times: a change needs its own number, or a delay on that date.
    const hit = own.filter((d) => moved || !runsOn(f, d.date) || Object.values(d.orders).some((o) => !f.cabins.some((c) => c.cabin === o.cabin)));
    if (hit.length) fail("failed-precondition", `Passengers are booked on ${hit.map((d) => d.date).sort().slice(0, 5).join(", ")}, so the route, times, days and sold cabins cannot change for those dates. End this flight after the last booked date and add a new number, or cancel those departures first.`);
  }
  await ref.set({ ...f, updatedAt: FieldValue.serverTimestamp() });
  forgetSuryaFlights();
  await writeAuditAsync(ctx, { action: before ? "surya.flight.update" : "surya.flight.create", entityType: "suryaFlight", entityId: f.number, before: before ?? null, after: f });
  return { flight: f, minutes: Math.round(minutes) };
}

/** Adds one region of the suggested timetable, closed for booking. Flights staff already have are left as they are. */
export async function loadSuryaDraft(ctx: CallContext, i: { region: DraftRegion; firstDate: string; lastDate: string }) {
  if (i.firstDate < todayIST(ctx.now)) fail("invalid-argument", "The first date has passed.", { fields: { firstDate: "The first date has passed" } });
  const have = new Set((await suryaFlights(true)).map((f) => f.number));
  const wanted = suryaDraft(i.firstDate, i.lastDate, i.region).filter((f) => !have.has(f.number));
  for (let n = 0; n < wanted.length; n += 10) await Promise.all(wanted.slice(n, n + 10).map((flight) => saveSuryaFlight(ctx, { flight, isNew: true })));
  return { added: wanted.length };
}
/** Opens or closes many flights for booking at once. Nothing else about them changes; tickets already sold stay valid. */
export async function openSuryaFlights(ctx: CallContext, i: { numbers: string[]; open: boolean }) {
  const wanted = new Set(i.numbers);
  const list = (await suryaFlights(true)).filter((f) => wanted.has(f.number) && f.onSale !== i.open).map((f) => f.number);
  for (let n = 0; n < list.length; n += 20) await Promise.all(list.slice(n, n + 20).map((x) => flightsCol().doc(x).update({ onSale: i.open, updatedAt: FieldValue.serverTimestamp() })));
  forgetSuryaFlights();
  if (list.length) await writeAuditAsync(ctx, { action: i.open ? "surya.flights.open" : "surya.flights.close", entityType: "suryaFlight", entityId: `${list.length} flights`, before: null, after: { numbers: list } });
  return { changed: list.length };
}

export const blankUpdate = (f: SuryaFlight, date: string): DepartureUpdate => ({ number: f.number, date, step: "SCHEDULED", delayMin: 0, fromTerminal: f.fromTerminal, fromGate: "", toTerminal: f.toTerminal, toGate: "", belt: "", registration: "" });
export async function suryaDay(date: string, now: number): Promise<{ departures: SuryaDepartureRow[] }> {
  await ensureReference();
  const runs = (await suryaFlights(true)).filter((f) => runsOn(f, date)).map((f) => runOf(f, date)).sort((a, b) => a.departEpoch - b.departEpoch);
  const recs = await departures(runs);
  return { departures: runs.map((r) => {
    const d = recs.get(keyOf(r.f.number, date));
    return { number: r.f.number, date, from: r.f.from, to: r.f.to, departEpoch: r.departEpoch, arriveEpoch: r.arriveEpoch, zone: r.from.timeZone, cabins: r.f.cabins.map((c) => ({ cabin: c.cabin, seats: c.seats, ...taken(d, c.cabin, now) })), bookings: Object.keys(d?.orders ?? {}).length, update: d?.update ?? blankUpdate(r.f, date), times: d?.times ?? {}, cancelled: d?.cancelled ?? null, position: d?.position ? { lat: d.position.lat, lon: d.position.lon, at: d.position.at } : null };
  }) };
}
