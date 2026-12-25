/**
 * Flight bookings (flightBookings), kept apart from trains and buses: a seat belongs to Surya Airlines or to another airline.
 *
 *   AWAITING_PAYMENT → PAYMENT_REVIEW (UPI) → PAYMENT_RECEIVED → ORDERING → CONFIRMED
 *
 * CONFIRMED is written in one place only, applyOrder(), from an order read from the supplier. If the supplier's answer
 * is lost the booking waits in NEEDS_REVIEW and is looked up; it is never ordered a second time. When it is certain
 * that nothing was booked, the payment is refunded.
 */
import { FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import type { CallContext } from "../lib/context";
import { writeAuditAsync } from "../lib/audit";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { idempotentId, randomCode } from "../lib/ids";
import { demoPaymentsEnabled } from "../lib/settings";
import { chooseInsurance } from "../insurance/service";
import { insurableFlyers, todayIST, formatINR, type BookingInsurance } from "../shared";
import { passengerProblems, type FlightBookingInput, type FlightBookingStatus, type FlightBookingView, type FlightOffer, type FlightPassengerInput, type FlightSearch, type PaxType, type Price } from "../shared/flights";
import { ProviderError, type OrderPassenger, type ProviderOrder } from "./booking/provider";
import { notifyFlight } from "./notify";
import { ask, inRupees, providerById, providerOfOffer } from "./search";
import { flightSettings } from "./settings";
import { travellerPassport } from "./travellers";
import { maskDocument, seal, unseal, vaultReady } from "./vault";

const col = () => db().collection("flightBookings");
const vault = () => db().collection("flightVault");
const PAY_WINDOW_MS = 20 * 60_000;

export interface FlightBookingDoc {
  reference: string;
  uid: string;
  status: FlightBookingStatus;
  paymentStatus: "PENDING" | "AWAITING_VERIFICATION" | "PAID" | "FAILED" | "REFUND_PENDING" | "REFUNDED" | "PARTIALLY_REFUNDED";
  provider: string;
  providerLive: boolean;
  offer: FlightOffer;
  passengers: { offerPassengerId: string; type: PaxType; title: string; name: string; familyName: string; document: string | null; ticketNumber?: string | null }[];
  contact: { email: string; phone: string };
  services: { id: string; label: string; quantity: number; pricePaise: number; price: Price }[];
  fare: { totalPaise: number; basePaise: number | null; taxPaise: number | null; serviceFeePaise: number; servicesPaise: number; insurancePaise?: number; rate: number };
  insurance?: BookingInsurance | null;
  expiresAt: number;
  departEpoch: number;
  arriveEpoch: number;
  createdAtMs: number;
  emailUpdates: boolean;
  razorpayOrderId?: string;
  upiUtr?: string;
  payment?: { provider: string; orderId: string | null; paymentId: string; paidAt: number; amountPaise: number } | null;
  orderAttempt?: { at: number; offerId: string } | null;
  order?: { id: string; airlinePnr: string; ticketed: boolean; live: boolean; syncedAt: number; freeCancelUntil?: number | null } | null;
  confirmedAt?: number | null;
  failureReason?: string | null;
  refund?: { refundId: string; amountPaise: number; status: string } | null;
  cancelQuote?: { id: string; refundPaise: number; expiresAt: number | null } | null;
  /** Written before the airline is asked to cancel, so that a lost answer still ends in the refund that was agreed. */
  cancelRequest?: { at: number; refundPaise: number } | null;
  scheduleChange?: string | null;
  lastPaymentError?: string | null;
  review?: { code: string; requestId: string | null; at: number } | null;
  /** Last news passengers were told (see monitor.ts). */
  told?: Record<string, unknown>;
}

const stamp = () => ({ updatedAt: FieldValue.serverTimestamp() });
export const flightRef = (id: string) => col().doc(id);
export async function loadFlight(id: string): Promise<FlightBookingDoc> {
  const s = await col().doc(id).get();
  return s.exists ? (s.data() as unknown as FlightBookingDoc) : fail("not-found", "Booking not found.");
}
/** Someone else's booking gets the same answer as one that does not exist. */
export async function ownFlight(ctx: CallContext, id: string): Promise<FlightBookingDoc> {
  const b = await loadFlight(id);
  return b.uid === ctx.uid ? b : fail("not-found", "Booking not found.");
}

export function view(id: string, b: FlightBookingDoc): FlightBookingView {
  return {
    id,
    reference: b.reference,
    status: b.status,
    paymentStatus: b.paymentStatus,
    provider: b.provider,
    offer: b.offer,
    passengers: b.passengers.map((p) => ({ name: p.name, type: p.type, title: p.title, document: p.document, ticketNumber: b.status === "CONFIRMED" ? (p.ticketNumber ?? null) : null })),
    contact: b.contact,
    services: b.services.map((s) => ({ label: s.label, quantity: s.quantity, pricePaise: s.pricePaise })),
    fare: { totalPaise: b.fare.totalPaise, basePaise: b.fare.basePaise, taxPaise: b.fare.taxPaise, serviceFeePaise: b.fare.serviceFeePaise, servicesPaise: b.fare.servicesPaise, insurancePaise: b.fare.insurancePaise ?? 0 },
    insurance: b.insurance ?? null,
    expiresAt: b.expiresAt,
    createdAt: b.createdAtMs,
    airlinePnr: b.order?.airlinePnr ?? null,
    ticketed: b.status === "CONFIRMED" && b.order?.ticketed === true,
    confirmedAt: b.confirmedAt ?? null,
    freeCancelUntil: b.status === "CONFIRMED" ? (b.order?.freeCancelUntil ?? null) : null,
    failureReason: b.failureReason ?? null,
    refund: b.refund ?? null,
    paymentNote: b.lastPaymentError ?? null,
    scheduleChange: b.scheduleChange ?? null,
    emailUpdates: b.emailUpdates,
  };
}

// ───────────── creating ─────────────
export async function createFlightBooking(ctx: CallContext, input: FlightBookingInput): Promise<{ id: string; reference: string }> {
  const id = idempotentId("flight", ctx.uid!, input.idempotencyKey);
  const existing = await col().doc(id).get();
  if (existing.exists) return { id, reference: (existing.data() as unknown as FlightBookingDoc).reference };

  const p = providerOfOffer({ role: null }, input.offerId);
  const settings = await flightSettings(true);
  if (!settings.salesEnabled) fail("failed-precondition", "Flight booking has not opened yet. You can compare flights now.");
  if (!vaultReady()) fail("failed-precondition", "Secure passenger storage is not configured yet, so flights cannot be booked.");
  if (p.live === demoPaymentsEnabled()) fail("failed-precondition", "Flights cannot be booked while the airline connection is in test mode.");

  const raw = await ask(p.getOffer(input.offerId));
  if (raw.expiresAt <= ctx.now + 60_000) fail("failed-precondition", "This fare has expired. Please search again.");
  const offer = inRupees(raw, settings, ctx.now);
  const inr = offer.inr ?? fail("failed-precondition", "Prices in rupees are not set up for this airline yet, so it cannot be booked.");

  // Passports kept with saved travellers are read here, on the server.
  const passengers: FlightPassengerInput[] = await Promise.all(input.passengers.map(async (x) => (x.passport || !x.travellerId ? x : { ...x, passport: await travellerPassport(ctx, x.travellerId) })));
  const problems = passengerProblems(offer, passengers.map((x) => ({ ...x, travellerId: null })), todayIST(ctx.now));
  if (Object.keys(problems).length) fail("invalid-argument", Object.values(problems)[0]!, { fields: Object.fromEntries(Object.entries(problems).map(([k, v]) => [k.startsWith("_") ? k : `passengers.${k}`, v])) });

  const services = input.services.map((s) => {
    const o = offer.services.find((x) => x.id === s.id);
    if (!o || o.pricePaise === null || s.quantity > o.maxQuantity) return fail("failed-precondition", "An extra you chose is no longer available. Please choose again.");
    return { id: o.id, label: o.label, quantity: s.quantity, pricePaise: o.pricePaise * s.quantity, price: { amount: (Number(o.price.amount) * s.quantity).toFixed(2), currency: o.price.currency } };
  });
  if (new Set(input.services.map((s) => s.id)).size !== input.services.length || services.some((s) => s.price.currency !== offer.total.currency)) fail("failed-precondition", "An extra you chose is no longer available. Please choose again.");
  const servicesPaise = services.reduce((n, s) => n + s.pricePaise, 0);
  const insurance = await chooseInsurance("flight", input.insurance, insurableFlyers(passengers.map((x) => offer.passengers.find((o) => o.id === x.offerPassengerId)!)), offer.slices.length);
  const insurancePaise = insurance?.totalPaise ?? 0;
  const totalPaise = inr.totalPaise + servicesPaise + insurancePaise;
  if (totalPaise !== input.acceptedTotalPaise) fail("aborted", `The price is now ${formatINR(totalPaise)}. Please check it before you pay.`, { totalPaise });

  const segs = offer.slices.flatMap((s) => s.segments);
  const reference = `STF-${randomCode(8)}`;
  const doc: FlightBookingDoc = {
    reference,
    uid: ctx.uid!,
    status: "AWAITING_PAYMENT",
    paymentStatus: "PENDING",
    provider: p.id,
    providerLive: p.live,
    offer,
    passengers: passengers.map((x) => ({ offerPassengerId: x.offerPassengerId, type: offer.passengers.find((o) => o.id === x.offerPassengerId)!.type, title: x.title, name: `${x.givenName} ${x.familyName}`, familyName: x.familyName, document: x.passport ? maskDocument(x.passport.number) : null })),
    contact: input.contact,
    services,
    fare: { totalPaise, basePaise: inr.basePaise, taxPaise: inr.taxPaise, serviceFeePaise: inr.serviceFeePaise, servicesPaise, insurancePaise, rate: inr.rate },
    insurance,
    expiresAt: Math.min(offer.expiresAt - 60_000, ctx.now + PAY_WINDOW_MS),
    departEpoch: segs[0]!.departEpoch,
    arriveEpoch: segs[segs.length - 1]!.arriveEpoch,
    createdAtMs: ctx.now,
    emailUpdates: input.emailUpdates,
  };
  // Surya's own seats are kept from now until a little after the time to pay is over.
  if (p.hold) await ask(p.hold(id, offer.id, doc.expiresAt + 10 * 60_000));
  const sealed = seal(passengers.map(({ travellerId: _t, ...x }) => x), `booking:${id}`);
  await db().runTransaction(async (tx) => {
    if ((await tx.get(col().doc(id))).exists) return;
    tx.set(vault().doc(id), { uid: ctx.uid, kind: "booking", sealed, createdAt: FieldValue.serverTimestamp() });
    tx.set(col().doc(id), { ...doc, createdAt: FieldValue.serverTimestamp(), ...stamp() });
  });
  return { id, reference: (await loadFlight(id)).reference };
}

export async function listFlights(ctx: CallContext) {
  const s = await col().where("uid", "==", ctx.uid).get();
  return { now: ctx.now, bookings: s.docs.map((d) => view(d.id, d.data() as unknown as FlightBookingDoc)).sort((a, b) => b.createdAt - a.createdAt) };
}

// ───────────── payment received → airline order ─────────────
export interface FlightPayment {
  provider: "demo" | "razorpay" | "upi_direct";
  orderId: string | null;
  paymentId: string;
  amountPaise: number;
  method?: string | null;
}
type Db = FirebaseFirestore.Transaction;
function openRefund(tx: Db, id: string, b: FlightBookingDoc, pay: { provider: string; paymentId: string }, amountPaise: number, reason: string): string {
  const ref = db().collection("refunds").doc();
  tx.set(ref, { mode: "flight", bookingId: id, reference: b.reference, uid: b.uid, amountPaise, status: "PENDING", reason, provider: pay.provider, paymentId: pay.paymentId, isDemo: pay.provider === "demo", createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
  return ref.id;
}

/** Records a verified payment once, whatever sends it (checkout, webhook or approval), then places the airline order. */
export async function recordFlightPayment(id: string, pay: FlightPayment, now = Date.now()): Promise<{ status: FlightBookingStatus }> {
  // A UPI payment already has its record, from when the customer sent the reference.
  const payRef = db().collection("payments").doc(pay.provider === "upi_direct" ? pay.paymentId : `${pay.provider}_${pay.paymentId}`);
  const out = await db().runTransaction(async (tx) => {
    const [bs, ps] = await Promise.all([tx.get(col().doc(id)), tx.get(payRef)]);
    if (!bs.exists) return fail("not-found", "Booking not found.");
    const b = bs.data() as unknown as FlightBookingDoc;
    if (ps.exists && ps.data()!.status !== "AWAITING_VERIFICATION") return { b, go: false, news: null };
    const record = { mode: "flight", bookingId: id, reference: b.reference, uid: b.uid, provider: pay.provider, orderId: pay.orderId, paymentId: pay.paymentId, amountPaise: pay.amountPaise, method: pay.method ?? null, currency: "INR", isDemo: pay.provider === "demo", signatureVerified: pay.provider === "razorpay", createdAt: FieldValue.serverTimestamp() };
    if (b.payment || b.status === "CANCELLED") {
      const refundId = openRefund(tx, id, b, pay, pay.amountPaise, "DUPLICATE_PAYMENT");
      tx.set(payRef, { ...record, status: "CAPTURED_DUPLICATE", refundId }, { merge: true });
      return { b, go: false, news: null };
    }
    const payment = { provider: pay.provider, orderId: pay.orderId, paymentId: pay.paymentId, paidAt: now, amountPaise: pay.amountPaise };
    if (pay.amountPaise !== b.fare.totalPaise) {
      const refundId = openRefund(tx, id, b, pay, pay.amountPaise, "AMOUNT_MISMATCH");
      tx.set(payRef, { ...record, status: "CAPTURED_MISMATCH", refundId }, { merge: true });
      tx.update(col().doc(id), { status: "FAILED", paymentStatus: "REFUND_PENDING", payment, refund: { refundId, amountPaise: pay.amountPaise, status: "PENDING" }, failureReason: "The amount paid did not match the fare. A full refund has been opened.", ...stamp() });
      return { b, go: false, news: "failed" as const };
    }
    tx.set(payRef, { ...record, status: "CAPTURED" }, { merge: true });
    tx.update(col().doc(id), { status: "PAYMENT_RECEIVED", paymentStatus: "PAID", payment, lastPaymentError: null, ...stamp() });
    return { b, go: true, news: "paid" as const };
  });
  if (out.news === "failed") await notifyFlight(id, "failed");
  if (out.news === "paid") await notifyFlight(id, "paid");
  return out.go ? placeOrder(id, now) : { status: (await loadFlight(id)).status };
}

/** Only when it is certain that the airline has no booking. */
async function failAndRefund(id: string, reason: string, code: string, from: FlightBookingStatus[]): Promise<{ status: FlightBookingStatus }> {
  const changed = await db().runTransaction(async (tx) => {
    const b = (await tx.get(col().doc(id))).data() as unknown as FlightBookingDoc;
    if (!from.includes(b.status) || b.order || b.refund) return false;
    const refundId = openRefund(tx, id, b, b.payment!, b.payment!.amountPaise, code);
    tx.update(col().doc(id), { status: "FAILED", paymentStatus: "REFUND_PENDING", failureReason: reason, refund: { refundId, amountPaise: b.payment!.amountPaise, status: "PENDING" }, ...stamp() });
    return true;
  });
  if (changed) await notifyFlight(id, "failed");
  return { status: (await loadFlight(id)).status };
}

/** The same flights in the same cabin and fare brand, for no more than the customer paid. */
export function sameFlights(a: FlightOffer, b: FlightOffer): boolean {
  const key = (o: FlightOffer) => o.slices.map((s) => `${s.fareBrand}|${s.segments.map((g) => `${g.flightNumber}@${g.departLocal}/${g.cabin}/${g.checkedBags}`).join("+")}`).join("//");
  return key(a) === key(b) && a.total.currency === b.total.currency && Number(b.total.amount) <= Number(a.total.amount) && b.passengers.length === a.passengers.length && (a.refund.allowed !== true || b.refund.allowed === true);
}
const searchOf = (o: FlightOffer): FlightSearch => ({
  slices: o.slices.map((s) => ({ from: s.from.iata, to: s.to.iata, date: s.segments[0]!.departLocal.slice(0, 10) })),
  adults: o.passengers.filter((p) => p.type === "adult").length,
  childAges: o.passengers.filter((p) => p.type === "child").map((p) => p.age ?? 11),
  infants: o.passengers.filter((p) => p.type === "infant").length,
  cabin: (o.slices[0]!.segments[0]!.cabin ?? "economy") as FlightSearch["cabin"],
  maxStops: Math.min(2, Math.max(...o.slices.map((s) => s.segments.length - 1))),
});

/** Places the airline order for a paid booking. Claims the booking first, so it runs once however often it is called. */
export async function placeOrder(id: string, now = Date.now()): Promise<{ status: FlightBookingStatus }> {
  const claimed = await db().runTransaction(async (tx) => {
    const b = (await tx.get(col().doc(id))).data() as unknown as FlightBookingDoc | undefined;
    if (!b || b.status !== "PAYMENT_RECEIVED" || b.orderAttempt || b.order) return null;
    tx.update(col().doc(id), { status: "ORDERING", orderAttempt: { at: now, offerId: b.offer.id }, ...stamp() });
    return b;
  });
  if (!claimed) return { status: (await loadFlight(id)).status };
  const b = claimed;
  const stop = (reason: string, code: string) => failAndRefund(id, reason, code, ["ORDERING"]);
  const p = providerById(b.provider);
  if (!p || p.id !== b.provider) return stop("The airline connection is not available. A full refund has been opened.", "PROVIDER_NOT_AVAILABLE");
  // A test payment must never buy a real ticket, and real money must never buy a practice one.
  if (p.live !== b.providerLive || p.live === (b.payment!.provider === "demo")) return stop("The payment and the airline connection do not match. A full refund has been opened.", "MODE_MISMATCH");

  let offer: FlightOffer | null;
  let request;
  try {
    // Surya's own fare was fixed when the seats were kept; an outside airline's has to be read again.
    offer = p.hold ? b.offer : await p.getOffer(b.offer.id).catch((e) => { if (e instanceof ProviderError) return null; throw e; });
    if (!p.hold && offer && (offer.expiresAt <= Date.now() + 5_000 || !sameFlights(b.offer, offer))) offer = null;
    // Paid late (UPI payments are checked by hand): look for exactly the same flights at the same price or less.
    if (!offer && !b.services.length) offer = (await p.search(searchOf(b.offer))).find((o) => o.expiresAt > Date.now() + 60_000 && sameFlights(b.offer, o)) ?? null;
    if (!offer) return await stop("The fare changed or expired before the airline could be booked. A full refund has been opened.", "FARE_NO_LONGER_AVAILABLE");
    const people = unseal<FlightPassengerInput[]>(((await vault().doc(id).get()).data() as { sealed: string }).sealed, `booking:${id}`);
    request = { offerId: offer.id, total: { amount: (Number(offer.total.amount) + b.services.reduce((n, s) => n + Number(s.price.amount), 0)).toFixed(2), currency: offer.total.currency }, passengers: orderPassengers(b.offer, offer, people, b.contact), services: b.services.map((s) => ({ id: s.id, quantity: s.quantity })), metadata: { surya_booking: id, surya_reference: b.reference, ...(p.hold ? { surya_booked_at: String(b.createdAtMs) } : {}) } };
  } catch (e) {
    // Nothing has been sent to the airline yet.
    logger.error("Flight order not prepared", { id, err: (e as Error).message });
    return stop("The airline could not be booked. A full refund has been opened.", "ORDER_NOT_SENT");
  }

  let order: ProviderOrder;
  try {
    order = await p.createOrder(request);
  } catch (e) {
    const err = e instanceof ProviderError ? e : new ProviderError((e as Error).message, "unknown", true);
    logger.error("Flight order failed", { id, code: err.code, uncertain: err.uncertain, requestId: err.requestId });
    if (!err.uncertain) return stop(`${err.message} A full refund has been opened.`, "AIRLINE_REFUSED");
    await col().doc(id).update({ status: "NEEDS_REVIEW", review: { code: err.code, requestId: err.requestId, at: now }, ...stamp() });
    return reconcileFlight(id);
  }
  return applyOrder(id, order);
}

function orderPassengers(from: FlightOffer, to: FlightOffer, people: FlightPassengerInput[], contact: { email: string; phone: string }): OrderPassenger[] {
  // A newer offer has new passenger ids: match them by type and age, each used once.
  const free = [...to.passengers];
  const idOf = new Map<string, string>();
  for (const old of from.passengers) {
    const i = free.findIndex((x) => x.id === old.id || (from.id !== to.id && x.type === old.type && (old.type !== "child" || x.age === old.age)));
    if (i < 0) throw new Error("Passengers do not match the offer");
    idOf.set(old.id, free.splice(i, 1)[0]!.id);
  }
  const infants = from.passengers.filter((x) => x.type === "infant").map((x) => idOf.get(x.id)!);
  return people.map((x) => ({
    id: idOf.get(x.offerPassengerId)!,
    title: x.title,
    givenName: x.givenName,
    familyName: x.familyName,
    gender: x.gender,
    bornOn: x.bornOn,
    email: contact.email,
    phone: contact.phone,
    ...(from.passengers.find((o) => o.id === x.offerPassengerId)!.type === "adult" && infants.length ? { infantId: infants.shift()! } : {}),
    passport: to.documentTypes.includes("passport") || to.documentsRequired ? (x.passport ?? null) : null,
  }));
}

/** The only place a booking becomes CONFIRMED: from an order the supplier returned for this very booking. */
export async function applyOrder(id: string, o: ProviderOrder, now = Date.now(), quiet = false): Promise<{ status: FlightBookingStatus }> {
  const news = await db().runTransaction(async (tx) => {
    const b = (await tx.get(col().doc(id))).data() as unknown as FlightBookingDoc;
    if (o.metadata.surya_booking !== id || o.live !== b.providerLive || (b.order && b.order.id !== o.id)) return fail("failed-precondition", "This airline order belongs to another booking.");
    if (!b.payment || !["ORDERING", "NEEDS_REVIEW", "CONFIRMED"].includes(b.status)) return fail("failed-precondition", "This booking is not waiting for the airline.");
    if (o.cancelledAt) {
      // Our own request, or the airline's doing? For the second, staff settle the refund with the supplier.
      const asked = b.cancelRequest && Math.abs(o.cancelledAt - b.cancelRequest.at) < 3600_000 ? b.cancelRequest : null;
      const refundId = asked && asked.refundPaise > 0 && !b.refund ? openRefund(tx, id, b, b.payment, asked.refundPaise, "CANCELLED_BY_CUSTOMER") : null;
      tx.update(col().doc(id), { status: "CANCELLED", ...(b.order ? { order: { ...b.order, syncedAt: now } } : {}), ...(refundId ? { paymentStatus: "REFUND_PENDING", refund: { refundId, amountPaise: asked!.refundPaise, status: "PENDING" } } : {}), review: asked || b.refund ? null : { code: AIRLINE_CANCELLED, requestId: null, at: now }, ...stamp() });
      return b.status === "CONFIRMED" ? "cancelled" : null;
    }
    if (!o.bookingReference) {
      if (b.status !== "CONFIRMED") tx.update(col().doc(id), { status: "NEEDS_REVIEW", review: { code: "no_booking_reference", requestId: null, at: now }, ...stamp() });
      return null;
    }
    const byName = new Map(o.passengers.map((x) => [x.id, `${x.givenName} ${x.familyName}`.toLowerCase()]));
    const ticketOf = (name: string) => o.tickets.find((t) => t.passengerIds.some((x) => byName.get(x) === name.toLowerCase()))?.number ?? null;
    const passengers = b.passengers.map((x) => ({ ...x, ticketNumber: ticketOf(x.name) }));
    const ticketed = o.tickets.length > 0 && passengers.every((x) => x.ticketNumber || x.type === "infant");
    tx.update(col().doc(id), { status: "CONFIRMED", passengers, order: { id: o.id, airlinePnr: o.bookingReference, ticketed, live: o.live, syncedAt: now, freeCancelUntil: o.freeCancelUntil ?? null }, confirmedAt: b.confirmedAt ?? now, review: null, scheduleChange: o.scheduleChange ? "The airline has changed the times of this trip. Contact us to accept or cancel." : null, ...stamp() });
    if (b.status !== "CONFIRMED") return ticketed ? "confirmed" : "confirmedNoTicket";
    if (o.scheduleChange && !b.scheduleChange) return "schedule";
    return ticketed && !b.order?.ticketed ? "ticketed" : null;
  });
  if (news && !quiet) await notifyFlight(id, news);
  return { status: (await loadFlight(id)).status };
}

/** Finds out what really happened to a booking whose order answer was lost. Never orders again. */
export async function reconcileFlight(id: string): Promise<{ status: FlightBookingStatus; found: boolean | null }> {
  const b = await loadFlight(id);
  const p = providerById(b.provider);
  if (!p || !["NEEDS_REVIEW", "ORDERING", "CONFIRMED"].includes(b.status)) return { status: b.status, found: null };
  try {
    const o = b.order ? await p.getOrder(b.order.id) : await p.findOrder(id, b.passengers[0]!.familyName);
    if (o) return { ...(await applyOrder(id, o)), found: true };
    if (b.status === "ORDERING") await col().doc(id).update({ status: "NEEDS_REVIEW", review: { code: "no_answer", requestId: null, at: Date.now() }, ...stamp() });
    return { status: (await loadFlight(id)).status, found: false };
  } catch (e) {
    logger.warn("Flight not checked", { id, err: (e as Error).message });
    return { status: b.status, found: null };
  }
}

export const AIRLINE_CANCELLED = "cancelled_by_airline";
/** Staff: what the customer gets back for a flight the airline cancelled itself. 0 closes the case without a refund. */
export async function settleAirlineCancellation(ctx: CallContext, id: string, amountPaise: number, note: string) {
  await db().runTransaction(async (tx) => {
    const b = (await tx.get(col().doc(id))).data() as unknown as FlightBookingDoc | undefined;
    if (!b || b.status !== "CANCELLED" || b.review?.code !== AIRLINE_CANCELLED || b.refund || !b.payment) return fail("failed-precondition", "This booking has no airline cancellation to settle.");
    if (amountPaise > b.payment.amountPaise) return fail("invalid-argument", "The refund cannot be more than the customer paid.");
    const refundId = amountPaise > 0 ? openRefund(tx, id, b, b.payment, amountPaise, "CANCELLED_BY_AIRLINE") : null;
    tx.update(col().doc(id), { review: null, ...(refundId ? { paymentStatus: "REFUND_PENDING", refund: { refundId, amountPaise, status: "PENDING" } } : {}), ...stamp() });
  });
  await writeAuditAsync(ctx, { action: "flight.settle", entityType: "flightBooking", entityId: id, after: { refundPaise: amountPaise }, note });
  if (amountPaise > 0) await notifyFlight(id, "cancelled");
  return { status: "CANCELLED" as const, found: null };
}

const SETTLE_MS = 30 * 60_000;
/** Staff: check with the supplier; and, once it has had time to show and is still absent, refund. */
export async function resolveFlight(ctx: CallContext, i: { id: string; action: "sync" | "refund" | "settle"; amountPaise?: number; note?: string }) {
  if (i.action === "settle") {
    if (i.amountPaise === undefined || (i.note ?? "").length < 3) return fail("invalid-argument", "Enter the refund amount and a reason.");
    return settleAirlineCancellation(ctx, i.id, i.amountPaise, i.note!);
  }
  const before = (await loadFlight(i.id)).status;
  const r = await reconcileFlight(i.id);
  if (i.action === "refund") {
    if (r.found !== false) fail("failed-precondition", r.found ? "The airline has this booking, so it cannot be refunded here. Cancel it instead." : "The airline system could not be checked, so nothing was changed.");
    const b = await loadFlight(i.id);
    if (ctx.now - (b.orderAttempt?.at ?? ctx.now) < SETTLE_MS) fail("failed-precondition", "Wait 30 minutes after the order was sent: a late booking can still appear.");
    await failAndRefund(i.id, "The airline did not make this booking. A full refund has been opened.", "NOT_BOOKED_BY_AIRLINE", ["NEEDS_REVIEW"]);
  }
  const status = (await loadFlight(i.id)).status;
  await writeAuditAsync(ctx, { action: `flight.${i.action}`, entityType: "flightBooking", entityId: i.id, before: { status: before }, after: { status, foundAtAirline: r.found } });
  return { status, found: r.found };
}

// ───────────── cancelling ─────────────
const supplierOf = (b: FlightBookingDoc) => providerById(b.provider) ?? fail("failed-precondition", "The flight booking provider is not configured yet.");
export async function quoteFlightCancellation(ctx: CallContext, id: string, asStaff = false) {
  const b = asStaff ? await loadFlight(id) : await ownFlight(ctx, id);
  if (b.status !== "CONFIRMED" || !b.order) return fail("failed-precondition", "Only confirmed bookings can be cancelled.");
  if (b.departEpoch <= ctx.now) return fail("failed-precondition", "This trip has already started.");
  const c = await ask(supplierOf(b).quoteCancellation(b.order.id));
  if (!c.refund) return fail("failed-precondition", "The airline did not say how much it will refund. Please contact support.");
  if (c.refund.currency !== b.offer.total.currency) return fail("failed-precondition", "The airline refunds this fare in another way. Please contact support.");
  // The airline's refund at the rate the customer paid; our service fee and the insurance are not part of the airline fare.
  const refundPaise = Math.min(b.payment!.amountPaise - b.fare.serviceFeePaise - (b.fare.insurancePaise ?? 0), Math.floor(Number(c.refund.amount) * b.fare.rate) * 100);
  await flightRef(id).update({ cancelQuote: { id: c.id, refundPaise, expiresAt: c.expiresAt }, ...stamp() });
  return { quoteId: c.id, refundPaise, paidPaise: b.payment!.amountPaise, expiresAt: c.expiresAt };
}
const cancelling = new Set<string>();
export async function cancelFlight(ctx: CallContext, i: { id: string; quoteId: string }, asStaff = false) {
  const b = asStaff ? await loadFlight(i.id) : await ownFlight(ctx, i.id);
  const q = b.cancelQuote;
  if (b.status === "CANCELLED") return { status: b.status };
  if (b.status !== "CONFIRMED" || !q || q.id !== i.quoteId || (q.expiresAt && q.expiresAt <= ctx.now)) return fail("failed-precondition", "This refund quote has expired. Please check the refund again.");
  if (cancelling.has(i.id)) return fail("aborted", "This booking is already being cancelled.");
  cancelling.add(i.id);
  try {
    await flightRef(i.id).update({ cancelRequest: { at: ctx.now, refundPaise: q.refundPaise }, ...stamp() });
    let c;
    try {
      c = await ask(supplierOf(b).confirmCancellation(q.id));
    } catch (e) {
      // The airline may have cancelled although its answer was lost, or at an earlier try: look before saying no.
      if ((await reconcileFlight(i.id)).status === "CANCELLED") return { status: "CANCELLED" as const };
      throw e;
    }
    if (!c.confirmedAt) return fail("unavailable", "The airline has not confirmed the cancellation yet. Please check again in a few minutes.");
    await db().runTransaction(async (tx) => {
      const now = (await tx.get(flightRef(i.id))).data() as unknown as FlightBookingDoc;
      if (now.refund || now.status === "CANCELLED") return;
      const refundId = q.refundPaise > 0 ? openRefund(tx, i.id, now, now.payment!, q.refundPaise, "CANCELLED_BY_CUSTOMER") : null;
      tx.update(flightRef(i.id), { status: "CANCELLED", ...(refundId ? { paymentStatus: "REFUND_PENDING", refund: { refundId, amountPaise: q.refundPaise, status: "PENDING" } } : {}), ...stamp() });
    });
  } finally {
    cancelling.delete(i.id);
  }
  await writeAuditAsync(ctx, { action: "flight.cancel", entityType: "flightBooking", entityId: i.id, before: { status: "CONFIRMED" }, after: { status: "CANCELLED", refundPaise: q.refundPaise } });
  await notifyFlight(i.id, "cancelled");
  return { status: "CANCELLED" as const };
}

/** Every five minutes: closes unpaid bookings and looks up the ones whose order answer was lost. */
export async function flightUpkeep(now = Date.now()): Promise<{ flightsExpired: number; flightsChecked: number }> {
  let flightsExpired = 0;
  let flightsChecked = 0;
  const open = await col().where("status", "in", ["AWAITING_PAYMENT", "PAYMENT_RECEIVED", "ORDERING", "NEEDS_REVIEW"]).get();
  for (const d of open.docs) {
    const b = d.data() as unknown as FlightBookingDoc;
    if (b.status === "AWAITING_PAYMENT" && b.expiresAt <= now) {
      const done = await db().runTransaction(async (tx) => {
        const cur = (await tx.get(d.ref)).data() as unknown as FlightBookingDoc;
        if (cur.status !== "AWAITING_PAYMENT") return false;
        tx.update(d.ref, { status: "EXPIRED", ...stamp() });
        return true;
      });
      if (done) flightsExpired++;
    } else if (b.status === "PAYMENT_RECEIVED" && !b.orderAttempt && now - (b.payment?.paidAt ?? now) > 60_000) {
      // The server stopped between payment and order: nothing was sent, so it is safe to go on.
      await placeOrder(d.id, now);
      flightsChecked++;
    } else if ((b.status === "ORDERING" && now - (b.orderAttempt?.at ?? now) > 5 * 60_000) || (b.status === "NEEDS_REVIEW" && now - (b.orderAttempt?.at ?? 0) < 24 * 3600_000)) {
      await reconcileFlight(d.id);
      flightsChecked++;
    }
  }
  // Cancellations whose answer was lost: the airline is asked what it did.
  for (const d of (await col().where("status", "==", "CONFIRMED").get()).docs) {
    const at = (d.data() as unknown as FlightBookingDoc).cancelRequest?.at;
    if (!at || now - at < 2 * 60_000 || now - at > 24 * 3600_000) continue;
    await reconcileFlight(d.id);
    flightsChecked++;
  }
  return { flightsExpired, flightsChecked };
}
