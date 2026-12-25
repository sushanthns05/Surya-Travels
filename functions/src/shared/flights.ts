/**
 * Flights: types, input rules and pure helpers used by the server and the website, for Surya Airlines (suryaFlights.ts)
 * and for other airlines alike. Nothing in here makes up a flight, a price or a position: these only describe and sort what a provider returned.
 */
import { z } from "zod";
import { insuranceChoiceSchema, type BookingInsurance } from "./insurance";

export const CABINS = ["economy", "premium_economy", "business", "first"] as const;
export type Cabin = (typeof CABINS)[number];
export const CABIN_LABELS: Record<Cabin, string> = { economy: "Economy", premium_economy: "Premium Economy", business: "Business", first: "First" };
export type PaxType = "adult" | "child" | "infant";
export const MAX_FLIGHT_PASSENGERS = 9;

export interface Airport {
  iata: string;
  icao: string | null;
  name: string;
  city: string;
  countryCode: string;
  country: string;
  lat: number;
  lon: number;
  elevationFt: number | null;
  timeZone: string;
  size: "large" | "medium" | "small";
}
export interface AirlineRef {
  iata: string;
  icao: string | null;
  name: string;
  countryCode: string | null;
}

// ───────────── Offers ─────────────
export interface Price {
  amount: string;
  currency: string;
}
export interface OfferPoint {
  iata: string;
  name: string;
  city: string;
  countryCode: string | null;
  terminal: string | null;
}
export interface OfferCarrier {
  iata: string | null;
  name: string;
  logo: string | null;
}
export interface OfferSegment {
  id: string;
  from: OfferPoint;
  to: OfferPoint;
  /** Local airport time without an offset, as airlines print it. */
  departLocal: string;
  arriveLocal: string;
  departEpoch: number;
  arriveEpoch: number;
  durationMin: number;
  marketing: OfferCarrier;
  operating: OfferCarrier;
  flightNumber: string;
  aircraft: string | null;
  cabin: string | null;
  checkedBags: number | null;
  cabinBags: number | null;
}
export interface OfferSlice {
  id: string;
  from: OfferPoint;
  to: OfferPoint;
  durationMin: number;
  fareBrand: string | null;
  segments: OfferSegment[];
}
/** `allowed: null` means the airline did not say. */
export interface OfferCondition {
  allowed: boolean | null;
  penalty: Price | null;
}
export interface OfferService {
  id: string;
  type: string;
  label: string;
  price: Price;
  pricePaise: number | null;
  maxQuantity: number;
  passengerIds: string[];
  segmentIds: string[];
}
export interface InrPrice {
  totalPaise: number;
  /** The provider's fare without and with its taxes; null when the airline gives only a total. */
  basePaise: number | null;
  taxPaise: number | null;
  serviceFeePaise: number;
  rate: number;
  rateSetAt: number | null;
}
export interface FlightOffer {
  id: string;
  provider: string;
  live: boolean;
  expiresAt: number;
  owner: OfferCarrier;
  slices: OfferSlice[];
  total: Price;
  base: Price | null;
  tax: Price | null;
  /** Null until an administrator has set the exchange rate for this currency: the offer cannot be sold until then. */
  inr: InrPrice | null;
  refund: OfferCondition;
  /** Full refund for this many hours after booking, whatever the refund rule. Only on fares that promise it. */
  freeCancelHours?: number;
  change: OfferCondition;
  requiresInstantPayment: boolean;
  documentsRequired: boolean;
  documentTypes: string[];
  passengers: { id: string; type: PaxType; age: number | null }[];
  services: OfferService[];
}

export const stopsOf = (s: OfferSlice) => s.segments.length - 1;
export const maxStops = (o: FlightOffer) => Math.max(...o.slices.map(stopsOf));
export const offerDuration = (o: FlightOffer) => o.slices.reduce((n, s) => n + s.durationMin, 0);
export const offerDeparture = (o: FlightOffer) => o.slices[0]!.segments[0]!.departEpoch;
export const offerArrival = (o: FlightOffer) => o.slices[0]!.segments[o.slices[0]!.segments.length - 1]!.arriveEpoch;
export const offerAmount = (o: FlightOffer) => o.inr?.totalPaise ?? Math.round(Number(o.total.amount) * 100);
/** Waiting time between two flights of one journey. */
export const layovers = (s: OfferSlice) => s.segments.slice(1).map((seg, i) => ({ at: seg.from, minutes: Math.round((seg.departEpoch - s.segments[i]!.arriveEpoch) / 60_000), changeAirport: seg.from.iata !== s.segments[i]!.to.iata }));
export const localHour = (local: string) => Number(local.slice(11, 13));
/** A trip is international when any airport is in another country. Unknown countries count as international. */
export function isInternational(o: Pick<FlightOffer, "slices">): boolean {
  const codes = o.slices.flatMap((s) => s.segments.flatMap((g) => [g.from.countryCode, g.to.countryCode]));
  return codes.some((c) => !c || c !== codes[0]);
}

export const FLIGHT_SORTS = ["best", "cheapest", "fastest", "departure", "arrival"] as const;
export type FlightSort = (typeof FLIGHT_SORTS)[number];
export type DayPart = "early" | "morning" | "afternoon" | "evening";
export const DAY_PARTS: { key: DayPart; from: number; to: number }[] = [
  { key: "early", from: 0, to: 6 },
  { key: "morning", from: 6, to: 12 },
  { key: "afternoon", from: 12, to: 18 },
  { key: "evening", from: 18, to: 24 },
];
export interface FlightFilters {
  airlines: string[];
  maxPrice: number | null;
  stops: number[];
  depart: DayPart[];
  arrive: DayPart[];
  maxDurationMin: number | null;
  cabins: string[];
  refundableOnly: boolean;
}
export const NO_FLIGHT_FILTERS: FlightFilters = { airlines: [], maxPrice: null, stops: [], depart: [], arrive: [], maxDurationMin: null, cabins: [], refundableOnly: false };

const inParts = (local: string, parts: DayPart[]) => !parts.length || DAY_PARTS.some((p) => parts.includes(p.key) && localHour(local) >= p.from && localHour(local) < p.to);
export function filterOffers(offers: FlightOffer[], f: FlightFilters): FlightOffer[] {
  return offers.filter((o) => {
    const first = o.slices[0]!;
    const codes = o.slices.flatMap((s) => s.segments.map((g) => g.marketing.iata));
    return (
      (!f.airlines.length || codes.some((c) => c && f.airlines.includes(c))) &&
      (f.maxPrice === null || offerAmount(o) <= f.maxPrice) &&
      (!f.stops.length || f.stops.includes(Math.min(2, maxStops(o)))) &&
      inParts(first.segments[0]!.departLocal, f.depart) &&
      inParts(first.segments[first.segments.length - 1]!.arriveLocal, f.arrive) &&
      (f.maxDurationMin === null || o.slices.every((s) => s.durationMin <= f.maxDurationMin!)) &&
      (!f.cabins.length || o.slices.some((s) => s.segments.some((g) => g.cabin && f.cabins.includes(g.cabin)))) &&
      (!f.refundableOnly || o.refund.allowed === true)
    );
  });
}
export function sortOffers(offers: FlightOffer[], by: FlightSort): FlightOffer[] {
  const list = [...offers];
  const price = (a: FlightOffer, b: FlightOffer) => offerAmount(a) - offerAmount(b);
  if (by === "cheapest") return list.sort(price);
  if (by === "fastest") return list.sort((a, b) => offerDuration(a) - offerDuration(b) || price(a, b));
  if (by === "departure") return list.sort((a, b) => offerDeparture(a) - offerDeparture(b) || price(a, b));
  if (by === "arrival") return list.sort((a, b) => offerArrival(a) - offerArrival(b) || price(a, b));
  // Best: price and time against the lowest of each, with a small cost for every stop.
  const low = Math.min(...list.map(offerAmount)) || 1;
  const fast = Math.min(...list.map(offerDuration)) || 1;
  const score = (o: FlightOffer) => offerAmount(o) / low + 0.6 * (offerDuration(o) / fast) + 0.15 * o.slices.reduce((n, s) => n + stopsOf(s), 0);
  return list.sort((a, b) => score(a) - score(b));
}

// ───────────── Search input ─────────────
const iata = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Choose an airport from the list");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date").refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "Choose a date");
export const flightSearchSchema = z
  .object({
    slices: z.array(z.object({ from: iata, to: iata, date: isoDate })).min(1).max(6),
    adults: z.number().int().min(1).max(9),
    childAges: z.array(z.number().int().min(2).max(11)).max(8).default([]),
    infants: z.number().int().min(0).max(4).default(0),
    cabin: z.enum(CABINS).default("economy"),
    maxStops: z.number().int().min(0).max(2).optional(),
  })
  .superRefine((v, ctx) => {
    v.slices.forEach((s, i) => {
      if (s.from === s.to) ctx.addIssue({ code: "custom", path: ["slices", i, "to"], message: "Origin and destination must be different" });
      if (i && s.date < v.slices[i - 1]!.date) ctx.addIssue({ code: "custom", path: ["slices", i, "date"], message: "Each flight must be on or after the one before it" });
    });
    if (v.infants > v.adults) ctx.addIssue({ code: "custom", path: ["infants"], message: "Each infant needs an adult to travel with" });
    if (v.adults + v.childAges.length + v.infants > MAX_FLIGHT_PASSENGERS) ctx.addIssue({ code: "custom", path: ["adults"], message: "You can book up to 9 passengers together" });
  });
export type FlightSearch = z.infer<typeof flightSearchSchema>;
/** Dates near the one asked for that do have a flight, for one journey of a search. */
export interface OtherDates { slice: number; dates: { date: string; fromPaise: number }[] }

// ───────────── Passengers ─────────────
const travelName = z.string().trim().min(1, "Enter the name as in the travel document").max(20, "Use at most 20 letters").regex(/^[A-Za-z][A-Za-z' -]*$/, "Use English letters only, as in the travel document");
const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Choose a country");
export const passportSchema = z.object({
  number: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{5,15}$/, "Enter the passport number"),
  issuingCountry: country,
  expiresOn: isoDate,
});
export const flightPassengerSchema = z.object({
  /** The passenger's id inside the offer. */
  offerPassengerId: z.string().min(3).max(80),
  title: z.enum(["mr", "ms", "mrs", "miss"], { errorMap: () => ({ message: "Choose a title" }) }),
  givenName: travelName,
  familyName: travelName,
  bornOn: isoDate,
  gender: z.enum(["m", "f"], { errorMap: () => ({ message: "Choose the gender shown in the travel document" }) }),
  nationality: country,
  passport: passportSchema.nullish(),
  /** Use the passport kept with this saved traveller, so its number never has to come back to the browser. */
  travellerId: z.string().regex(/^[A-Za-z0-9_-]{6,64}$/).nullish(),
});
export type FlightPassengerInput = z.infer<typeof flightPassengerSchema>;
export const flightContactSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(254),
  phone: z.string().trim().regex(/^\+[1-9]\d{7,14}$/, "Enter the mobile number with its country code, such as +919876543210"),
});
export const flightBookingSchema = z.object({
  offerId: z.string().regex(/^[A-Za-z0-9_-]{6,160}$/),
  passengers: z.array(flightPassengerSchema).min(1).max(MAX_FLIGHT_PASSENGERS),
  contact: flightContactSchema,
  services: z.array(z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{6,80}$/), quantity: z.number().int().min(1).max(9) })).max(30).default([]),
  /** The total the customer saw and agreed to. */
  acceptedTotalPaise: z.number().int().positive(),
  insurance: insuranceChoiceSchema.optional().nullable(),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{12,64}$/),
  emailUpdates: z.boolean().default(true),
});
export type FlightBookingInput = z.infer<typeof flightBookingSchema>;

/** Completed years on a date. */
export function ageOn(bornOn: string, date: string): number {
  const [by, bm, bd] = bornOn.split("-").map(Number) as [number, number, number];
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}
/** Problems with the passengers for this trip, by field ("0.bornOn"). Empty when all is well. */
export function passengerProblems(offer: Pick<FlightOffer, "slices" | "passengers" | "documentsRequired">, passengers: FlightPassengerInput[], today: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lastSlice = offer.slices[offer.slices.length - 1]!;
  const lastDay = lastSlice.segments[lastSlice.segments.length - 1]!.arriveLocal.slice(0, 10);
  const firstDay = offer.slices[0]!.segments[0]!.departLocal.slice(0, 10);
  const names = new Set<string>();
  const used = new Set<string>();
  passengers.forEach((p, i) => {
    const slot = offer.passengers.find((x) => x.id === p.offerPassengerId);
    if (!slot || used.has(p.offerPassengerId)) {
      out[`${i}._form`] = "These passengers do not match the fare. Please search again.";
      return;
    }
    used.add(p.offerPassengerId);
    if (p.bornOn > today) out[`${i}.bornOn`] = "Date of birth cannot be in the future";
    else if (slot.type === "adult" && ageOn(p.bornOn, firstDay) < 12) out[`${i}.bornOn`] = "Adults must be 12 or older on the day of travel";
    else if (slot.type === "child" && (ageOn(p.bornOn, firstDay) < 2 || ageOn(p.bornOn, lastDay) > 11)) out[`${i}.bornOn`] = "Children must be 2 to 11 for the whole trip";
    else if (slot.type === "infant" && ageOn(p.bornOn, lastDay) >= 2) out[`${i}.bornOn`] = "Infants must be under 2 for the whole trip";
    if (offer.documentsRequired && !p.passport && !p.travellerId) out[`${i}.passport`] = "A passport is needed for this trip";
    if (p.passport && p.passport.expiresOn < lastDay) out[`${i}.passport.expiresOn`] = "The passport expires before the trip ends";
    const name = `${p.givenName} ${p.familyName}`.toLowerCase();
    if (names.has(name)) out[`${i}.givenName`] = "Two passengers have the same name";
    names.add(name);
  });
  if (passengers.length !== offer.passengers.length) out._form = "These passengers do not match the fare. Please search again.";
  return out;
}

// ───────────── Bookings ─────────────
/**
 * CONFIRMED is set only from an order read back from the airline provider. A paid booking waits in PAYMENT_RECEIVED or
 * ORDERING, and in NEEDS_REVIEW when the provider's answer was lost.
 */
export type FlightBookingStatus = "AWAITING_PAYMENT" | "PAYMENT_REVIEW" | "PAYMENT_RECEIVED" | "ORDERING" | "NEEDS_REVIEW" | "CONFIRMED" | "FAILED" | "CANCELLED" | "EXPIRED";
export const FLIGHT_STATUS_LABELS: Record<FlightBookingStatus, string> = {
  AWAITING_PAYMENT: "Awaiting payment",
  PAYMENT_REVIEW: "Checking your payment",
  PAYMENT_RECEIVED: "Paid, booking with the airline",
  ORDERING: "Paid, booking with the airline",
  NEEDS_REVIEW: "Paid, waiting for the airline",
  CONFIRMED: "Confirmed by the airline",
  FAILED: "Not booked",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};
export interface FlightBookingView {
  id: string;
  reference: string;
  status: FlightBookingStatus;
  paymentStatus: string;
  provider: string;
  offer: FlightOffer;
  passengers: { name: string; type: PaxType; title: string; document: string | null; ticketNumber: string | null }[];
  contact: { email: string; phone: string };
  services: { label: string; quantity: number; pricePaise: number }[];
  insurance: BookingInsurance | null;
  fare: { totalPaise: number; basePaise: number | null; taxPaise: number | null; serviceFeePaise: number; servicesPaise: number; insurancePaise: number };
  expiresAt: number;
  createdAt: number;
  /** The airline's own booking reference, exactly as the provider returned it. */
  airlinePnr: string | null;
  ticketed: boolean;
  confirmedAt: number | null;
  /** Until this moment a cancellation is refunded in full; null when there is no such promise. */
  freeCancelUntil: number | null;
  failureReason: string | null;
  refund: { refundId: string; amountPaise: number; status: string } | null;
  paymentNote: string | null;
  scheduleChange: string | null;
  emailUpdates: boolean;
}

// ───────────── Tracking ─────────────
export type FlightState = "SCHEDULED" | "DEPARTED" | "EN_ROUTE" | "LANDED" | "ARRIVED" | "CANCELLED" | "DIVERTED" | "UNKNOWN";
export interface FlightTimes {
  scheduled: number | null;
  estimated: number | null;
  actual: number | null;
}
export interface TrackedAirport {
  iata: string | null;
  icao: string | null;
  name: string | null;
  city: string | null;
  timeZone: string | null;
  lat: number | null;
  lon: number | null;
  terminal: string | null;
  gate: string | null;
}
export interface AircraftPosition {
  lat: number;
  lon: number;
  altitudeFt: number | null;
  groundspeedKt: number | null;
  heading: number | null;
  verticalSpeedFpm: number | null;
  trend: "climbing" | "descending" | "level" | null;
  at: number;
  /** false when the provider worked the position out instead of receiving it from the aircraft. */
  measured: boolean;
}
export interface TrackedFlight {
  id: string;
  ident: string;
  flightNumber: string;
  airline: { iata: string | null; icao: string | null; name: string | null };
  registration: string | null;
  aircraftType: string | null;
  origin: TrackedAirport;
  destination: TrackedAirport;
  gateOut: FlightTimes;
  takeOff: FlightTimes;
  landing: FlightTimes;
  gateIn: FlightTimes;
  departureDelayMin: number | null;
  arrivalDelayMin: number | null;
  state: FlightState;
  statusText: string;
  progressPercent: number | null;
  baggageClaim: string | null;
  position: AircraftPosition | null;
}
export type Freshness = "LIVE" | "RECENT" | "OLD" | "ESTIMATED";
export const LIVE_SECONDS = 180;
/** Only a position received from the aircraft in the last three minutes may be called live. */
export function freshness(p: Pick<AircraftPosition, "at" | "measured">, now: number): Freshness {
  if (!p.measured) return "ESTIMATED";
  const age = (now - p.at) / 1000;
  return age <= LIVE_SECONDS ? "LIVE" : age <= 900 ? "RECENT" : "OLD";
}
/** "ai 101" → { airline: "AI", number: "101" }; null when it is not a flight number. */
export function parseFlightNumber(text: string): { airline: string; number: string } | null {
  const t = text.toUpperCase().replace(/[\s-]/g, "");
  const own = /^SURYA0*([1-9]\d{0,3})$/.exec(t);
  if (own) return { airline: "SURYA", number: own[1]! };
  const m = /^([A-Z]{3}|[A-Z][A-Z0-9]|[0-9][A-Z])0*([1-9]\d{0,3}[A-Z]?)$/.exec(t);
  return m ? { airline: m[1]!, number: m[2]! } : null;
}
export const minutesText = (min: number) => `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, "0")}m`;

// ───────────── What is set up ─────────────
export interface FlightConfig {
  booking: { provider: string | null; ready: boolean; canBook: boolean; reason: string | null; testMode: boolean; onlySurya: boolean };
  /** `onlySurya`: only Surya's own flights can be shown, because no outside source is connected. */
  tracking: { provider: string | null; ready: boolean; reason: string | null; onlySurya: boolean };
  map: { provider: "openfreemap" | "mapbox"; style: string; mapboxToken: string | null };
  /** Setup steps, sent to staff only. */
  setup: { feature: string; steps: string[] }[];
}
