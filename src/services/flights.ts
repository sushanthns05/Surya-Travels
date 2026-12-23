import { adminApi, customerApi, paymentApi, publicApi } from "@/services/api";
import type { AircraftPosition, AirlineRef, Airport, FlightBookingInput, FlightBookingView, FlightConfig, FlightOffer, FlightSearch, Freshness, OtherDates, TrackedFlight } from "@shared/flights";

let config: { at: number; key: string; value: Promise<FlightConfig> } | null = null;
/** What is set up. Asked again after a minute, and when somebody else signs in (staff also get the setup steps). */
export function getFlightConfig(who = ""): Promise<FlightConfig> {
  if (!config || config.key !== who || Date.now() - config.at > 60_000) {
    const value = publicApi<FlightConfig>("flightConfig");
    const mine = { at: Date.now(), key: who, value };
    value.catch(() => { if (config === mine) config = null; });
    config = mine;
  }
  return config.value;
}

const airports = new Map<string, Airport>();
const keep = (list: Airport[]) => (list.forEach((a) => airports.set(a.iata, a)), list);
export const knownAirport = (code: string) => airports.get(code);
export const findAirports = async (q: string) => keep((await publicApi<{ airports: Airport[] }>("searchAirports", { q })).airports);
export async function loadAirports(codes: string[]): Promise<Airport[]> {
  const missing = [...new Set(codes)].filter((c) => /^[A-Z0-9]{3,4}$/.test(c) && !airports.has(c));
  if (missing.length) keep((await publicApi<{ airports: Airport[] }>("getAirports", { codes: missing.slice(0, 20) })).airports);
  return codes.map((c) => airports.get(c)).filter((a): a is Airport => !!a);
}

export interface SearchAnswer { offers: FlightOffer[]; searchedAt: number; source: string; testMode: boolean; onlySurya: boolean; otherDates?: OtherDates[] }
export const searchFlights = (q: FlightSearch) => publicApi<SearchAnswer>("searchFlights", q);
export const getOffer = (offerId: string) => publicApi<{ offer: FlightOffer; now: number }>("getFlightOffer", { offerId });

export interface LiveAnswer { fetchedAt: number; stale: boolean; source: string; now: number; onlySurya?: boolean }
export interface FlightDetail extends LiveAnswer { flight: TrackedFlight; freshness: Freshness | null; track: AircraftPosition[]; route: { name: string; lat: number; lon: number }[] }
export const trackByNumber = (flight: string) => publicApi<LiveAnswer & { flights: TrackedFlight[] }>("trackFlight", { flight });
export const trackDetail = (id: string) => publicApi<FlightDetail>("trackFlightDetail", { id });
export const inAir = (q: { airline?: string; airport?: string; box?: number[] }) => publicApi<LiveAnswer & { flights: TrackedFlight[]; more: boolean }>("flightsInAir", q);
export const getBoard = (airport: string, kind: "departures" | "arrivals", airline?: string) => publicApi<LiveAnswer & { airport: Airport; flights: TrackedFlight[] }>("flightBoard", { airport, kind, ...(airline ? { airline } : {}) });
export const onRoute = (from: string, to: string) => publicApi<LiveAnswer & { flights: TrackedFlight[] }>("flightsOnRoute", { from, to });
export const getAircraftType = (code: string) => publicApi<{ type: { manufacturer: string | null; model: string | null } | null }>("aircraftType", { code });

export interface ReferenceInfo { airports: number; airlines: number; countries: number; updatedAt: number; sources: string[] }
export const listAirports = (q: { country?: string; text?: string; page: number }) => publicApi<{ total: number; airports: Airport[]; info: ReferenceInfo; countries: { code: string; name: string }[] }>("listAirports", q);
export const listAirlines = (text: string) => publicApi<{ airlines: AirlineRef[]; info: ReferenceInfo }>("listAirlines", { text });

export const createFlightBooking = (i: FlightBookingInput) => customerApi<{ id: string; reference: string }>("createFlightBooking", i);
export const myFlights = () => customerApi<{ now: number; bookings: FlightBookingView[] }>("listFlightBookings");
export const getFlightBooking = (id: string) => customerApi<{ booking: FlightBookingView; now: number }>("getFlightBooking", { id });
export const quoteCancel = (id: string) => customerApi<{ quoteId: string; refundPaise: number; paidPaise: number }>("quoteFlightCancellation", { id });
export const cancelFlight = (id: string, quoteId: string) => customerApi<{ status: string }>("cancelFlightBooking", { id, quoteId });

export interface Traveller { id: string; title: "mr" | "ms" | "mrs" | "miss"; givenName: string; familyName: string; bornOn: string; gender: "m" | "f"; nationality: string; passport: { masked: string; issuingCountry: string; expiresOn: string } | null }
export const listTravellers = () => customerApi<{ travellers: Traveller[] }>("listFlightTravellers");
export const saveTraveller = (t: Omit<Traveller, "id" | "passport"> & { id?: string; passport?: { number: string; issuingCountry: string; expiresOn: string } | null }) => customerApi<{ id: string }>("saveFlightTraveller", t);
export const deleteTraveller = (id: string) => customerApi<{ ok: boolean }>("deleteFlightTraveller", { id });

export type FlightPayOrder = { id: string; reference: string; amountPaise: number; expiresAt: number; demo: boolean } & (
  | { mode: "upi"; configured: boolean; upiId: string | null; payeeName: string; upiUri: string }
  | { mode: "razorpay"; orderId: string; keyId: string; prefill: { email: string; contact: string } }
);
export const payOrder = (id: string) => paymentApi<FlightPayOrder>("createFlightPaymentOrder", { id });
export const verifyPay = (i: { id: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string }) => paymentApi<{ status: string }>("verifyFlightPayment", i);
export const submitUtr = (id: string, utr: string) => paymentApi<{ status: string }>("submitFlightUpi", { id, utr });
export const testPay = (id: string, outcome: "success" | "failure") => paymentApi<{ status: string }>("completeFlightTestPayment", { id, outcome });
export const aviation = <T,>(op: string, data?: unknown) => adminApi<T>(op, data);

// ───────────── the search in the address bar, so that it can be shared and reloaded ─────────────
export function searchToParams(q: FlightSearch): URLSearchParams {
  const p = new URLSearchParams({ f: q.slices.map((s) => `${s.from}-${s.to}-${s.date}`).join("_"), a: String(q.adults) });
  if (q.childAges.length) p.set("c", q.childAges.join("."));
  if (q.infants) p.set("i", String(q.infants));
  if (q.cabin !== "economy") p.set("cabin", q.cabin);
  if (q.maxStops !== undefined) p.set("stops", String(q.maxStops));
  return p;
}
/** The raw search from an address; the caller checks it with flightSearchSchema. */
export function paramsToSearch(p: URLSearchParams): unknown {
  return {
    slices: (p.get("f") ?? "").split("_").filter(Boolean).map((s) => ({ from: s.slice(0, 3), to: s.slice(4, 7), date: s.slice(8) })),
    adults: Number(p.get("a") ?? 1),
    childAges: (p.get("c") ?? "").split(".").filter(Boolean).map(Number),
    infants: Number(p.get("i") ?? 0),
    cabin: p.get("cabin") ?? "economy",
    ...(p.has("stops") ? { maxStops: Number(p.get("stops")) } : {}),
  };
}
const RECENT = "surya-flight-searches";
export function recentSearches(): FlightSearch[] {
  try {
    return (JSON.parse(localStorage.getItem(RECENT) ?? "[]") as FlightSearch[]).filter((q) => Array.isArray(q.slices) && q.slices.length).slice(0, 4);
  } catch {
    return [];
  }
}
export function rememberSearch(q: FlightSearch): void {
  try {
    const key = (x: FlightSearch) => x.slices.map((s) => s.from + s.to).join();
    localStorage.setItem(RECENT, JSON.stringify([q, ...recentSearches().filter((x) => key(x) !== key(q))].slice(0, 4)));
  } catch {
    // Private windows may refuse; recent searches are then not kept.
  }
}
