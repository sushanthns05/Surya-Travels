import { FieldValue, type Transaction, type DocumentReference } from "firebase-admin/firestore";
import { deliverCancellation, deliverPartialCancellation } from "../notifications/messages";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";
import { fail, AppError } from "../lib/errors";
import { bookingReference, idempotentId } from "../lib/ids";
import { newPnr } from "./pnr";
import { getSettings } from "../lib/settings";
import { getRetimeFrom } from "../lib/timetable";
import { recordBookingActivity } from "../stats/activity";
import { closeOpenClaim, isQueued, notifyMovements, promoteQueue, queueFields, readQueue, writeQueue, type Movement, type QueueBooking } from "../trains/waitlist";
import type { CallContext } from "../lib/context";
import { writeAudit } from "../lib/audit";
import {
  addDays,
  CHILD_FREE_AGE,
  chargeablePassengers,
  concessionsFor,
  concessionTotal,
  type MovedFrom,
  type PassengerConcession,
  passengerShares,
  type BerthRule,
  type IdProof,
  computeRefund,
  computeTrainRefund,
  computeTotals,
  evaluateCoupon,
  getCity,
  getStation,
  isTatkalClass,
  runsOn,
  QUOTA_NAMES,
  HELD_QUOTA_NAMES,
  isHeldQuota,
  isStaffQuota,
  premiumChargePaise,
  quotaOffered,
  quotaPassengerError,
  stockOf,
  tatkalChargePaise,
  type SmartFareRules,
  tatkalOpensAt,
  tatkalClosesAt,
  AC_CLASSES,
  todayIST,
  trainSegmentFarePaise,
  TRAIN_CLASS_NAMES,
  formatDateIST,
  formatINR,
  type BookingInput,
  type BookingSettings,
  type BusBookingInput,
  type Coupon,
  addInsurance,
  isInsurable,
  premiumFor,
  type BookingInsurance,
  type InsuranceChoice,
  type FareBreakdown,
  type Quota,
  type TrainBookingInput,
  type Train,
  type TrainClass,
  type TransportMode,
  trainForJourney,
  busFareShare,
  busPointEpoch,
  isAfterChart,
  currentBookingClosesAt,
  type BookingClaim,
  type FamilyRelation,
} from "../shared";
import {
  allocateInQuota,
  currentBookingFree,
  premiumPctOf,
  releaseInQuota,
  inventoryFromSnap,
  journeyTimes,
  smartTrainFare,
  loadTrain,
  racQuota,
  releaseAllocations,
  runDepartureEpoch,
  tatkalRulesFor,
  scheduleId,
  segment,
  trainInventoryId,
  writeTrainInventory,
  type PassengerAllocation,
} from "../trains/service";
import { berthSeq, handOverToGeneral, holdsBerth, type Leg } from "../trains/berths";
import { busInventoryId, busJourney, isActiveHold, layoutOf, loadBus, readInventory, seatPricePaise } from "../buses/service";
import { busTatkalRulesFor } from "../buses/tatkal";
import { createNotification, sendBookingConfirmation } from "../notifications/service";
import { dropMealOrders } from "../meals/service";
import { chooseInsurance } from "../insurance/service";
import { getBusProvider, getTrainProvider } from "../providers/registry";
import { bookingChanged } from "../realtime/tatkal";

const MIN_LEAD_ADULT_AGE = 12;

export interface PartialCancellation {
  at: number;
  /** Positions of the passengers cancelled. */
  passengers: number[];
  reason: string;
  byUid: string | null;
  byRole: string | null;
  refundPaise: number;
  refundId: string | null;
  /** Set when these passengers were cancelled by approving a refund claim. */
  claimId?: string;
}

/** A ticket transferred to family members (once per ticket). */
export interface TicketTransfer {
  at: number;
  byUid: string | null;
  passengers: { index: number; fromName: string; toName: string; relation: FamilyRelation }[];
}

export interface BookingDoc {
  reference: string;
  /** Surya PNR (10 digits) on train tickets. */
  pnr?: string | null;
  uid: string;
  mode: TransportMode;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "CANCELLED" | "EXPIRED" | "FAILED";
  paymentStatus: "PENDING" | "PAID" | "FAILED" | "REFUND_PENDING" | "REFUNDED" | "PARTIALLY_REFUNDED";
  isDemo: boolean;
  /** Train inventory id while any passenger is RAC or waitlisted (the queue this booking is in). */
  waitKey?: string | null;
  /** When the chart is prepared for a queued booking (epoch ms). */
  chartAt?: number | null;
  chartPrepared?: boolean;
  /** "Book only if…" chosen by the customer (train). */
  berthRule?: BerthRule;
  /** The customer agreed to be moved to another train if everyone is still waitlisted at chart time. */
  alternateOk?: boolean;
  /** The train this ticket was booked on, after such a move. */
  movedFrom?: MovedFrom | null;
  /** Surya moved the ticket to another train: cancelling before departure returns everything paid. */
  freeCancel?: boolean;
  /** Photo ID to be checked on board: type and last 4 characters only, with the position of the passenger it belongs to. */
  idProof?: (IdProof & { passenger: number }) | null;
  /** Passengers cancelled while the others still travel, one entry per request. */
  partialCancellations?: PartialCancellation[];
  transfer?: TicketTransfer | null;
  /** Optional travel insurance, as it was sold. */
  insurance?: BookingInsurance | null;
  /** The latest refund claim, and how many have been made. */
  claim?: BookingClaim | null;
  claimCount?: number;
  provider: string;
  journey: Record<string, unknown> & { departureEpoch: number; arrivalEpoch: number; journeyDate: string };
  passengers: (Record<string, unknown> & { name: string; age: number; gender: string; allocation?: PassengerAllocation; seatId?: string })[];
  contact: { phone: string; email: string };
  fare: FareBreakdown;
  couponCode: string | null;
  couponReserved: boolean;
  holdId: string | null;
  inventoryReserved: boolean;
  /** "demo" only on bookings made before launch. */
  paymentMode: "upi" | "razorpay" | "demo" | "upi_direct" | "counter";
  expiresAt: number;
  idempotencyKey: string;
  payment?: { provider: string; orderId: string | null; paymentId: string; paidAt: number } | null;
  cancellation?: Record<string, unknown> | null;
  refund?: { refundId: string; amountPaise: number; status: string } | null;
  providerRef?: string | null;
}

// ───────────── coupons (transactional reserve / release) ─────────────

async function readCoupon(tx: Transaction, code: string | null | undefined, uid: string) {
  if (!code) return null;
  const cRef = db().collection("coupons").doc(code);
  const uRef = db().collection("couponUsage").doc(`${code}_${uid}`);
  const [c, u] = await Promise.all([tx.get(cRef), tx.get(uRef)]);
  return {
    cRef,
    uRef,
    coupon: c.exists ? ({ code: c.id, ...c.data() } as Coupon) : null,
    userCount: (u.data()?.count as number | undefined) ?? 0,
  };
}

type CouponRead = NonNullable<Awaited<ReturnType<typeof readCoupon>>>;

function reserveCoupon(tx: Transaction, c: CouponRead) {
  tx.update(c.cRef, { usedCount: FieldValue.increment(1) });
  tx.set(c.uRef, { count: FieldValue.increment(1), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
}

function releaseCoupon(tx: Transaction, code: string, uid: string) {
  tx.update(db().collection("coupons").doc(code), { usedCount: FieldValue.increment(-1) });
  tx.set(db().collection("couponUsage").doc(`${code}_${uid}`), { count: FieldValue.increment(-1) }, { merge: true });
}

// ───────────── quoting ─────────────

interface TrainPricing {
  basePaise: number;
  perPassengerPaise: number;
  tatkalChargePaise: number;
  smartFarePct: number;
  chargeable: number;
  /** Premium Tatkal: percent added to the fare. */
  premiumPct: number;
  label: string;
}

/**
 * Per-passenger train price: segment fare with Smart Fare (when the departure time is known), plus the flat
 * Tatkal charge. Smart Fare is skipped only for quotes from clients that don't send the journey date.
 */
function priceTrain(
  train: Awaited<ReturnType<typeof loadTrain>>,
  input: Pick<TrainBookingInput, "classCode" | "from" | "to"> & { quota?: Quota; passengers: { age: number }[] },
  smart: { departureEpoch: number; now: number; rules: SmartFareRules } | null,
  premiumPct = 0,
): TrainPricing {
  const sf = smart
    ? smartTrainFare(train, input.classCode, input.from, input.to, smart.departureEpoch, smart.now, smart.rules)
    : { farePaise: trainSegmentFarePaise(train, input.classCode, input.from, input.to), pct: 0, reasons: [] as string[] };
  const fare = sf.farePaise;
  const tatkal = input.quota === "TQ" ? tatkalChargePaise(input.classCode, fare, tatkalRulesFor(train)) : input.quota === "PT" ? premiumChargePaise(fare, premiumPct) : 0;
  const per = fare + tatkal;
  const chargeable = chargeablePassengers(input.passengers.map((p) => p.age));
  const parts = [sf.pct ? `Smart Fare +${sf.pct}%` : null, input.quota === "PT" ? `Premium Tatkal +${premiumPct}%` : tatkal ? `Tatkal ${formatINR(tatkal)}` : null].filter(Boolean);
  const label = `Base fare${parts.length ? ` incl. ${parts.join(" and ")}` : ""} (${chargeable} × ${formatINR(per)})`;
  return { basePaise: per * chargeable, perPassengerPaise: per, tatkalChargePaise: tatkal, smartFarePct: sf.pct, chargeable, premiumPct, label };
}

/** Server-side Tatkal rules: eligible class, passenger limit, opening and closing time (IST). */
function assertTatkal(train: Train, cls: TrainClass, passengers: number, startDate: string, now: number) {
  const rules = tatkalRulesFor(train);
  if (!isTatkalClass(cls, rules)) fail("invalid-argument", `Tatkal quota is not available in ${cls} on this train.`);
  if (passengers > rules.maxPassengers) fail("invalid-argument", `Maximum ${rules.maxPassengers} passengers per Tatkal booking.`);
  const opens = tatkalOpensAt(startDate, cls, rules);
  if (now < opens) fail("failed-precondition", `Tatkal booking for ${cls} opens on ${formatDateIST(todayIST(opens))} at ${AC_CLASSES.includes(cls) ? rules.acOpenTime : rules.nonAcOpenTime} IST.`);
  const closes = tatkalClosesAt(runDepartureEpoch(train, startDate), rules);
  if (now >= closes) fail("failed-precondition", "Tatkal booking has closed for this train. Unsold Tatkal berths are now in the General quota.");
  return rules;
}

/**
 * Whether a quota other than General and Tatkal can be booked now by this customer. Duty Pass and Emergency are
 * issued by admins only. All of them close with Tatkal, when their unsold berths go to General.
 */
async function assertHeldQuota(train: Train, cls: TrainClass, quota: Quota, startDate: string, now: number, counter: boolean): Promise<void> {
  if (!isHeldQuota(quota)) return;
  const name = HELD_QUOTA_NAMES[quota];
  if (isStaffQuota(quota) && !counter) fail("permission-denied", `${name} tickets are issued by Surya Travels staff only.`);
  const rules = tatkalRulesFor(train);
  if (!quotaOffered((await getSettings()).quotas, quota, cls) || (quota === "PT" && !isTatkalClass(cls, rules))) fail("invalid-argument", `The ${name} quota is not available in ${cls} on this train.`);
  const opens = quota === "PT" ? tatkalOpensAt(startDate, cls, rules) : 0;
  if (now < opens) fail("failed-precondition", `Premium Tatkal booking for ${cls} opens on ${formatDateIST(todayIST(opens))} at ${AC_CLASSES.includes(cls) ? rules.acOpenTime : rules.nonAcOpenTime} IST.`);
  if (now >= tatkalClosesAt(runDepartureEpoch(train, startDate), rules)) fail("failed-precondition", `${name} booking has closed for this train. Its unsold berths are now in the General quota.`);
}

export interface QuoteInput {
  mode: TransportMode;
  couponCode?: string | null;
  trainId?: string;
  classCode?: TrainClass;
  quota?: Quota;
  date?: string;
  from?: string;
  to?: string;
  passengers?: { age: number; gender?: string }[];
  busId?: string;
  seatIds?: string[];
  boardingPointId?: string;
  droppingPointId?: string;
  insurance?: InsuranceChoice | null;
}

/** Server-side price quote (with optional coupon). The client never supplies amounts. */
export async function quoteBooking(ctx: CallContext, input: QuoteInput, opts: { counter?: boolean } = {}) {
  const settings = await getSettings();
  const smartRules = settings.smartFare;
  const fees = opts.counter ? { ...settings.fees, convenienceFeeFlatRupees: 0, convenienceFeePercent: 0 } : settings.fees;
  let basePaise = 0;
  let label = "Base fare";
  let concessions: PassengerConcession[] = [];
  if (input.mode === "train") {
    const train = trainForJourney(await loadTrain(input.trainId!), input.from!, input.date ?? todayIST(ctx.now), await getRetimeFrom());
    if (!train.classes[input.classCode!]) fail("invalid-argument", "This class is not available on the selected train.");
    const seg = segment(train, input.from!, input.to!);
    if (!seg) return fail("invalid-argument", "Invalid journey for this train.");
    if (input.quota === "TQ" && !isTatkalClass(input.classCode!, tatkalRulesFor(train))) fail("invalid-argument", `Tatkal quota is not available in ${input.classCode}.`);
    const quota: Quota = input.quota ?? "GN";
    const times = input.date ? journeyTimes(train, seg.a, seg.b, input.date) : null;
    const smart = times ? { departureEpoch: times.departureEpoch, now: ctx.now, rules: smartRules } : null;
    let premium = 0;
    if (isHeldQuota(quota)) {
      if (!times) return fail("invalid-argument", "Choose the journey date to see the fare in this quota.");
      await assertHeldQuota(train, input.classCode!, quota, times.startDate, ctx.now, !!opts.counter);
      if (quota === "PT") premium = premiumPctOf(inventoryFromSnap(await db().collection("trainInventory").doc(trainInventoryId(train.id, times.startDate, input.classCode!)).get(), train, times.startDate, input.classCode!, true, "GN", ctx.now));
    }
    const p = priceTrain(train, { classCode: input.classCode!, quota: input.quota, from: input.from!, to: input.to!, passengers: input.passengers ?? [] }, smart, premium);
    basePaise = p.basePaise;
    label = p.label;
    concessions = concessionsFor(input.passengers ?? [], quota, p.perPassengerPaise, settings.concessions);
  } else {
    const bus = await loadBus(input.busId!);
    const layout = layoutOf(bus);
    const seats = input.seatIds ?? [];
    const tatkalPerSeat = input.quota === "TQ" ? Math.round(busTatkalRulesFor(bus).chargeRupees * 100) : 0;
    const share = input.boardingPointId && input.droppingPointId ? busFareShare(bus, input.boardingPointId, input.droppingPointId)?.share ?? 1 : 1;
    basePaise = seats.reduce((sum, s) => sum + seatPricePaise(bus, layout, s, share) + tatkalPerSeat, 0);
    label = `Base fare${tatkalPerSeat ? ` incl. Tatkal ${formatINR(tatkalPerSeat)} per seat` : ""} (${seats.length} seat${seats.length > 1 ? "s" : ""})`;
  }
  let discount = 0;
  let coupon: { code: string; ok: boolean; reason?: string; discountPaise: number } | null = null;
  if (input.couponCode) {
    const code = String(input.couponCode).toUpperCase();
    const [c, u] = await Promise.all([
      db().collection("coupons").doc(code).get(),
      ctx.uid ? db().collection("couponUsage").doc(`${code}_${ctx.uid}`).get() : Promise.resolve(null),
    ]);
    const ev = evaluateCoupon(c.exists ? ({ code, ...c.data() } as Coupon) : null, {
      mode: input.mode,
      basePaise: basePaise - concessionTotal(concessions),
      now: ctx.now,
      userRedemptions: (u?.data()?.count as number | undefined) ?? 0,
    });
    coupon = { code, ok: ev.ok, reason: ev.reason, discountPaise: ev.discountPaise };
    if (ev.ok) discount = ev.discountPaise;
  }
  // A bus quote knows the seats but not yet the ages, so it covers everyone until the booking is made.
  const insured = input.mode === "train" ? insurablePositions(input.passengers ?? []) : input.passengers ? insurablePositions(input.passengers) : (input.seatIds ?? []).map((_, i) => i);
  const insurance = await chooseInsurance(input.mode, input.insurance, insured);
  return { fare: addInsurance(computeTotals(basePaise, fees, discount, coupon?.ok ? coupon.code : null, label, concessions), insurance), coupon };
}

const insurablePositions = (passengers: { age: number }[]) => passengers.flatMap((p, i) => (isInsurable(p.age) ? [i] : []));

// ───────────── creation ─────────────

export async function createBooking(
  ctx: CallContext,
  input: BookingInput,
): Promise<{ bookingId: string; reference: string; expiresAt: number; fare: FareBreakdown; existing: boolean }> {
  const uid = ctx.uid!;
  const bookingRef = db().collection("bookings").doc(idempotentId(uid, input.idempotencyKey));
  const { fees, tatkal: tatkalRules } = await getSettings();
  const paymentMode = process.env.PAYMENT_MODE === "razorpay" ? "razorpay" : "upi";
  // Tatkal bookings must be paid within the (shorter) Tatkal hold, after which the berths or seats are released.
  const payMinutes = input.quota === "TQ" || input.quota === "PT" ? (input.mode === "train" ? tatkalRules.train.holdMinutes : tatkalRules.bus.holdMinutes) : fees.paymentWindowMinutes;

  if (!input.passengers.some((p) => p.age >= MIN_LEAD_ADULT_AGE))
    fail("invalid-argument", `At least one passenger must be ${MIN_LEAD_ADULT_AGE} years or older.`);
  const pnr = input.mode === "train" ? await newPnr() : null;

  const result = await db().runTransaction(async (tx) => {
    const existing = await tx.get(bookingRef);
    if (existing.exists) {
      const d = existing.data() as BookingDoc;
      if (d.uid !== uid) fail("permission-denied", "Invalid booking request.");
      return { bookingId: existing.id, reference: d.reference, expiresAt: d.expiresAt, fare: d.fare, existing: true };
    }
    let expiresAt = ctx.now + payMinutes * 60000;
    const doc = input.mode === "train" ? await buildTrainBooking(tx, ctx, input) : await buildBusBooking(tx, ctx, input, expiresAt);
    // A train ticket bought shortly before departure has to be paid for before the train leaves.
    if (input.mode === "train") expiresAt = Math.min(expiresAt, doc.journey.departureEpoch);
    const reference = bookingReference(input.mode);
    const booking: BookingDoc = {
      ...doc,
      reference,
      pnr,
      uid,
      mode: input.mode,
      status: "PENDING_PAYMENT",
      paymentStatus: "PENDING",
      contact: input.contact,
      paymentMode,
      expiresAt,
      idempotencyKey: input.idempotencyKey,
      payment: null,
      cancellation: null,
      refund: null,
      providerRef: null,
    };
    tx.set(bookingRef, { ...booking, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return { bookingId: bookingRef.id, reference, expiresAt, fare: booking.fare, existing: false };
  });
  if (!result.existing) logger.info("Booking created", { bookingId: result.bookingId, mode: input.mode });
  return result;
}

export interface CounterBookingInput {
  booking: TrainBookingInput;
  method: "CASH" | "UPI" | "CARD";
  /** UTR for UPI, card slip number for cards; optional for cash. */
  paymentReference?: string;
  useBlocked?: boolean;
}

/**
 * Books a train ticket sold at a Surya Travels counter: payment was collected by staff, so the booking is created
 * already CONFIRMED (no convenience fee). Seats come from normal inventory, or from blocked berths when asked.
 * The ticket is linked to the customer's account when one exists with the booking email.
 */
export async function createCounterBooking(ctx: CallContext, input: CounterBookingInput) {
  const staff = ctx.uid!;
  const bookingRef = db().collection("bookings").doc(idempotentId(staff, input.booking.idempotencyKey));
  const ref = (input.paymentReference ?? "").trim();
  if (input.method === "UPI" && !/^\d{12}$/.test(ref)) fail("invalid-argument", "Enter the 12-digit UPI reference (UTR) of the customer's payment.");
  if (input.method === "CARD" && ref.length < 4) fail("invalid-argument", "Enter the card slip or approval number.");
  if (input.method === "UPI") {
    const dup = await db().collection("payments").where("utr", "==", ref).limit(1).get();
    if (!dup.empty) fail("already-exists", "This UTR has already been used for another booking.");
  }
  if (!input.booking.passengers.some((p) => p.age >= MIN_LEAD_ADULT_AGE)) fail("invalid-argument", `At least one passenger must be ${MIN_LEAD_ADULT_AGE} years or older.`);
  const owner = await db().collection("users").where("email", "==", input.booking.contact.email.toLowerCase()).limit(1).get();
  const uid = owner.empty ? `counter:${staff}` : owner.docs[0].id;
  const pnr = await newPnr();

  const result = await db().runTransaction(async (tx) => {
    const existing = await tx.get(bookingRef);
    if (existing.exists) {
      const d = existing.data() as BookingDoc;
      return { bookingId: existing.id, reference: d.reference, b: d, existing: true };
    }
    const doc = await buildTrainBooking(tx, { ...ctx, uid }, { ...input.booking, couponCode: undefined }, { counter: true, useBlocked: input.useBlocked });
    const reference = bookingReference("train");
    const paymentId = input.method === "UPI" ? `upi_${ref}` : `COUNTER-${input.method}-${reference}`;
    const b: BookingDoc = {
      ...doc,
      reference,
      pnr,
      uid,
      mode: "train",
      status: "CONFIRMED",
      paymentStatus: "PAID",
      contact: input.booking.contact,
      paymentMode: "counter",
      expiresAt: ctx.now,
      idempotencyKey: input.booking.idempotencyKey,
      payment: { provider: "counter", orderId: null, paymentId, paidAt: ctx.now },
      cancellation: null,
      refund: null,
      providerRef: null,
    };
    tx.set(bookingRef, { ...b, channel: "COUNTER", soldBy: staff, counterPayment: { method: input.method, reference: ref || null }, createdAt: FieldValue.serverTimestamp(), confirmedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    tx.set(db().collection("payments").doc(`counter_${bookingRef.id}`), {
      bookingId: bookingRef.id,
      reference,
      uid,
      provider: "counter",
      orderId: null,
      paymentId,
      method: input.method.toLowerCase(),
      ...(input.method === "UPI" ? { utr: ref } : {}),
      amountPaise: b.fare.totalPaise,
      currency: "INR",
      isDemo: false,
      status: "CAPTURED",
      collectedBy: staff,
      createdAt: FieldValue.serverTimestamp(),
    });
    writeAudit(ctx, { action: "booking.counter.create", entityType: "booking", entityId: bookingRef.id, after: { reference, amountPaise: b.fare.totalPaise, method: input.method, paymentReference: ref || null, useBlocked: !!input.useBlocked } }, tx);
    return { bookingId: bookingRef.id, reference, b, existing: false };
  });

  if (!result.existing) {
    const b = result.b;
    await sendBookingConfirmation({ id: result.bookingId, uid: b.uid, reference: b.reference, mode: "train", isDemo: false, contact: b.contact, summary: summarize(b) });
    const j = b.journey as Record<string, unknown>;
    await recordBookingActivity({ mode: "train", from: String(j.fromName), to: String(j.toName), service: `${j.trainNumber} ${j.trainName}`, travellers: b.passengers.length, at: ctx.now });
  }
  return {
    bookingId: result.bookingId,
    reference: result.reference,
    existing: result.existing,
    fare: result.b.fare,
    passengers: result.b.passengers.map((p) => ({ name: p.name, allocation: (p as { allocation?: PassengerAllocation }).allocation ?? null })),
  };
}

type BuiltBooking = Omit<
  BookingDoc,
  "reference" | "uid" | "mode" | "status" | "paymentStatus" | "contact" | "paymentMode" | "expiresAt" | "idempotencyKey"
>;

/**
 * The photo ID kept with a booking: that of the first passenger old enough to lead it. Required unless an admin
 * has switched it off (Admin → Settings).
 */
async function idProofOf(input: { idProof?: IdProof | null; passengers: { age: number }[] }): Promise<BookingDoc["idProof"]> {
  if (!input.idProof) {
    if ((await getSettings()).booking.requireIdProof)
      fail("invalid-argument", "Add a photo ID for one passenger: choose the type and enter its last 4 characters.", { fields: { "idProof.last4": "Enter the last 4 characters of the photo ID" } });
    return null;
  }
  return { type: input.idProof.type, last4: input.idProof.last4, passenger: Math.max(0, input.passengers.findIndex((p) => p.age >= MIN_LEAD_ADULT_AGE)) };
}

/** Current booking: vacant berths sold after the chart. Online it closes shortly before departure; the counter sells until the train leaves. */
function assertCurrentBooking(rules: BookingSettings, free: number, need: number, departureEpoch: number, now: number, counter: boolean): void {
  if (!counter && !rules.currentBooking) fail("failed-precondition", "The chart for this train has been prepared, so online booking has closed.");
  if (!counter && now >= currentBookingClosesAt(departureEpoch, rules)) fail("failed-precondition", `Current booking closes ${rules.currentBookingCloseMinutes} minutes before departure, so this train can no longer be booked online.`);
  if (free < need) fail("resource-exhausted", free ? `Only ${free} vacant berth${free === 1 ? " is" : "s are"} left after the chart. Book fewer passengers, or choose another class.` : "No vacant berth is left in this class after the chart. RAC and the waiting list are closed.");
}

/** counter: sold by Surya staff (no convenience fee); useBlocked: confirm from berths held back for the counter. */
async function buildTrainBooking(tx: Transaction, ctx: CallContext, input: TrainBookingInput, opts: { counter?: boolean; useBlocked?: boolean } = {}): Promise<BuiltBooking> {
  const { fees, smartFare: smartRules, concessions: concessionRules } = await getSettings();
  const train = trainForJourney(await loadTrain(input.trainId, tx), input.from, input.date, await getRetimeFrom());
  if (!train.active) fail("failed-precondition", "This train is not accepting bookings.");
  if (input.passengers.length > fees.maxTrainPassengers) fail("invalid-argument", `Maximum ${fees.maxTrainPassengers} passengers per booking.`);
  if (!train.classes[input.classCode]) fail("invalid-argument", "This class is not available on the selected train.");
  const seg = segment(train, input.from, input.to);
  if (!seg) return fail("invalid-argument", "Invalid journey for this train.");
  const times = journeyTimes(train, seg.a, seg.b, input.date);
  if (!runsOn(train, times.startDate))
    fail(
      "failed-precondition",
      train.serviceStartDate && times.startDate < train.serviceStartDate
        ? `This train starts running on ${formatDateIST(train.serviceStartDate)}.`
        : train.serviceEndDate && times.startDate > train.serviceEndDate
          ? `This train no longer runs after ${formatDateIST(train.serviceEndDate)}. Please choose another train.`
          : "This train does not run on the selected date.",
    );
  if (times.departureEpoch <= ctx.now) fail("failed-precondition", "This train has already departed.");
  if (input.date > addDays(todayIST(ctx.now), fees.bookingWindowDays))
    fail("failed-precondition", `Bookings open ${fees.bookingWindowDays} days in advance.`);

  const quota: Quota = input.quota ?? "GN";
  await assertHeldQuota(train, input.classCode, quota, times.startDate, ctx.now, !!opts.counter);
  if (isHeldQuota(quota)) {
    const wrong = quotaPassengerError(quota, input.passengers, (await getSettings()).quotas.quotas[quota].maxPassengers);
    if (wrong) fail("invalid-argument", wrong);
  }
  if (quota === "TQ") assertTatkal(train, input.classCode, input.passengers.length, times.startDate, ctx.now);
  const invRef = db().collection("trainInventory").doc(trainInventoryId(train.id, times.startDate, input.classCode, quota));
  const schedRef = db().collection("schedules").doc(scheduleId("train", train.id, times.startDate));
  const [invSnap, schedSnap] = await Promise.all([tx.get(invRef), tx.get(schedRef)]);
  const coupon = await readCoupon(tx, input.couponCode, ctx.uid!);

  const s = schedSnap.data();
  const open = !(s?.bookingOpen === false || s?.cancelled === true);
  const inv = inventoryFromSnap(invSnap, train, times.startDate, input.classCode, open, quota, ctx.now);
  if (!inv.bookingOpen) fail("failed-precondition", "Bookings are closed for this train on the selected date.");

  const pricing = priceTrain(train, input, { departureEpoch: times.departureEpoch, now: ctx.now, rules: smartRules }, quota === "PT" ? premiumPctOf(inv) : 0);
  const concessions = concessionsFor(input.passengers, quota, pricing.perPassengerPaise, concessionRules);
  let discount = 0;
  if (coupon) {
    const ev = evaluateCoupon(coupon.coupon, { mode: "train", basePaise: pricing.basePaise - concessionTotal(concessions), now: ctx.now, userRedemptions: coupon.userCount });
    if (!ev.ok) fail("failed-precondition", ev.reason ?? "Coupon is not valid.");
    discount = ev.discountPaise;
  }
  if (opts.useBlocked && quota === "GN") {
    const need = input.passengers.filter((p) => p.age >= CHILD_FREE_AGE).length;
    inv.blocked = Math.max(0, (inv.blocked ?? 0) - Math.min(inv.blocked ?? 0, need));
  }
  // After the chart, General sells the berths still vacant as confirmed berths only ("current booking").
  const current = quota === "GN" && isAfterChart(times.departureEpoch, ctx.now);
  if (current) assertCurrentBooking((await getSettings()).booking, currentBookingFree(inv, { from: input.from, to: input.to }), chargeablePassengers(input.passengers.map((p) => p.age)), times.departureEpoch, ctx.now, !!opts.counter);
  const berthRule: BerthRule = input.berthRule ?? "NONE";
  const idProof = await idProofOf(input);
  const insurance = await chooseInsurance("train", input.insurance, insurablePositions(input.passengers));
  const fare = addInsurance(computeTotals(
    pricing.basePaise,
    opts.counter ? { ...fees, convenienceFeeFlatRupees: 0, convenienceFeePercent: 0 } : fees,
    discount,
    coupon && discount > 0 ? coupon.coupon!.code : null,
    pricing.label,
    concessions,
  ), insurance);
  // Premium Tatkal fares move as berths sell: never charge more than the customer has seen.
  if (quota === "PT") {
    if (input.quotedTotalPaise === undefined) fail("invalid-argument", "Check the current Premium Tatkal fare before booking.");
    if (fare.totalPaise > input.quotedTotalPaise!) fail("aborted", `The Premium Tatkal fare has gone up to ${formatINR(fare.totalPaise)}. Nothing was booked. Check the new fare and continue if you still want it.`);
  }
  const allocations = allocateInQuota(inv, input.classCode, quota, input.passengers.map((p) => p.age), CHILD_FREE_AGE, {
    leg: { from: input.from, to: input.to },
    prefs: input.passengers.map((p) => p.berthPreference),
    rule: current && berthRule === "NONE" ? "CONFIRMED" : berthRule,
  });
  if (isAfterChart(times.departureEpoch, ctx.now) && allocations.some((a) => a.status === "WL"))
    fail("resource-exhausted", "The chart for this train has been prepared, so waitlisted tickets can no longer be booked.");

  // Writes (all reads are complete).
  writeTrainInventory(tx, invRef, train.id, times.startDate, input.classCode, inv, quota);
  if (coupon) reserveCoupon(tx, coupon);
  const from = getStation(input.from);
  const to = getStation(input.to);
  return {
    isDemo: train.isDemo,
    provider: train.provider,
    journey: {
      trainId: train.id,
      trainNumber: train.number,
      trainName: train.name,
      from: input.from,
      fromName: from?.name ?? input.from,
      to: input.to,
      toName: to?.name ?? input.to,
      journeyDate: input.date,
      startDate: times.startDate,
      departure: seg.a.departure,
      arrival: seg.b.arrival,
      departureEpoch: times.departureEpoch,
      arrivalEpoch: times.arrivalEpoch,
      durationMin: times.durationMin,
      classCode: input.classCode,
      className: TRAIN_CLASS_NAMES[input.classCode],
      quota,
      quotaName: QUOTA_NAMES[quota],
      tatkalChargePaise: pricing.tatkalChargePaise,
      ...(quota === "PT" ? { premiumPct: pricing.premiumPct } : {}),
      ...(current ? { currentBooking: true } : {}),
      distanceKm: seg.b.distanceKm - seg.a.distanceKm,
    },
    passengers: input.passengers.map((p, i) => ({ ...p, seatId: undefined, allocation: allocations[i] })),
    fare,
    couponCode: coupon ? coupon.coupon!.code : null,
    couponReserved: !!coupon,
    holdId: null,
    inventoryReserved: true,
    berthRule,
    idProof,
    insurance,
    ...(input.alternateOk && quota === "GN" && allocations.some((a) => a.status === "WL") ? { alternateOk: true } : {}),
    ...queueFields(invRef.id, allocations, times.departureEpoch, ctx.now),
  };
}

async function buildBusBooking(tx: Transaction, ctx: CallContext, input: BusBookingInput, expiresAt: number): Promise<BuiltBooking> {
  const holdRef = db().collection("seatHolds").doc(input.holdId);
  const holdSnap = await tx.get(holdRef);
  if (!holdSnap.exists) fail("not-found", "Your seat selection has expired. Please select seats again.");
  const hold = holdSnap.data()!;
  if (hold.uid !== ctx.uid) fail("permission-denied", "This seat hold belongs to another account.");
  if (hold.status !== "ACTIVE" || hold.expiresAt <= ctx.now) fail("deadline-exceeded", "Your seat hold has expired. Please select seats again.");

  const bus = await loadBus(hold.busId, tx);
  const invRef = db().collection("busInventory").doc(busInventoryId(hold.busId, hold.date));
  const invSnap = await tx.get(invRef);
  const coupon = await readCoupon(tx, input.couponCode, ctx.uid!);
  const inv = readInventory(invSnap, hold.busId, hold.date);
  const layout = layoutOf(bus);
  const { fees } = await getSettings();

  const heldSeats = new Set<string>(hold.seatIds);
  const paxSeats = input.passengers.map((p) => p.seatId);
  if (paxSeats.length !== heldSeats.size || new Set(paxSeats).size !== paxSeats.length || !paxSeats.every((s) => heldSeats.has(s)))
    fail("invalid-argument", "Each held seat must be assigned to exactly one passenger.");
  for (const seat of paxSeats) {
    const h = inv.holds[seat];
    if (inv.booked[seat] || !isActiveHold(h, ctx.now) || h.holdId !== input.holdId)
      fail("aborted", `Seat ${seat} is no longer held for you. Please select seats again.`);
  }
  for (const p of input.passengers)
    if (bus.ladiesSeats.includes(p.seatId) && p.gender !== "F") fail("invalid-argument", `Seat ${p.seatId} is reserved for women passengers.`);
  // Passengers board in the start city or at a town on the way, and get off at a later town or the end.
  const leg = busFareShare(bus, input.boardingPointId, input.droppingPointId);
  if (!leg) fail("invalid-argument", "Select a valid boarding and dropping point.");
  const { kind: _bk, ...boarding } = leg!.boarding;
  const { kind: _dk, ...dropping } = leg!.dropping;
  const j = busJourney(bus, hold.date, boarding.cityId, dropping.cityId)!;
  if (busPointEpoch(hold.date, boarding) <= ctx.now) fail("failed-precondition", "The bus has already left your boarding point.");

  // Tatkal seats are reserved by the server (reserveBusTatkal); the booking's quota comes from the hold.
  const quota: Quota = hold.quota === "TQ" ? "TQ" : "GN";
  if ((input.quota ?? quota) !== quota) fail("invalid-argument", quota === "TQ" ? "These are Tatkal seats." : "These seats were not reserved through Tatkal.");
  const tatkalPerSeat = quota === "TQ" ? Math.round(busTatkalRulesFor(bus).chargeRupees * 100) : 0;
  const basePaise = paxSeats.reduce((sum, s) => sum + seatPricePaise(bus, layout, s, leg!.share) + tatkalPerSeat, 0);
  let discount = 0;
  if (coupon) {
    const ev = evaluateCoupon(coupon.coupon, { mode: "bus", basePaise, now: ctx.now, userRedemptions: coupon.userCount });
    if (!ev.ok) fail("failed-precondition", ev.reason ?? "Coupon is not valid.");
    discount = ev.discountPaise;
  }

  const idProof = await idProofOf(input);
  const insurance = await chooseInsurance("bus", input.insurance, insurablePositions(input.passengers));

  // Writes: extend the hold so it covers the payment window.
  const holds = { ...inv.holds };
  for (const seat of paxSeats) holds[seat] = { ...holds[seat], expiresAt };
  tx.update(invRef, { holds, updatedAt: FieldValue.serverTimestamp() });
  tx.update(holdRef, { expiresAt, bookingPending: true });
  if (coupon) reserveCoupon(tx, coupon);

  const departureEpoch = busPointEpoch(hold.date, boarding);
  const arrivalEpoch = busPointEpoch(hold.date, dropping);
  return {
    isDemo: bus.isDemo,
    provider: bus.provider,
    journey: {
      busId: bus.id,
      operatorName: bus.operatorName,
      busName: bus.name,
      fleetNo: bus.fleetNo,
      acType: bus.acType,
      seatType: bus.seatType,
      fromCityId: j.fromCityId,
      fromCity: getCity(j.fromCityId)?.name ?? j.fromCityId,
      toCityId: j.toCityId,
      toCity: getCity(j.toCityId)?.name ?? j.toCityId,
      journeyDate: hold.date,
      departure: boarding.time,
      arrival: dropping.time,
      departureEpoch,
      arrivalEpoch,
      durationMin: Math.round((arrivalEpoch - departureEpoch) / 60000),
      boardingPoint: boarding,
      droppingPoint: dropping,
      seatIds: paxSeats,
      quota,
      quotaName: QUOTA_NAMES[quota],
      tatkalChargePaise: tatkalPerSeat,
    },
    passengers: input.passengers.map((p) => ({ ...p, berthPreference: undefined })),
    fare: addInsurance(computeTotals(
      basePaise,
      fees,
      discount,
      coupon && discount > 0 ? coupon.coupon!.code : null,
      `Base fare${tatkalPerSeat ? ` incl. Tatkal ${formatINR(tatkalPerSeat)} per seat` : ""} (${paxSeats.length} seat${paxSeats.length > 1 ? "s" : ""})`,
    ), insurance),
    couponCode: coupon ? coupon.coupon!.code : null,
    couponReserved: !!coupon,
    holdId: input.holdId,
    inventoryReserved: true,
    idProof,
    insurance,
  };
}

// ───────────── inventory release (inside transactions) ─────────────

/** Reads what is needed to release a booking's inventory; returns a function that performs the writes. */
async function planRelease(tx: Transaction, bookingId: string, b: BookingDoc, now: number): Promise<() => Movement[]> {
  if (!b.inventoryReserved) return () => [];
  if (b.mode === "bus") {
    const j = b.journey as unknown as { busId: string; journeyDate: string; seatIds: string[] };
    const invRef = db().collection("busInventory").doc(busInventoryId(j.busId, j.journeyDate));
    const invSnap = await tx.get(invRef);
    const inv = readInventory(invSnap, j.busId, j.journeyDate);
    return () => {
      const booked = Object.fromEntries(Object.entries(inv.booked).filter(([, id]) => id !== bookingId));
      const holds = Object.fromEntries(Object.entries(inv.holds).filter(([, h]) => h.holdId !== b.holdId && h.expiresAt > now));
      // update() replaces the whole maps; set(merge) would deep-merge and keep the removed seats.
      if (invSnap.exists) tx.update(invRef, { booked, holds, updatedAt: FieldValue.serverTimestamp() });
      if (b.holdId) tx.set(db().collection("seatHolds").doc(b.holdId), { status: "RELEASED", releasedAt: FieldValue.serverTimestamp() }, { merge: true });
      return [];
    };
  }
  const plan = await planTrainRelease(tx, bookingId, b, now);
  return () => {
    const moved = plan.apply(b.passengers.map((_, i) => i), null);
    tx.update(db().collection("bookings").doc(bookingId), { waitKey: null, chartAt: null });
    return moved;
  };
}

/**
 * Reads what is needed to give back berths of a train booking. `apply` performs the writes: it releases the
 * passengers at the given positions and moves the RAC/WL queue up. `remaining` is this booking with the passengers
 * who still travel, so those waiting on it can move up too (the caller writes that booking).
 *
 * After Tatkal has closed, a Tatkal berth that is given back goes to waiting Tatkal passengers first and then to
 * General, so it can still be sold.
 */
async function planTrainRelease(tx: Transaction, bookingId: string, b: BookingDoc, now: number) {
  const j = b.journey as unknown as { trainId: string; startDate: string; classCode: TrainClass; quota?: Quota; from: string; to: string };
  const leg: Leg = { from: j.from, to: j.to };
  const cls = j.classCode;
  const train = await loadTrain(j.trainId, tx);
  const booked: Quota = j.quota ?? "GN";
  const load = async (quota: Quota) => {
    const ref = db().collection("trainInventory").doc(trainInventoryId(j.trainId, j.startDate, cls, quota));
    const inv = inventoryFromSnap(await tx.get(ref), train, j.startDate, cls, true, quota, now);
    return { quota, ref, inv, queue: await readQueue(tx, ref.id, bookingId) };
  };
  const own = await load(stockOf(booked));
  const general = own.quota === "TQ" && own.inv.tatkalReleased ? await load("GN") : null;
  return {
    invId: own.ref.id,
    apply(positions: number[], remaining: QueueBooking | null): Movement[] {
      for (const i of positions) {
        const a = b.passengers[i]?.allocation;
        if (!a) continue;
        const seq = a.status === "CNF" ? berthSeq(a.coach, a.berth) : null;
        if (general && seq && holdsBerth(general.inv, seq, leg)) {
          const held = general.inv.booked;
          releaseAllocations(general.inv, [a], leg);
          if (general.inv.booked < held) own.inv.handedOver = Math.max(0, (own.inv.handedOver ?? 0) - 1);
        } else releaseInQuota(own.inv, booked, [a], leg, now);
      }
      const moved: Movement[] = [];
      const promote = (x: typeof own, extra: QueueBooking[]) => {
        const m = promoteQueue(x.inv, cls, x.inv.racLimit ?? racQuota(cls, x.inv.capacity), [...x.queue, ...extra], now);
        writeQueue(tx, x.queue, m);
        moved.push(...m);
      };
      // A freed berth goes to the first RAC passenger, and the first waitlisted passenger moves up to RAC.
      promote(own, remaining ? [remaining] : []);
      if (general) {
        handOverToGeneral(own.inv, general.inv, cls);
        promote(general, []);
        writeTrainInventory(tx, general.ref, j.trainId, j.startDate, cls, general.inv, "GN");
      }
      writeTrainInventory(tx, own.ref, j.trainId, j.startDate, cls, own.inv, own.quota);
      return moved;
    },
  };
}

// ───────────── payment finalisation ─────────────

export interface VerifiedPayment {
  provider: "demo" | "razorpay" | "upi_direct" | "counter";
  orderId: string | null;
  paymentId: string;
  amountPaise: number;
  method?: string | null;
}

/**
 * Confirms a booking after a VERIFIED payment. Idempotent: repeated callbacks/webhooks for the same payment are
 * no-ops. If inventory was lost (payment arrived after expiry and seats were re-sold) the booking becomes FAILED
 * and a full refund record is opened for review.
 */
export async function finalizeBooking(bookingId: string, pay: VerifiedPayment, now = Date.now()): Promise<{ status: string; alreadyProcessed: boolean }> {
  await getSettings();
  const bookingRef = db().collection("bookings").doc(bookingId);
  const paymentRef = db().collection("payments").doc(`${pay.provider}_${pay.paymentId}`);
  const out = await db().runTransaction(async (tx) => {
    const [bSnap, pSnap] = await Promise.all([tx.get(bookingRef), tx.get(paymentRef)]);
    if (!bSnap.exists) return fail("not-found", "Booking not found.");
    const b = bSnap.data() as BookingDoc;
    if (pSnap.exists) return { status: b.status, alreadyProcessed: true, b };

    const paymentRecord = {
      bookingId,
      reference: b.reference,
      uid: b.uid,
      provider: pay.provider,
      orderId: pay.orderId,
      paymentId: pay.paymentId,
      amountPaise: pay.amountPaise,
      method: pay.method ?? null,
      currency: "INR",
      isDemo: pay.provider === "demo",
      status: "CAPTURED",
      signatureVerified: pay.provider === "razorpay",
      createdAt: FieldValue.serverTimestamp(),
    };
    const openRefund = (reason: string) => {
      const refundRef = db().collection("refunds").doc();
      tx.set(refundRef, {
        bookingId,
        reference: b.reference,
        uid: b.uid,
        amountPaise: pay.amountPaise,
        status: "PENDING",
        reason,
        provider: pay.provider,
        paymentId: pay.paymentId,
        isDemo: pay.provider === "demo",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return refundRef.id;
    };

    if (b.status === "CONFIRMED" || b.status === "CANCELLED" || b.status === "FAILED") {
      // A second, different payment for an already-settled booking: keep it traceable and refund it.
      const refundId = openRefund("DUPLICATE_PAYMENT");
      tx.set(paymentRef, { ...paymentRecord, status: "CAPTURED_DUPLICATE", refundId });
      return { status: b.status, alreadyProcessed: true, b };
    }
    if (pay.amountPaise !== b.fare.totalPaise) {
      const refundId = openRefund("AMOUNT_MISMATCH");
      tx.set(paymentRef, { ...paymentRecord, status: "CAPTURED_MISMATCH", refundId });
      tx.update(bookingRef, {
        status: "FAILED",
        paymentStatus: "REFUND_PENDING",
        refund: { refundId, amountPaise: pay.amountPaise, status: "PENDING" },
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { status: "FAILED", alreadyProcessed: false, b };
    }

    // Re-validate inventory.
    let ok = true;
    let invWrite: (() => void) | null = null;
    let allocations: PassengerAllocation[] | null = null;
    if (b.mode === "bus") {
      const j = b.journey as unknown as { busId: string; journeyDate: string; seatIds: string[] };
      const invRef = db().collection("busInventory").doc(busInventoryId(j.busId, j.journeyDate));
      const inv = readInventory(await tx.get(invRef), j.busId, j.journeyDate);
      for (const seat of j.seatIds) {
        const bookedBy = inv.booked[seat];
        const h = inv.holds[seat];
        if (bookedBy && bookedBy !== bookingId) ok = false;
        else if (isActiveHold(h, now) && h.holdId !== b.holdId) ok = false;
      }
      if (ok) {
        const booked = { ...inv.booked };
        const holds = { ...inv.holds };
        for (const seat of j.seatIds) {
          booked[seat] = bookingId;
          delete holds[seat];
        }
        invWrite = () => {
          tx.set(invRef, { busId: j.busId, date: j.journeyDate, booked, holds, bookingOpen: inv.bookingOpen, updatedAt: FieldValue.serverTimestamp() });
          if (b.holdId) tx.set(db().collection("seatHolds").doc(b.holdId), { status: "CONVERTED", bookingId }, { merge: true });
        };
      }
    } else if (!b.inventoryReserved) {
      // Late payment after expiry: try to allocate again.
      const j = b.journey as unknown as { trainId: string; startDate: string; classCode: TrainClass; quota?: Quota; from: string; to: string };
      const train = await loadTrain(j.trainId, tx);
      const invRef = db().collection("trainInventory").doc(trainInventoryId(j.trainId, j.startDate, j.classCode, j.quota ?? "GN"));
      const inv = inventoryFromSnap(await tx.get(invRef), train, j.startDate, j.classCode, true, j.quota ?? "GN");
      const afterChart = isAfterChart(b.journey.departureEpoch, now);
      try {
        if (now >= b.journey.departureEpoch) fail("failed-precondition", "The train has already left.");
        allocations = allocateInQuota(inv, j.classCode, j.quota ?? "GN", b.passengers.map((p) => p.age), CHILD_FREE_AGE, {
          leg: { from: j.from, to: j.to },
          prefs: b.passengers.map((p) => p.berthPreference as string | undefined),
          // The chart is final: a berth that can't be confirmed any more is refunded instead.
          rule: afterChart && (b.berthRule ?? "NONE") === "NONE" ? "CONFIRMED" : (b.berthRule ?? "NONE"),
        }, true);
        const qf = queueFields(invRef.id, allocations, b.journey.departureEpoch, now);
        invWrite = () => {
          writeTrainInventory(tx, invRef, j.trainId, j.startDate, j.classCode, inv, j.quota ?? "GN");
          tx.update(bookingRef, qf);
        };
      } catch (e) {
        if (e instanceof AppError) ok = false;
        else throw e;
      }
    }

    if (!ok) {
      const refundId = openRefund("INVENTORY_UNAVAILABLE_AFTER_PAYMENT");
      tx.set(paymentRef, { ...paymentRecord, refundId });
      tx.update(bookingRef, {
        status: "FAILED",
        paymentStatus: "REFUND_PENDING",
        payment: { provider: pay.provider, orderId: pay.orderId, paymentId: pay.paymentId, paidAt: now },
        refund: { refundId, amountPaise: pay.amountPaise, status: "PENDING" },
        failureReason: "Seats were no longer available when the payment completed. A full refund is pending review.",
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { status: "FAILED", alreadyProcessed: false, b };
    }

    invWrite?.();
    tx.set(paymentRef, paymentRecord);
    tx.update(bookingRef, {
      status: "CONFIRMED",
      paymentStatus: "PAID",
      inventoryReserved: true,
      ...(allocations ? { passengers: b.passengers.map((p, i) => ({ ...p, allocation: allocations![i] })) } : {}),
      // Paid after its chart time had passed: the berths are final, there is no later chart to wait for.
      ...(!allocations && b.mode === "train" && b.chartAt == null && isAfterChart(b.journey.departureEpoch, now) ? { chartPrepared: true } : {}),
      payment: { provider: pay.provider, orderId: pay.orderId, paymentId: pay.paymentId, paidAt: now },
      confirmedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    return { status: "CONFIRMED", alreadyProcessed: false, b };
  });

  if (!out.alreadyProcessed) {
    const b = out.b;
    if (out.status === "CONFIRMED") {
      const provider = b.mode === "train" ? getTrainProvider() : getBusProvider();
      try {
        const res = await provider.bookTicket({ id: bookingId, reference: b.reference });
        await bookingRef.update({ providerRef: res.providerRef, providerSimulated: res.simulated });
      } catch (e) {
        logger.error("Provider booking failed", { bookingId, err: (e as Error).message });
      }
      await sendBookingConfirmation({ id: bookingId, uid: b.uid, reference: b.reference, mode: b.mode, isDemo: pay.provider === "demo", contact: b.contact, summary: summarize(b) });
      if (pay.provider !== "demo") {
        const j = b.journey as Record<string, unknown>;
        await recordBookingActivity({
          mode: b.mode,
          from: String(b.mode === "train" ? j.fromName : j.fromCity),
          to: String(b.mode === "train" ? j.toName : j.toCity),
          service: b.mode === "train" ? `${j.trainNumber} ${j.trainName}` : String(j.operatorName ?? "Surya bus"),
          travellers: b.passengers.length,
          at: now,
        });
      }
      await createNotification(b.uid, {
        type: "PAYMENT_SUCCESS",
        title: "Payment received",
        body: `${formatINR(pay.amountPaise)} received for ${b.reference}${pay.provider === "demo" ? " (demo payment — no money was charged)" : ""}.`,
        bookingId,
      });
    } else {
      await createNotification(b.uid, {
        type: "BOOKING_FAILED",
        title: "Booking could not be completed",
        body: `Payment for ${b.reference} was received but the booking could not be completed. A refund is pending review.`,
        bookingId,
      });
    }
  }
  return { status: out.status, alreadyProcessed: out.alreadyProcessed };
}

export function summarize(b: Pick<BookingDoc, "mode" | "journey" | "passengers">): string {
  const j = b.journey as Record<string, unknown>;
  const when = `${formatDateIST(String(j.journeyDate))} ${j.departure}`;
  return b.mode === "train"
    ? `${j.trainNumber} ${j.trainName} · ${j.from} → ${j.to} · ${when} · ${j.classCode} · ${b.passengers.length} passenger(s)`
    : `${j.operatorName} · ${j.fromCity} → ${j.toCity} · ${when} · Seats ${(j.seatIds as string[]).join(", ")}`;
}

export async function markPaymentFailed(bookingId: string, info: { provider: string; orderId?: string | null; paymentId?: string | null; reason: string }): Promise<void> {
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) return;
  const b = snap.data() as BookingDoc;
  if (b.status !== "PENDING_PAYMENT") return;
  await ref.update({ paymentStatus: "FAILED", lastPaymentError: info.reason.slice(0, 200), updatedAt: FieldValue.serverTimestamp() });
  await db()
    .collection("payments")
    .doc(`${info.provider}_${info.paymentId ?? info.orderId ?? Date.now()}_failed`)
    .set({
      bookingId,
      reference: b.reference,
      uid: b.uid,
      provider: info.provider,
      orderId: info.orderId ?? null,
      paymentId: info.paymentId ?? null,
      amountPaise: b.fare.totalPaise,
      status: "FAILED",
      reason: info.reason.slice(0, 200),
      isDemo: info.provider === "demo",
      createdAt: FieldValue.serverTimestamp(),
    });
  await createNotification(b.uid, {
    type: "PAYMENT_FAILED",
    title: "Payment failed",
    body: `Payment for ${b.reference} did not go through. You can retry before the booking window expires.`,
    bookingId,
  });
}

// ───────────── expiry ─────────────

export async function expireBooking(bookingId: string, now = Date.now()): Promise<boolean> {
  await getSettings();
  const ref = db().collection("bookings").doc(bookingId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return false;
    const b = snap.data() as BookingDoc;
    if (b.status !== "PENDING_PAYMENT" || b.expiresAt > now) return false;
    // The customer has paid by UPI and sent the UTR: keep the berths until an admin approves or rejects it.
    if ((b.paymentStatus as string) === "AWAITING_VERIFICATION") return false;
    const apply = await planRelease(tx, bookingId, b, now);
    const moved = apply();
    if (b.couponReserved && b.couponCode) releaseCoupon(tx, b.couponCode, b.uid);
    tx.update(ref, { status: "EXPIRED", inventoryReserved: false, couponReserved: false, updatedAt: FieldValue.serverTimestamp() });
    return moved;
  }).then(async (moved) => {
    if (moved === false) return false;
    void bookingChanged(bookingId);
    await notifyMovements(moved.filter((m) => m.bookingId !== bookingId));
    return true;
  });
}

export async function expireStaleBookings(now = Date.now()): Promise<{ bookings: number; holds: number }> {
  const stale = await db().collection("bookings").where("status", "==", "PENDING_PAYMENT").where("expiresAt", "<=", now).limit(200).get();
  let bookings = 0;
  for (const d of stale.docs) if (await expireBooking(d.id, now).catch(() => false)) bookings++;
  const holds = await db().collection("seatHolds").where("status", "==", "ACTIVE").where("expiresAt", "<=", now).limit(300).get();
  let released = 0;
  for (const h of holds.docs) {
    await db()
      .runTransaction(async (tx) => {
        const hs = await tx.get(h.ref);
        const hd = hs.data();
        if (!hd || hd.status !== "ACTIVE" || hd.expiresAt > now) return;
        const invRef = db().collection("busInventory").doc(busInventoryId(hd.busId, hd.date));
        const invSnap = await tx.get(invRef);
        const inv = readInventory(invSnap, hd.busId, hd.date);
        const remaining = Object.fromEntries(Object.entries(inv.holds).filter(([, e]) => e.holdId !== h.id && e.expiresAt > now));
        if (invSnap.exists) tx.update(invRef, { holds: remaining });
        tx.update(h.ref, { status: "EXPIRED" });
        released++;
      })
      .catch((e) => logger.warn("Hold expiry failed", { holdId: h.id, err: (e as Error).message }));
  }
  return { bookings, holds: released };
}

// ───────────── cancellation ─────────────

type RefundRules = Awaited<ReturnType<typeof getSettings>>["cancellation"];

/** Positions of the passengers still travelling on a ticket. */
export const activePassengers = (b: BookingDoc) => b.passengers.flatMap((p, i) => (p.allocation?.status === "CAN" ? [] : [i]));

/** Everything paid, fees and insurance included, less what was paid for passengers cancelled earlier. */
function refundInFull(b: BookingDoc): number {
  const earlier = b.passengers.flatMap((p, i) => (p.allocation?.status === "CAN" ? [i] : []));
  return b.payment ? b.fare.totalPaise - netFareOf(b, earlier) - premiumFor(b, earlier) : 0;
}

/** Fare after discount paid for the passengers at these positions (fees excluded). */
export function netFareOf(b: BookingDoc, positions: number[]): number {
  const shares = passengerShares(Math.max(0, b.fare.basePaise - b.fare.discountPaise), b.passengers.map((p) => p.age), b.fare);
  return positions.reduce((n, i) => n + shares[i]!, 0);
}

/** Surya moved this ticket to another train, so until that leaves it can be cancelled for everything paid. */
const cancelsFree = (b: BookingDoc, now: number) => !!b.freeCancel && now < b.journey.departureEpoch;

function refundQuoteFor(b: BookingDoc, now: number, rules: RefundRules, positions: number[]) {
  if (cancelsFree(b, now))
    return { allowed: true, refundPaise: netFareOf(b, positions) + premiumFor(b, positions), refundPercent: 100, cancellationChargePaise: 0, slab: null, hoursBeforeDeparture: (b.journey.departureEpoch - now) / 3_600_000, reason: undefined };
  if (b.mode === "bus")
    return computeRefund(rules, { mode: "bus", basePaise: b.fare.basePaise, discountPaise: b.fare.discountPaise, departureEpoch: b.journey.departureEpoch, now, chargeablePassengers: chargeablePassengers(b.passengers.map((p) => p.age)) });
  const j = b.journey as { classCode?: TrainClass; quota?: Quota };
  return computeTrainRefund(rules, {
    basePaise: b.fare.basePaise,
    discountPaise: b.fare.discountPaise,
    departureEpoch: b.journey.departureEpoch,
    now,
    classCode: j.classCode,
    tatkal: j.quota === "TQ" || j.quota === "PT",
    passengers: b.passengers.map((p) => ({ age: p.age, status: p.allocation?.status })),
    concessions: b.fare.concessions,
    selected: positions,
  });
}

/**
 * Which passengers a cancellation covers. Without a selection it is everyone still travelling. A part of the ticket
 * can only be cancelled on a confirmed train booking, and someone aged 12 or over has to stay on it.
 */
function cancellationScope(b: BookingDoc, selection: number[] | undefined, claim = false): { positions: number[]; whole: boolean } {
  const active = activePassengers(b);
  if (!selection) return { positions: active, whole: true };
  if (claim) {
    // An approved claim covers whoever did not travel, so the rules about who may stay on the ticket don't apply.
    const positions = selection.filter((i) => active.includes(i));
    if (!positions.length) fail("failed-precondition", "These passengers are no longer on the ticket. Reject the claim instead.");
    return { positions, whole: positions.length === active.length };
  }
  const positions = [...new Set(selection)].sort((x, y) => x - y);
  if (!positions.length || positions.some((i) => !b.passengers[i])) fail("invalid-argument", "Select the passengers to cancel.");
  if (positions.some((i) => !active.includes(i))) fail("failed-precondition", "One of these passengers has already been cancelled. Refresh the page and try again.");
  if (positions.length === active.length) return { positions, whole: true };
  if (b.mode !== "train") fail("failed-precondition", "Seats on a bus booking can't be cancelled one by one. Cancel the whole booking instead.");
  if (b.status !== "CONFIRMED") fail("failed-precondition", "Passengers can be cancelled one by one only after the ticket is confirmed.");
  if (!active.some((i) => !positions.includes(i) && b.passengers[i]!.age >= MIN_LEAD_ADULT_AGE))
    fail("failed-precondition", `A passenger aged ${MIN_LEAD_ADULT_AGE} or over must stay on the ticket. Cancel the whole ticket instead.`);
  if (b.journey.quota === "HP" && positions.includes(0)) fail("failed-precondition", "The companion can't travel alone in the Disability quota. Cancel the whole ticket instead.");
  return { positions, whole: false };
}

const isBookingAdmin = (ctx: CallContext) => ctx.role === "super_admin" || ctx.role === "ops_admin";

export async function quoteCancellation(ctx: CallContext, bookingId: string, asAdmin = false, passengers?: number[]) {
  const snap = await db().collection("bookings").doc(bookingId).get();
  if (!snap.exists) return fail("not-found", "Booking not found.");
  const b = snap.data() as BookingDoc;
  // Return the same error for "not yours" and "does not exist" so booking ids cannot be probed (IDOR).
  if (b.uid !== ctx.uid && !(asAdmin && isBookingAdmin(ctx))) return fail("not-found", "Booking not found.");
  const { cancellation } = await getSettings();
  if (b.status !== "CONFIRMED") return { allowed: false, reason: "Only confirmed bookings can be cancelled.", refundPaise: 0 };
  const { positions, whole } = cancellationScope(b, passengers);
  const q = refundQuoteFor(b, ctx.now, cancellation, positions);
  // Insurance is not refunded when the customer cancels, unless Surya changed their train.
  const premium = premiumFor(b, positions);
  const kept = cancelsFree(b, ctx.now) ? 0 : premium;
  const fees = b.fare.convenienceFeePaise + b.fare.taxPaise;
  if (cancelsFree(b, ctx.now) && whole) {
    const paid = refundInFull(b);
    return { ...q, refundPaise: paid, whole, nonRefundablePaise: 0, totalPaidPaise: paid, rules: cancellation[b.mode] };
  }
  // For part of a ticket: what was paid for those passengers. The booking fee covers the whole ticket and stays with it.
  return {
    ...q,
    whole,
    nonRefundablePaise: (whole ? fees : 0) + kept,
    totalPaidPaise: b.mode === "bus" ? b.fare.totalPaise : netFareOf(b, positions) + (whole ? fees : 0) + premium,
    rules: cancellation[b.mode],
  };
}

/** An approved refund claim: the refund is the amount the admin approved, not the one from the cancellation rules. */
export interface ApprovedClaim {
  id: string;
  refundPaise: number;
  note: string | null;
}

/** Checks a claim can still be approved, and that its refund and the ticket's other refunds stay within what was paid. */
async function readApprovedClaim(tx: Transaction, bookingId: string, b: BookingDoc, claim: ApprovedClaim): Promise<void> {
  const snap = await tx.get(db().collection("refundClaims").doc(claim.id));
  if (snap.data()?.status !== "PENDING" || b.claim?.id !== claim.id) fail("failed-precondition", "This claim has already been decided or withdrawn.");
  if (b.status !== "CONFIRMED" || !b.payment) fail("failed-precondition", "This ticket is no longer active. Reject the claim instead.");
  const refunds = await tx.get(db().collection("refunds").where("bookingId", "==", bookingId));
  const elsewhere = refunds.docs.filter((d) => d.data().paymentId === b.payment!.paymentId).reduce((n, d) => n + Number(d.data().amountPaise ?? 0), 0);
  if (claim.refundPaise > b.fare.totalPaise - elsewhere) fail("invalid-argument", `The refund can be at most ${formatINR(Math.max(0, b.fare.totalPaise - elsewhere))}, which is what is left of the payment.`);
}

/** Marks a claim approved and returns the booking's new claim field. */
function settleClaim(tx: Transaction, ctx: CallContext, b: BookingDoc, claim: ApprovedClaim, refundId: string | null): { claim: BookingClaim } {
  tx.update(db().collection("refundClaims").doc(claim.id), { status: "APPROVED", refundPaise: claim.refundPaise, refundId, note: claim.note, decidedAt: ctx.now, decidedBy: ctx.uid, updatedAt: FieldValue.serverTimestamp() });
  return { claim: { ...b.claim!, status: "APPROVED", refundPaise: claim.refundPaise, note: claim.note, decidedAt: ctx.now } };
}

export async function cancelBooking(ctx: CallContext, bookingId: string, reason: string, asAdmin = false, opts: { fullRefund?: boolean; passengers?: number[]; claim?: ApprovedClaim } = {}) {
  const ref = db().collection("bookings").doc(bookingId);
  const { cancellation } = await getSettings();
  const res = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return fail("not-found", "Booking not found.");
    const b = snap.data() as BookingDoc;
    if (b.uid !== ctx.uid && !(asAdmin && isBookingAdmin(ctx))) return fail("not-found", "Booking not found.");
    if (opts.claim) await readApprovedClaim(tx, bookingId, b, opts.claim);
    if (b.status === "CANCELLED") return { b, refundPaise: b.refund?.amountPaise ?? 0, refundId: b.refund?.refundId ?? null, already: true };
    if (b.status !== "CONFIRMED" && b.status !== "PENDING_PAYMENT") return fail("failed-precondition", "This booking cannot be cancelled.");

    const { positions, whole } = cancellationScope(b, opts.passengers, !!opts.claim);
    if (!whole) return cancelPassengers(tx, ctx, ref, b, positions, reason, cancellation, opts.claim);

    const apply = await planRelease(tx, bookingId, b, ctx.now);
    let refundPaise = 0;
    let refundId: string | null = null;
    let quote = null;
    if (opts.claim) refundPaise = opts.claim.refundPaise;
    else if (b.status === "CONFIRMED" && opts.fullRefund) {
      // Surya cancelled the journey (e.g. a timetable change).
      refundPaise = refundInFull(b);
    } else if (b.status === "CONFIRMED" && cancelsFree(b, ctx.now)) {
      refundPaise = refundInFull(b);
    } else if (b.status === "CONFIRMED") {
      quote = refundQuoteFor(b, ctx.now, cancellation, positions);
      if (!quote.allowed) fail("failed-precondition", quote.reason ?? "This booking can no longer be cancelled.");
      refundPaise = quote.refundPaise;
    }
    // Writes
    const moved = apply();
    if (b.status === "PENDING_PAYMENT" && b.couponReserved && b.couponCode) releaseCoupon(tx, b.couponCode, b.uid);
    refundId = openCancellationRefund(tx, bookingId, b, refundPaise, opts.claim ? `CLAIM_${b.claim!.reason}` : opts.fullRefund ? "TRAIN_WITHDRAWN" : b.uid === ctx.uid ? "CUSTOMER_CANCELLATION" : "ADMIN_CANCELLATION");
    const record = {
      at: ctx.now,
      byUid: ctx.uid,
      byRole: b.uid === ctx.uid && !opts.claim ? "customer" : ctx.role,
      ...(opts.claim ? { claimId: opts.claim.id } : {}),
      reason: reason.slice(0, 300),
      refundPaise,
      refundPercent: opts.claim ? Math.min(100, Math.round((refundPaise / Math.max(1, b.fare.totalPaise)) * 100)) : opts.fullRefund || cancelsFree(b, ctx.now) ? 100 : (quote?.refundPercent ?? 0),
      hoursBeforeDeparture: quote ? Math.round(quote.hoursBeforeDeparture * 10) / 10 : null,
    };
    tx.update(ref, {
      status: "CANCELLED",
      paymentStatus: b.status === "CONFIRMED" ? (refundPaise > 0 ? "REFUND_PENDING" : b.paymentStatus) : "PENDING",
      inventoryReserved: false,
      couponReserved: false,
      cancellation: record,
      refund: refundId ? { refundId, amountPaise: refundPaise, status: "PENDING" } : (b.partialCancellations?.length ? (b.refund ?? null) : null),
      ...(opts.claim ? settleClaim(tx, ctx, b, opts.claim, refundId) : closeOpenClaim(tx, b, ctx.now)),
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(db().collection("cancellationAudit").doc(), { bookingId, reference: b.reference, uid: b.uid, ...record, previousStatus: b.status, createdAt: FieldValue.serverTimestamp() });
    if (b.uid !== ctx.uid)
      writeAudit(ctx, { action: "booking.cancel", entityType: "booking", entityId: bookingId, before: { status: b.status }, after: { status: "CANCELLED", refundPaise }, note: reason }, tx);
    return { b, refundPaise, refundId, already: false, moved };
  });
  if ("cancelled" in res) {
    // Part of the ticket: the booking stays confirmed for the others.
    await notifyMovements(res.moved);
    const who = res.cancelled.map((i) => res.b.passengers[i]!.name).join(", ");
    await createNotification(res.b.uid, {
      type: "BOOKING_CANCELLED",
      title: opts.claim ? `Refund claim approved for ${res.b.reference}` : `${res.cancelled.length === 1 ? "A passenger was" : `${res.cancelled.length} passengers were`} cancelled on ${res.b.reference}`,
      body: `${who} can no longer travel on this ticket. The others are still booked. ${res.refundPaise > 0 ? `A refund of ${formatINR(res.refundPaise)} is pending.` : "No refund is due for this cancellation."}`,
      bookingId,
    });
    await deliverPartialCancellation(bookingId).catch(() => undefined);
    return { status: "CONFIRMED", refundPaise: res.refundPaise, refundId: res.refundId, cancelledPassengers: res.cancelled };
  }
  if (!res.already) {
    if ("moved" in res && res.moved) await notifyMovements(res.moved);
    const provider = res.b.mode === "train" ? getTrainProvider() : getBusProvider();
    await provider
      .cancelTicket({ id: bookingId, providerRef: res.b.providerRef })
      .catch((e) => logger.error("Provider cancel failed", { bookingId, err: (e as Error).message }));
    await createNotification(res.b.uid, {
      type: "BOOKING_CANCELLED",
      title: opts.claim ? `Refund claim approved for ${res.b.reference}` : `Booking ${res.b.reference} cancelled`,
      body:
        res.refundPaise > 0
          ? `A refund of ${formatINR(res.refundPaise)} is pending. We will notify you when it has been sent.`
          : "No refund is applicable for this cancellation.",
      bookingId,
      push: { kind: "cancelled", ref: res.b.reference, refundPaise: res.refundPaise },
    });
    if (res.b.mode === "train") await dropMealOrders({ bookingId }, "Ticket cancelled");
    await deliverCancellation(bookingId).catch(() => undefined);
  }
  return { status: "CANCELLED", refundPaise: res.refundPaise, refundId: res.refundId };
}

/** Opens a refund for a cancellation. Returns its id, or null when nothing is due. */
function openCancellationRefund(tx: Transaction, bookingId: string, b: BookingDoc, amountPaise: number, reason: string): string | null {
  if (amountPaise <= 0 || !b.payment) return null;
  const ref = db().collection("refunds").doc();
  tx.set(ref, {
    bookingId,
    reference: b.reference,
    uid: b.uid,
    amountPaise,
    status: "PENDING",
    reason,
    provider: b.payment.provider,
    paymentId: b.payment.paymentId,
    isDemo: b.payment.provider === "demo",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return ref.id;
}

/**
 * Cancels some passengers of a confirmed train ticket (inside the cancellation's transaction): their berths or
 * places go to the queue, their share of the fare is refunded by the usual rules, and the others keep travelling.
 */
async function cancelPassengers(tx: Transaction, ctx: CallContext, ref: DocumentReference, b: BookingDoc, positions: number[], reason: string, rules: RefundRules, claim?: ApprovedClaim) {
  const plan = await planTrainRelease(tx, ref.id, b, ctx.now);
  const quote = claim ? null : refundQuoteFor(b, ctx.now, rules, positions);
  if (quote && !quote.allowed) fail("failed-precondition", quote.reason ?? "These passengers can no longer be cancelled.");
  const refundPaise = claim ? claim.refundPaise : quote!.refundPaise;

  // Cancelled passengers stay listed on the ticket, marked CAN, without a berth.
  const passengers = b.passengers.map((p, i) => {
    if (!positions.includes(i)) return { ...p };
    const allocation: PassengerAllocation = { status: "CAN", label: "CAN", bookingLabel: p.allocation?.bookingLabel ?? p.allocation?.label ?? "—" };
    return { ...p, allocation };
  });
  const moved = plan.apply(positions, {
    id: ref.id,
    ref,
    uid: b.uid,
    reference: b.reference,
    status: b.status,
    createdAtMs: 0,
    passengers,
    departureEpoch: b.journey.departureEpoch,
    leg: { from: String(b.journey.from), to: String(b.journey.to) },
  });
  const refundId = openCancellationRefund(tx, ref.id, b, refundPaise, claim ? `CLAIM_${b.claim!.reason}` : b.uid === ctx.uid ? "CUSTOMER_PARTIAL_CANCELLATION" : "ADMIN_PARTIAL_CANCELLATION");
  const record: PartialCancellation = {
    at: ctx.now,
    passengers: positions,
    reason: reason.slice(0, 300),
    byUid: ctx.uid,
    byRole: b.uid === ctx.uid && !claim ? "customer" : ctx.role,
    refundPaise,
    refundId,
    ...(claim ? { claimId: claim.id } : {}),
  };
  tx.update(ref, {
    passengers,
    ...(b.waitKey && !passengers.some((p) => isQueued(p.allocation)) ? { waitKey: null } : {}),
    ...(refundId ? { paymentStatus: "REFUND_PENDING", refund: { refundId, amountPaise: refundPaise, status: "PENDING" } } : {}),
    // The photo ID belonged to someone who no longer travels: any passenger's ID is then checked on board.
    ...(b.idProof && positions.includes(b.idProof.passenger) ? { idProof: null } : {}),
    partialCancellations: FieldValue.arrayUnion(record),
    ...(claim ? settleClaim(tx, ctx, b, claim, refundId) : closeOpenClaim(tx, b, ctx.now)),
    updatedAt: FieldValue.serverTimestamp(),
  });
  tx.set(db().collection("cancellationAudit").doc(), { bookingId: ref.id, reference: b.reference, uid: b.uid, ...record, previousStatus: b.status, createdAt: FieldValue.serverTimestamp() });
  if (b.uid !== ctx.uid)
    writeAudit(ctx, { action: "booking.cancelPassengers", entityType: "booking", entityId: ref.id, before: { passengers: activePassengers(b).length }, after: { cancelled: positions, refundPaise }, note: reason }, tx);
  return { b, refundPaise, refundId, already: false, moved, cancelled: positions };
}

// ───────────── public status lookup ─────────────

/** Booking status by reference + the contact email/phone on the booking. Returns no passenger names. */
export async function lookupBooking(reference: string, contact: string) {
  const snap = await db().collection("bookings").where("reference", "==", reference.trim().toUpperCase()).limit(1).get();
  const notFound = () => fail("not-found", "No booking matches these details.");
  if (snap.empty) return notFound();
  const b = snap.docs[0].data() as BookingDoc;
  const c = contact.trim().toLowerCase();
  const digits = c.replace(/\D/g, "").slice(-10);
  const matches = c === b.contact.email.toLowerCase() || (digits.length === 10 && digits === b.contact.phone);
  if (!matches) return notFound();
  const j = b.journey as Record<string, unknown>;
  return {
    reference: b.reference,
    pnr: b.pnr ?? null,
    mode: b.mode,
    status: b.status,
    paymentStatus: b.paymentStatus,
    isDemo: b.isDemo,
    journey:
      b.mode === "train"
        ? { trainNumber: j.trainNumber, trainName: j.trainName, from: j.from, fromName: j.fromName, to: j.to, toName: j.toName, journeyDate: j.journeyDate, departure: j.departure, arrival: j.arrival, classCode: j.classCode }
        : { operatorName: j.operatorName, fromCity: j.fromCity, toCity: j.toCity, journeyDate: j.journeyDate, departure: j.departure, arrival: j.arrival, seatCount: (j.seatIds as string[]).length },
    passengers: b.passengers.map((p, i) => ({ index: i + 1, status: p.allocation?.label ?? (p.seatId ? `Seat ${p.seatId}` : "—") })),
  };
}

/**
 * After a timetable change: cancels every ticket on a train that no longer runs on the ticket's journey (its
 * start date is after the train's last day of service), with a full refund (fees included) and an email to the
 * passenger. Safe to run again: cancelled tickets are skipped, and so are the bookings in `except`.
 */
export async function cancelBookingsOnEndedTrains(ctx: CallContext, except: ReadonlySet<string> = new Set()): Promise<{ cancelled: number; refundedPaise: number; failed: string[] }> {
  const ended = new Map<string, string>();
  for (const d of (await db().collection("trains").get()).docs) {
    const end = (d.data() as { serviceEndDate?: string | null }).serviceEndDate;
    if (end) ended.set(d.id, end);
  }
  const out = { cancelled: 0, refundedPaise: 0, failed: [] as string[] };
  if (!ended.size) return out;
  const snap = await db().collection("bookings").where("mode", "==", "train").get();
  for (const d of snap.docs) {
    const b = d.data() as BookingDoc;
    if (except.has(d.id) || (b.status !== "CONFIRMED" && b.status !== "PENDING_PAYMENT")) continue;
    const j = b.journey as { trainId?: string; startDate?: string; journeyDate: string };
    const end = j.trainId ? ended.get(j.trainId) : undefined;
    if (!end || (j.startDate ?? j.journeyDate) <= end) continue;
    try {
      const r = await cancelBooking(ctx, d.id, `Timetable change: this train no longer runs after ${formatDateIST(end)}. Full refund, fees included.`, true, { fullRefund: true });
      out.cancelled++;
      out.refundedPaise += r.refundPaise ?? 0;
    } catch (e) {
      out.failed.push(`${b.reference}: ${(e as Error).message}`);
    }
  }
  return out;
}
