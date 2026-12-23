/**
 * Surya Airlines as a flight supplier. It answers the same questions as an outside airline, from Surya's own timetable
 * and seat counts, so its bookings go through the same payment and confirmation steps. The order record (suryaOrders)
 * and the seats are written in one transaction, so a seat is never sold twice.
 */
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../../lib/firebase";
import { randomCode } from "../../lib/ids";
import { demoPaymentsEnabled } from "../../lib/settings";
import { isInternational, type Cabin, type FlightOffer, type FlightSearch, type OfferPoint, type OfferSlice, type Price } from "../../shared/flights";
import { FREE_CANCEL_HOURS, hasFreeCancel, SURYA_AIRLINE, suryaFlightName, type SuryaFlight } from "../../shared/suryaFlights";
import { ProviderError, type Cancellation, type FlightBookingProvider, type OrderRequest, type ProviderOrder } from "../booking/provider";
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

interface Leg { number: string; date: string; cabin: Cabin }
interface Party { adults: number; childAges: number[]; infants: number }
/** The offer id says what was chosen; every price and seat is read again from the timetable each time it is used. */
export const offerId = (legs: Leg[], p: Party) => `sa_${legs.map((l) => `${l.number}-${l.date.replace(/-/g, "")}${LETTER[l.cabin]}`).join("-")}_${p.adults}-${p.childAges.map((a) => String(a).padStart(2, "0")).join("")}-${p.infants}`;
export function readOfferId(id: string): { legs: Leg[]; party: Party } | null {
  const m = /^sa_((?:[1-9]\d{0,3}-\d{8}[epbf]-?){1,6})_([1-9])-((?:\d\d){0,8})-([0-4])$/.exec(id);
  if (!m) return null;
  return {
    legs: [...m[1]!.matchAll(/(\d{1,4})-(\d{4})(\d\d)(\d\d)([epbf])/g)].map((x) => ({ number: x[1]!, date: `${x[2]}-${x[3]}-${x[4]}`, cabin: CABIN[x[5]!]! })),
    party: { adults: Number(m[2]), childAges: (m[3]!.match(/\d\d/g) ?? []).map(Number), infants: Number(m[4]) },
  };
}

const point = (a: Run["from"], terminal: string): OfferPoint => ({ iata: a.iata, name: a.name, city: a.city, countryCode: a.countryCode, terminal: terminal || null });
function slice(r: Run, cabin: Cabin): OfferSlice {
  const c = r.f.cabins.find((x) => x.cabin === cabin)!;
  const [from, to] = [point(r.from, r.f.fromTerminal), point(r.to, r.f.toTerminal)];
  const durationMin = Math.round((r.arriveEpoch - r.departEpoch) / 60_000);
  const carrier = { ...SURYA_AIRLINE, logo: LOGO };
  const id = keyOf(r.f.number, r.date);
  return { id, from, to, durationMin, fareBrand: null, segments: [{ id, from, to, departLocal: r.departLocal, arriveLocal: r.arriveLocal, departEpoch: r.departEpoch, arriveEpoch: r.arriveEpoch, durationMin, marketing: carrier, operating: carrier, flightNumber: suryaFlightName(r.f.number), aircraft: r.f.aircraft || null, cabin, checkedBags: c.checkedBags, cabinBags: c.cabinBags }] };
}
function build(runs: Run[], cabins: Cabin[], p: Party, now: number): FlightOffer {
  const seats = p.adults + p.childAges.length;
  const picks = runs.map((r, i) => r.f.cabins.find((c) => c.cabin === cabins[i])!);
  const base = picks.reduce((n, c) => n + c.farePaise * seats + c.infantPaise * p.infants, 0);
  const tax = picks.reduce((n, c) => n + c.taxPaise * seats, 0);
  const slices = runs.map((r, i) => slice(r, cabins[i]!));
  const rule = strictest(runs.map((r) => r.f));
  const abroad = isInternational({ slices });
  return {
    id: offerId(runs.map((r, i) => ({ number: r.f.number, date: r.date, cabin: cabins[i]! })), p),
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
/** For a trip on several flights: refundable only if each one is, with all their fees and the longest notice. */
const strictest = (fs: SuryaFlight[]) => ({ allowed: fs.every((f) => f.refund.allowed), feePaise: fs.reduce((n, f) => n + f.refund.feePaise, 0), untilHours: Math.max(...fs.map((f) => f.refund.untilHours)) });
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
  return { runs, legs: o.legs, party: o.party };
}
const key = (l: Leg) => keyOf(l.number, l.date);

export const suryaProvider = (): FlightBookingProvider => ({
  id: SURYA_ID,
  live: !demoPaymentsEnabled(),
  async search(q: FlightSearch) {
    const now = Date.now();
    const need = q.adults + q.childAges.length;
    const onSale = (await suryaFlights()).filter((f) => f.onSale);
    const byLeg = q.slices.map((s) => onSale.filter((f) => f.from === s.from && f.to === s.to && runsOn(f, s.date) && f.cabins.some((c) => c.cabin === q.cabin)).map((f) => runOf(f, s.date)));
    if (byLeg.some((l) => !l.length)) return [];
    const recs = await departures(byLeg.flat());
    const open = byLeg.map((l) => l.filter((r) => { const d = recs.get(keyOf(r.f.number, r.date)); return r.departEpoch - CLOSE_MS > now + 5 * 60_000 && !d?.cancelled && free(r, q.cabin, d, now) >= need; }));
    let trips: Run[][] = [[]];
    for (const l of open) trips = trips.flatMap((t) => l.filter((r) => !t.length || r.departEpoch > t[t.length - 1]!.arriveEpoch).map((r) => [...t, r])).slice(0, MAX_OFFERS);
    return trips.map((t) => build(t, t.map(() => q.cabin), q, now));
  },
  async getOffer(id) {
    const now = Date.now();
    const { runs, legs, party } = await runsFor(id, now);
    const recs = await departures(runs);
    if (runs.some((r) => recs.get(keyOf(r.f.number, r.date))?.cancelled)) refuse("This flight is cancelled. Please search again.", "cancelled");
    return build(runs, legs.map((l) => l.cabin), party, now);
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
      const order: SuryaOrder = { bookingId, pnr: randomCode(6), live: !demoPaymentsEnabled(), legs: legs.map((l, i) => ({ ...l, key: key(l), departEpoch: runs[i]!.departEpoch })), seats, passengers: r.passengers.map((p) => ({ id: p.id, givenName: p.givenName, familyName: p.familyName })), total: r.total, metadata: r.metadata, refund: strictest(runs.map((x) => x.f)), freeCancelUntil: hasFreeCancel(bookedAt, runs[0]!.date, abroad) ? now + FREE_CANCEL_HOURS * 3600_000 : null, cancelledAt: null, createdAtMs: now };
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
