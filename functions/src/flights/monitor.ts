/** Watches booked flights on the day of travel and tells passengers what the tracking provider reports. */
import { db } from "../lib/firebase";
import type { TrackedFlight } from "../shared/flights";
import type { FlightBookingDoc } from "./bookings";
import { notifyFlight, type FlightNews } from "./notify";
import { aeroKey } from "./settings";
import { epochToLocal } from "./time";
import { flightsByNumber } from "./tracking/service";

export interface Told { checkedAt: number; delay?: number; gate?: string; state?: string; boarding?: boolean }
const MIN = 60_000;
/** How long to wait before looking again: more often as departure comes near. */
export const nextCheckMs = (toDeparture: number) => (toDeparture > 6 * 60 * MIN ? 60 * MIN : toDeparture > 2 * 60 * MIN ? 15 * MIN : 5 * MIN);

export function changes(f: TrackedFlight, was: Partial<Told>): { news: FlightNews; text: string }[] {
  const out: { news: FlightNews; text: string }[] = [];
  const name = `${f.flightNumber} from ${f.origin.city ?? f.origin.iata} to ${f.destination.city ?? f.destination.iata}`;
  const at = (t: number | null) => (t && f.origin.timeZone ? epochToLocal(t, f.origin.timeZone).slice(11) : null);
  if (f.state === "CANCELLED") return was.state === "CANCELLED" ? [] : [{ news: "airlineCancelled", text: `${name} has been cancelled by the airline. Contact the airline or us about your options.` }];
  const gone = ["DEPARTED", "EN_ROUTE", "LANDED", "ARRIVED"].includes(f.state);
  if (!gone) {
    const delay = f.departureDelayMin ?? 0;
    if (Math.abs(delay - (was.delay ?? 0)) >= 15) out.push({ news: "delay", text: delay >= 15 ? `${name} is about ${delay} minutes late.${at(f.gateOut.estimated) ? ` New departure time: ${at(f.gateOut.estimated)} (airport time).` : ""} Times can change again, so stay near the airport's screens.` : `${name} is expected on time again.` });
    if (f.origin.gate && f.origin.gate !== was.gate) out.push({ news: "gate", text: `${name} leaves from gate ${f.origin.gate}${f.origin.terminal ? `, terminal ${f.origin.terminal}` : ""}. Check the airport's screens, as gates change.` });
    if (/boarding/i.test(f.statusText) && !was.boarding) out.push({ news: "boarding", text: `${name} is boarding.` });
  } else if (!was.state || was.state === "SCHEDULED") {
    if (f.state === "DEPARTED" || f.state === "EN_ROUTE") out.push({ news: "departed", text: `${name} has departed.` });
  }
  if ((f.state === "LANDED" || f.state === "ARRIVED") && was.state !== "LANDED" && was.state !== "ARRIVED") out.push({ news: "landed", text: `${name} has landed.${f.baggageClaim ? ` Baggage belt: ${f.baggageClaim}.` : ""}` });
  return out;
}

export async function watchFlights(now = Date.now()): Promise<{ flightsWatched: number }> {
  let flightsWatched = 0;
  const snap = await db().collection("flightBookings").where("status", "==", "CONFIRMED").get();
  for (const d of snap.docs) {
    const b = d.data() as unknown as FlightBookingDoc;
    const own = b.provider === "surya";
    if (!own && !aeroKey()) continue;
    for (const g of b.offer.slices.flatMap((s) => s.segments)) {
      if (g.departEpoch - now > 24 * 60 * MIN || now - g.arriveEpoch > 6 * 60 * MIN) continue;
      const was = ((b.told ?? {}) as Record<string, Told>)[g.id];
      if ((was && !own && now - was.checkedAt < nextCheckMs(g.departEpoch - now) - MIN) || was?.state === "CANCELLED" || was?.state === "ARRIVED") continue;
      try {
        const { flights } = await flightsByNumber(g.flightNumber, now);
        const f = flights.find((x) => x.origin.iata === g.from.iata && Math.abs((x.gateOut.scheduled ?? x.takeOff.scheduled ?? 0) - g.departEpoch) < 3 * 60 * MIN);
        if (!f) continue;
        flightsWatched++;
        const news = changes(f, was ?? {});
        // Written before sending, so that nobody is told twice.
        const told: Told = { checkedAt: now, delay: news.some((n) => n.news === "delay") ? (f.departureDelayMin ?? 0) : (was?.delay ?? 0), state: f.state, boarding: was?.boarding || news.some((n) => n.news === "boarding"), ...(f.origin.gate ? { gate: f.origin.gate } : {}) };
        await d.ref.set({ told: { [g.id]: told } }, { merge: true });
        for (const n of news) await notifyFlight(d.id, n.news, n.text);
      } catch (e) {
        console.warn("[flights] not watched:", (e as Error).message);
      }
    }
  }
  return { flightsWatched };
}
