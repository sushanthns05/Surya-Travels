/**
 * Surya Airlines as a flight supplier. It answers the same questions as an outside airline, from Surya's own timetable
 * and seat counts, so its bookings go through the same payment and confirmation steps. The order record (suryaOrders)
 * and the seats are written in one transaction, so a seat is never sold twice.
 */
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../../lib/firebase";
import { randomCode } from "../../lib/ids";
import { demoPaymentsEnabled } from "../../lib/settings";
import { addDays, todayIST } from "../../shared";
import { isInternational, type Cabin, type FlightOffer, type FlightSearch, type OfferPoint, type OfferSlice, type OtherDates, type Price } from "../../shared/flights";
import { FREE_CANCEL_HOURS, hasFreeCancel, SURYA_AIRLINE, suryaFlightName, type SuryaFlight } from "../../shared/suryaFlights";
import { ProviderError, type Cancellation, type FlightBookingProvider, type OrderRequest, type ProviderOrder } from "../booking/provider";
import { best, canChange, trips } from "./connect";
import { departures, departuresCol, emptyDeparture, keyOf, runOf, runsOn, suryaFlights, taken, type Departure, type Run } from "./timetable";

export const SURYA_ID = "surya";
/** Sales close this long before departure. */
const CLOSE_MS = 60 * 60_000;
const MAX_OFFERS = 60;
const LOGO = "/favicon.svg";
const inr = (paise: number): Price => ({ amount: (paise / 100).toFixed(2), currency: "INR" });
const refuse = (message: string, code: string): never => { throw new ProviderError(message, code, false); };
const LETTER: Record<Cabin, string> = { economy: "e", premium_economy: "p", business: "b", first: "f" };
const CABIN = Object.fromEntries(Object.entries(LETTER).map(([k, v]) => [v, k])) as Record<string, Cabin>;

export interface SuryaOrder {
  bookingId: string;
  pnr: string;
  live: boolean;
  legs: { key: string; number: string; date: string; cabin: Cabin; departEpoch: number }[];
  seats: number;
  passengers: { id: string; givenName: string; familyName: string }[];
  total: Price;
  metadata: Record<string, string>;
  /** The refund rule at the time of booking: per seat, and the hours before the first flight. */
  refund: { allowed: boolean; feePaise: number; untilHours: number };
  /** Until this moment cancelling is free, whatever the rule above says. */
  freeCancelUntil: number | null;
  cancelledAt: number | null;
  quote?: { id: string; refundPaise: number; expiresAt: number } | null;
  createdAtMs: number;
}
export const ordersCol = () => db().collection("suryaOrders");

/** One flight of a trip. `joins` marks a flight the traveller changes to on the way, on the same ticket. */
interface Leg { number: string; date: string; cabin: Cabin; joins?: boolean }
/** Flights on one ticket. The seats of all of them are written in one transaction. */
const MAX_LEGS = 8;
interface Party { adults: number; childAges: number[]; infants: number }
/** The offer id says what was chosen; every price and seat is read again from the timetable each time it is used. */
export const offerId = (legs: Leg[], p: Party) => `sa_${legs.map((l) => `${l.joins ? "C" : ""}${l.number}-${l.date.replace(/-/g, "")}${LETTER[l.cabin]}`).join("-")}_${p.adults}-${p.childAges.map((a) => String(a).padStart(2, "0")).join("")}-${p.infants}`;
export function readOfferId(id: string): { legs: Leg[]; party: Party } | null {
  const m = /^sa_([1-9]\d{0,3}-\d{8}[epbf](?:-C?[1-9]\d{0,3}-\d{8}[epbf]){0,7})_([1-9])-((?:\d\d){0,8})-([0-4])$/.exec(id);
  if (!m) return null;
  return {
    legs: [...m[1]!.matchAll(/(C?)(\d{1,4})-(\d{4})(\d\d)(\d\d)([epbf])/g)].map((x) => ({ number: x[2]!, date: `${x[3]}-${x[4]}-${x[5]}`, cabin: CABIN[x[6]!]!, ...(x[1] ? { joins: true } : {}) })),
    party: { adults: Number(m[2]), childAges: (m[3]!.match(/\d\d/g) ?? []).map(Number), infants: Number(m[4]) },
  };
}

const point = (a: Run["from"], terminal: string): OfferPoint => ({ iata: a.iata, name: a.name, city: a.city, countryCode: a.countryCode, terminal: terminal || null });
function segment(r: Run, cabin: Cabin) {
  const c = r.f.cabins.find((x) => x.cabin === cabin)!;
  const carrier = { ...SURYA_AIRLINE, logo: LOGO };
  return { id: keyOf(r.f.number, r.date), from: point(r.from, r.f.fromTerminal), to: point(r.to, r.f.toTerminal), departLocal: r.departLocal, arriveLocal: r.arriveLocal, departEpoch: r.departEpoch, arriveEpoch: r.arriveEpoch, durationMin: Math.round((r.arriveEpoch - r.departEpoch) / 60_000), marketing: carrier, operating: carrier, flightNumber: suryaFlightName(r.f.number), aircraft: r.f.aircraft || null, cabin, checkedBags: c.checkedBags, cabinBags: c.cabinBags };
}
interface Part { run: Run; cabin: Cabin }
function slice(parts: Part[]): OfferSlice {
  const segments = parts.map((p) => segment(p.run, p.cabin));
  const [first, last] = [segments[0]!, segments[segments.length - 1]!];
  return { id: segments.map((g) => g.id).join("-"), from: first.from, to: last.to, durationMin: Math.round((last.arriveEpoch - first.departEpoch) / 60_000), fareBrand: null, segments };
}
/** Flights in the order they are flown, grouped into the journeys the customer asked for. */
const journeys = <T,>(items: T[], legs: { joins?: boolean }[]): T[][] => items.reduce<T[][]>((out, x, i) => { if (legs[i]!.joins) out[out.length - 1]!.push(x); else out.push([x]); return out; }, []);

function build(trip: Part[][], p: Party, now: number): FlightOffer {
  const seats = p.adults + p.childAges.length;
  const runs = trip.flat().map((x) => x.run);
  const picks = trip.flat().map((x) => x.run.f.cabins.find((c) => c.cabin === x.cabin)!);
  const base = picks.reduce((n, c) => n + c.farePaise * seats + c.infantPaise * p.infants, 0);
  const tax = picks.reduce((n, c) => n + c.taxPaise * seats, 0);
  const slices = trip.map(slice);
  const rule = strictest(trip.map((t) => t.map((x) => x.run.f)));
  const abroad = isInternational({ slices });
  return {
    id: offerId(trip.flatMap((t) => t.map((x, i) => ({ number: x.run.f.number, date: x.run.date, cabin: x.cabin, joins: i > 0 }))), p),
    provider: SURYA_ID,
    live: !demoPaymentsEnabled(),
    expiresAt: Math.min(now + 30 * 60_000, runs[0]!.departEpoch - CLOSE_MS),
    owner: { ...SURYA_AIRLINE, logo: LOGO },
    slices,
    total: inr(base + tax),
    base: inr(base),
    tax: inr(tax),
    inr: null,
    refund: { allowed: rule.allowed, penalty: rule.allowed ? inr(rule.feePaise * seats) : null },
    ...(hasFreeCancel(now, runs[0]!.date, abroad) ? { freeCancelHours: FREE_CANCEL_HOURS } : {}),
    change: { allowed: false, penalty: null },
    requiresInstantPayment: true,
    documentsRequired: abroad,
    documentTypes: abroad ? ["passport"] : [],
    passengers: [
      ...Array.from({ length: p.adults }, (_, i) => ({ id: `adult_${i + 1}`, type: "adult" as const, age: null })),
      ...p.childAges.map((age, i) => ({ id: `child_${i + 1}`, type: "child" as const, age })),
      ...Array.from({ length: p.infants }, (_, i) => ({ id: `infant_${i + 1}`, type: "infant" as const, age: null })),
    ],
    services: [],
  };
}
/** Refundable only if every flight is, with the longest notice. A journey with a change costs one fee, the highest of its flights. */
const strictest = (trip: SuryaFlight[][]) => ({ allowed: trip.flat().every((f) => f.refund.allowed), feePaise: trip.reduce((n, t) => n + Math.max(...t.map((f) => f.refund.feePaise)), 0), untilHours: Math.max(...trip.flat().map((f) => f.refund.untilHours)) });
const free = (r: Run, cabin: Cabin, d: Departure | undefined, now: number, mine?: string) => {
  const t = taken(d, cabin, now, mine);
  return (r.f.cabins.find((c) => c.cabin === cabin)?.seats ?? 0) - t.sold - t.held;
};

/** The runs an offer names, if they are all still sold; for a paid order it is enough that they still run and have not left. */
async function runsFor(id: string, now: number, fresh = false, paid = false): Promise<{ runs: Run[]; legs: Leg[]; party: Party }> {
  const o = readOfferId(id) ?? refuse("This fare is no longer available. Please search again.", "offer_not_found");
  const all = await suryaFlights(fresh);
  const runs = o.legs.map((l) => {
    const f = all.find((x) => x.number === l.number);
    if (!f || (!f.onSale && !paid) || !runsOn(f, l.date) || !f.cabins.some((c) => c.cabin === l.cabin)) return refuse("This fare is no longer available. Please search again.", "not_on_sale");
    return runOf(f, l.date);
  });
  if (runs[0]!.departEpoch - (paid ? 0 : CLOSE_MS) <= now || runs.some((r, i) => i > 0 && r.departEpoch <= runs[i - 1]!.arriveEpoch)) refuse("This flight has closed for booking. Please search again.", "closed");
  // The times may have changed since the search: a change of flights must still be possible.
  if (runs.some((r, i) => o.legs[i]!.joins && !canChange(runs[i - 1]!, r))) refuse("This fare is no longer available. Please search again.", "no_connection");
  return { runs, legs: o.legs, party: o.party };
}
const key = (l: Leg) => keyOf(l.number, l.date);

/** On the way to a long flight a cabin may be missing: that part is then flown in economy. */
const cabinOf = (f: SuryaFlight, wanted: Cabin): Cabin | null => (f.cabins.some((c) => c.cabin === wanted) ? wanted : f.cabins.some((c) => c.cabin === "economy") ? "economy" : null);
const parts = (trip: Run[], wanted: Cabin): Part[] => trip.map((run) => ({ run, cabin: cabinOf(run.f, wanted)! }));

/** For each journey, the trips that can be booked now by everyone in the party. */
async function openTrips(q: FlightSearch, slices: FlightSearch["slices"], now: number): Promise<Run[][][]> {
  const need = q.adults + q.childAges.length;
  const flights = (await suryaFlights()).filter((f) => f.onSale && cabinOf(f, q.cabin));
  const found = slices.map((s) => trips(flights, s.from, s.to, s.date, Math.min(2, q.maxStops ?? 2)).filter((t) => t[0]!.departEpoch - CLOSE_MS > now + 5 * 60_000 && t.some((r) => cabinOf(r.f, q.cabin) === q.cabin)));
  const runs = [...new Map(found.flat(2).map((r) => [keyOf(r.f.number, r.date), r])).values()];
  const recs = await departures(runs);
  const open = new Set(runs.filter((r) => { const d = recs.get(keyOf(r.f.number, r.date)); return !d?.cancelled && free(r, cabinOf(r.f, q.cabin)!, d, now) >= need; }).map((r) => keyOf(r.f.number, r.date)));
  return found.map((l) => {
    const can = l.filter((t) => t.every((r) => open.has(keyOf(r.f.number, r.date))));
    const direct = can.filter((t) => t.length === 1);
    return direct.length ? direct : best(can, 12);
  });
}

const DAYS_BEFORE = 10, DAYS_AFTER = 45, DATES_SHOWN = 6;
/** For each journey without a flight that day: the nearest dates that have one with seats, and the lowest fare for the party. */
export async function otherDates(q: FlightSearch, now: number): Promise<OtherDates[]> {
  const none = (await openTrips(q, q.slices, now)).flatMap((l, i) => (l.length ? [] : [i]));
  return (await Promise.all(none.map(async (i) => {
    const s = q.slices[i]!;
    // A later journey cannot start before the one in front of it.
    const first = [addDays(s.date, -DAYS_BEFORE), addDays(todayIST(now), -1), q.slices[i - 1]?.date ?? ""].sort().pop()!;
    const days = Array.from({ length: DAYS_BEFORE + DAYS_AFTER + 1 }, (_, n) => addDays(s.date, n - DAYS_BEFORE)).filter((d) => d >= first && d !== s.date);
    const far = (d: string) => Math.abs(Date.parse(d) - Date.parse(s.date));
    const dates = (await openTrips(q, days.map((date) => ({ ...s, date })), now))
      .flatMap((l, n) => (l.length ? [{ date: days[n]!, fromPaise: Math.min(...l.map((t) => Math.round(Number(build([parts(t, q.cabin)], q, now).total.amount) * 100))) }] : []))
      .sort((a, b) => far(a.date) - far(b.date) || b.date.localeCompare(a.date)).slice(0, DATES_SHOWN).sort((a, b) => a.date.localeCompare(b.date));
    return { slice: i, dates };
  }))).filter((x) => x.dates.length);
}

export const suryaProvider = (): FlightBookingProvider => ({
  id: SURYA_ID,
  live: !demoPaymentsEnabled(),
  async search(q: FlightSearch) {
    const now = Date.now();
    const choices = await openTrips(q, q.slices, now);
    if (choices.some((l) => !l.length)) return [];
    let whole: Run[][][] = [[]];
    for (const l of choices) whole = whole.flatMap((t) => l.filter((x) => !t.length || x[0]!.departEpoch > t[t.length - 1]!.at(-1)!.arriveEpoch).map((x) => [...t, x])).slice(0, MAX_OFFERS);
    return whole.filter((t) => t.flat().length <= MAX_LEGS).map((t) => build(t.map((l) => parts(l, q.cabin)), q, now));
  },
  async getOffer(id) {
    const now = Date.now();
    const { runs, legs, party } = await runsFor(id, now);
    const recs = await departures(runs);
    if (runs.some((r) => recs.get(keyOf(r.f.number, r.date))?.cancelled)) refuse("This flight is cancelled. Please search again.", "cancelled");
    return build(journeys(runs.map((run, i) => ({ run, cabin: legs[i]!.cabin })), legs), party, now);
  },
  async hold(bookingId, id, until) {
    const now = Date.now();
    const { runs, legs, party } = await runsFor(id, now, true);
    const seats = party.adults + party.childAges.length;
    await db().runTransaction(async (tx) => {
      const refs = legs.map((l) => departuresCol().doc(key(l)));
      const docs = (await Promise.all(refs.map((r) => tx.get(r)))).map((s, i) => (s.exists ? (s.data() as unknown as Departure) : emptyDeparture(legs[i]!.number, legs[i]!.date)));
      docs.forEach((d, i) => {
        if (d.cancelled) refuse("This flight is cancelled. Please search again.", "cancelled");
        if (free(runs[i]!, legs[i]!.cabin, d, now, bookingId) < seats) refuse("There are not enough seats left on this flight. Please choose another.", "sold_out");
      });
      docs.forEach((d, i) => tx.set(refs[i]!, { ...d, holds: { ...live(d.holds, now), [bookingId]: { cabin: legs[i]!.cabin, seats, until } } }));
    });
  },
  async release(bookingId, id) {
    const o = readOfferId(id);
    if (!o) return;
    await db().runTransaction(async (tx) => {
      const refs = o.legs.map((l) => departuresCol().doc(key(l)));
      const docs = await Promise.all(refs.map((r) => tx.get(r)));
      docs.forEach((s, i) => {
        const d = s.data() as unknown as Departure | undefined;
        if (!d?.holds[bookingId]) return;
        const { [bookingId]: _gone, ...holds } = d.holds;
        tx.set(refs[i]!, { ...d, holds });
      });
    });
  },
  async createOrder(r: OrderRequest) {
    const now = Date.now();
    const bookingId = r.metadata.surya_booking!;
    const { runs, legs, party } = await runsFor(r.offerId, now, true, true);
    const seats = party.adults + party.childAges.length;
    const orderId = `srf_${bookingId}`;
    // What was promised when the customer booked holds, even if a payment checked by hand came days later.
    const bookedAt = Number(r.metadata.surya_booked_at) || now;
    const abroad = runs.some((x) => x.from.countryCode !== x.to.countryCode);
    const made = await db().runTransaction(async (tx) => {
      const refs = legs.map((l) => departuresCol().doc(key(l)));
      const [old, ...snaps] = await Promise.all([tx.get(ordersCol().doc(orderId)), ...refs.map((x) => tx.get(x))]);
      if (old!.exists) return old!.data() as unknown as SuryaOrder;
      const docs = snaps.map((s, i) => (s.exists ? (s.data() as unknown as Departure) : emptyDeparture(legs[i]!.number, legs[i]!.date)));
      docs.forEach((d, i) => {
        if (d.cancelled) refuse("This flight is cancelled.", "cancelled");
        // Seats held for this booking are its own; if the hold has lapsed there must still be room.
        if (free(runs[i]!, legs[i]!.cabin, d, now, bookingId) < seats) refuse("The seats were sold before the payment arrived.", "sold_out");
      });
      const order: SuryaOrder = { bookingId, pnr: randomCode(6), live: !demoPaymentsEnabled(), legs: legs.map((l, i) => ({ number: l.number, date: l.date, cabin: l.cabin, key: key(l), departEpoch: runs[i]!.departEpoch })), seats, passengers: r.passengers.map((p) => ({ id: p.id, givenName: p.givenName, familyName: p.familyName })), total: r.total, metadata: r.metadata, refund: strictest(journeys(runs.map((x) => x.f), legs)), freeCancelUntil: hasFreeCancel(bookedAt, runs[0]!.date, abroad) ? now + FREE_CANCEL_HOURS * 3600_000 : null, cancelledAt: null, createdAtMs: now };
      docs.forEach((d, i) => {
        const { [bookingId]: _mine, ...holds } = live(d.holds, now);
        tx.set(refs[i]!, { ...d, holds, orders: { ...d.orders, [orderId]: { cabin: legs[i]!.cabin, seats } } });
      });
      tx.set(ordersCol().doc(orderId), { ...order, createdAt: FieldValue.serverTimestamp() });
      return order;
    });
    return asOrder(orderId, made);
  },
  async getOrder(id) {
    return asOrder(id, await loadOrder(id));
  },
  async findOrder(bookingId) {
    const s = await ordersCol().doc(`srf_${bookingId}`).get();
    return s.exists ? asOrder(s.id, s.data() as unknown as SuryaOrder) : null;
  },
  async quoteCancellation(orderId): Promise<Cancellation> {
    const o = await loadOrder(orderId);
    const now = Date.now();
    if (o.cancelledAt) return refuse("This booking is already cancelled.", "cancelled");
    if (o.legs[0]!.departEpoch <= now) return refuse("This trip has already started.", "started");
    const inTime = o.legs[0]!.departEpoch - now >= o.refund.untilHours * 3600_000;
    const paidPaise = Math.round(Number(o.total.amount) * 100);
    const free = !!o.freeCancelUntil && now < o.freeCancelUntil;
    const refundPaise = free ? paidPaise : o.refund.allowed && inTime ? Math.max(0, paidPaise - o.refund.feePaise * o.seats) : 0;
    const quote = { id: `saq_${randomCode(12)}`, refundPaise, expiresAt: now + 15 * 60_000 };
    await ordersCol().doc(orderId).update({ quote, quoteId: quote.id });
    return { id: quote.id, orderId, refund: inr(refundPaise), expiresAt: quote.expiresAt, confirmedAt: null };
  },
  async confirmCancellation(id): Promise<Cancellation> {
    const found = (await ordersCol().where("quoteId", "==", id).limit(1).get()).docs[0] ?? refuse("This refund quote has expired. Please check the refund again.", "quote_not_found");
    const now = Date.now();
    const quote = (found.data() as unknown as SuryaOrder).quote!;
    if (quote.id !== id || quote.expiresAt <= now) return refuse("This refund quote has expired. Please check the refund again.", "quote_expired");
    const done = await cancelOrder(found.id, now);
    return { id, orderId: found.id, refund: inr(quote.refundPaise), expiresAt: quote.expiresAt, confirmedAt: done };
  },
});

const live = (holds: Departure["holds"], now: number) => Object.fromEntries(Object.entries(holds).filter(([, h]) => h.until > now));
async function loadOrder(id: string): Promise<SuryaOrder> {
  const s = await ordersCol().doc(id).get();
  return s.exists ? (s.data() as unknown as SuryaOrder) : refuse("This order was not found.", "order_not_found");
}
/** Cancels an order and gives its seats back, once. */
export async function cancelOrder(id: string, now: number): Promise<number> {
  return db().runTransaction(async (tx) => {
    const o = (await tx.get(ordersCol().doc(id))).data() as unknown as SuryaOrder;
    if (o.cancelledAt) return o.cancelledAt;
    const refs = o.legs.map((l) => departuresCol().doc(l.key));
    const docs = await Promise.all(refs.map((r) => tx.get(r)));
    docs.forEach((s, i) => {
      const d = s.data() as unknown as Departure;
      const { [id]: _gone, ...orders } = d.orders;
      tx.set(refs[i]!, { ...d, orders });
    });
    tx.update(ordersCol().doc(id), { cancelledAt: now });
    return now;
  });
}
export function asOrder(id: string, o: SuryaOrder): ProviderOrder {
  return {
    id,
    live: o.live,
    bookingReference: o.pnr,
    cancelledAt: o.cancelledAt,
    freeCancelUntil: o.freeCancelUntil ?? null,
    metadata: o.metadata,
    // Surya's own ticket numbers. They are not the 13-digit numbers of airlines in the IATA ticketing system.
    tickets: o.passengers.map((p, i) => ({ number: `SURYA-${o.pnr}-${i + 1}`, passengerIds: [p.id] })),
    passengers: o.passengers,
    total: o.total,
    scheduleChange: false,
    slices: [],
  };
}
