import { FieldValue, type Transaction, type DocumentReference } from "firebase-admin/firestore";
import { deliverCancellation } from "../notifications/messages";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";
import { fail, AppError } from "../lib/errors";
import { bookingReference, idempotentId } from "../lib/ids";
import { newPnr } from "./pnr";
import { getSettings } from "../lib/settings";
import { getRetimeFrom } from "../lib/timetable";
import { recordBookingActivity } from "../stats/activity";
import { CHART_LEAD_MS, notifyMovements, promoteQueue, queueFields, readQueue, writeQueue, type Movement } from "../trains/waitlist";
import type { CallContext } from "../lib/context";
import { writeAudit } from "../lib/audit";
import {
  addDays,
  CHILD_FREE_AGE,
  chargeablePassengers,
  computeRefund,
  computeTotals,
  evaluateCoupon,
  getCity,
  getStation,
  isTatkalClass,
  runsOn,
  QUOTA_NAMES,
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
  type BusBookingInput,
  type Coupon,
  type FareBreakdown,
  type Quota,
  type TrainBookingInput,
  type Train,
  type TrainClass,
  type TransportMode,
  trainForJourney,
  busFareShare,
  busPointEpoch,
} from "../shared";
import {
  allocatePassengers,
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
  type PassengerAllocation,
  type TrainInventoryState,
} from "../trains/service";
import { busInventoryId, busJourney, isActiveHold, layoutOf, loadBus, readInventory, seatPricePaise } from "../buses/service";
import { busTatkalRulesFor } from "../buses/tatkal";
import { createNotification, sendBookingConfirmation } from "../notifications/service";
import { getBusProvider, getTrainProvider } from "../providers/registry";
import { bookingChanged } from "../realtime/tatkal";

const MIN_LEAD_ADULT_AGE = 12;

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
): TrainPricing {
  const sf = smart
    ? smartTrainFare(train, input.classCode, input.from, input.to, smart.departureEpoch, smart.now, smart.rules)
    : { farePaise: trainSegmentFarePaise(train, input.classCode, input.from, input.to), pct: 0, reasons: [] as string[] };
  const fare = sf.farePaise;
  const tatkal = input.quota === "TQ" ? tatkalChargePaise(input.classCode, fare, tatkalRulesFor(train)) : 0;
  const per = fare + tatkal;
  const chargeable = chargeablePassengers(input.passengers.map((p) => p.age));
  const parts = [sf.pct ? `Smart Fare +${sf.pct}%` : null, tatkal ? `Tatkal ${formatINR(tatkal)}` : null].filter(Boolean);
  const label = `Base fare${parts.length ? ` incl. ${parts.join(" and ")}` : ""} (${chargeable} × ${formatINR(per)})`;
  return { basePaise: per * chargeable, perPassengerPaise: per, tatkalChargePaise: tatkal, smartFarePct: sf.pct, chargeable, label };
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

export interface QuoteInput {
  mode: TransportMode;
  couponCode?: string | null;
  trainId?: string;
  classCode?: TrainClass;
  quota?: Quota;
  date?: string;
  from?: string;
  to?: string;
  passengers?: { age: number }[];
  busId?: string;
  seatIds?: string[];
  boardingPointId?: string;
  droppingPointId?: string;
}

/** Server-side price quote (with optional coupon). The client never supplies amounts. */
export async function quoteBooking(ctx: CallContext, input: QuoteInput, opts: { counter?: boolean } = {}) {
  const settings = await getSettings();
  const smartRules = settings.smartFare;
  const fees = opts.counter ? { ...settings.fees, convenienceFeeFlatRupees: 0, convenienceFeePercent: 0 } : settings.fees;
  let basePaise = 0;
  let label = "Base fare";
  if (input.mode === "train") {
    const train = trainForJourney(await loadTrain(input.trainId!), input.from!, input.date ?? todayIST(ctx.now), await getRetimeFrom());
    if (!train.classes[input.classCode!]) fail("invalid-argument", "This class is not available on the selected train.");
    const seg = segment(train, input.from!, input.to!);
    if (!seg) return fail("invalid-argument", "Invalid journey for this train.");
    if (input.quota === "TQ" && !isTatkalClass(input.classCode!, tatkalRulesFor(train))) fail("invalid-argument", `Tatkal quota is not available in ${input.classCode}.`);
    const smart = input.date ? { departureEpoch: journeyTimes(train, seg.a, seg.b, input.date).departureEpoch, now: ctx.now, rules: smartRules } : null;
    const p = priceTrain(train, { classCode: input.classCode!, quota: input.quota, from: input.from!, to: input.to!, passengers: input.passengers ?? [] }, smart);
    basePaise = p.basePaise;
    label = p.label;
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
      basePaise,
      now: ctx.now,
      userRedemptions: (u?.data()?.count as number | undefined) ?? 0,
    });
    coupon = { code, ok: ev.ok, reason: ev.reason, discountPaise: ev.discountPaise };
    if (ev.ok) discount = ev.discountPaise;
  }
  return { fare: computeTotals(basePaise, fees, discount, coupon?.ok ? coupon.code : null, label), coupon };
}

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
  const payMinutes = input.quota === "TQ" ? (input.mode === "train" ? tatkalRules.train.holdMinutes : tatkalRules.bus.holdMinutes) : fees.paymentWindowMinutes;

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
    const expiresAt = ctx.now + payMinutes * 60000;
    const doc = input.mode === "train" ? await buildTrainBooking(tx, ctx, input) : await buildBusBooking(tx, ctx, input, expiresAt);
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

/** counter: sold by Surya staff (no convenience fee); useBlocked: confirm from berths held back for the counter. */
async function buildTrainBooking(tx: Transaction, ctx: CallContext, input: TrainBookingInput, opts: { counter?: boolean; useBlocked?: boolean } = {}): Promise<BuiltBooking> {
  const { fees, smartFare: smartRules } = await getSettings();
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
  if (quota === "TQ") assertTatkal(train, input.classCode, input.passengers.length, times.startDate, ctx.now);
  const invRef = db().collection("trainInventory").doc(trainInventoryId(train.id, times.startDate, input.classCode, quota));
  const schedRef = db().collection("schedules").doc(scheduleId("train", train.id, times.startDate));
  const [invSnap, schedSnap] = await Promise.all([tx.get(invRef), tx.get(schedRef)]);
  const coupon = await readCoupon(tx, input.couponCode, ctx.uid!);

  const s = schedSnap.data();
  const open = !(s?.bookingOpen === false || s?.cancelled === true);
  const inv = inventoryFromSnap(invSnap, train, times.startDate, input.classCode, open, quota, ctx.now);
  if (!inv.bookingOpen) fail("failed-precondition", "Bookings are closed for this train on the selected date.");

  const pricing = priceTrain(train, input, { departureEpoch: times.departureEpoch, now: ctx.now, rules: smartRules });
  let discount = 0;
  if (coupon) {
    const ev = evaluateCoupon(coupon.coupon, { mode: "train", basePaise: pricing.basePaise, now: ctx.now, userRedemptions: coupon.userCount });
    if (!ev.ok) fail("failed-precondition", ev.reason ?? "Coupon is not valid.");
    discount = ev.discountPaise;
  }
  if (opts.useBlocked && quota === "GN") {
    const need = input.passengers.filter((p) => p.age >= CHILD_FREE_AGE).length;
    inv.blocked = Math.max(0, (inv.blocked ?? 0) - Math.min(inv.blocked ?? 0, need));
  }
  const allocations = allocatePassengers(inv, input.classCode, input.passengers.map((p) => p.age), CHILD_FREE_AGE);
  if (times.departureEpoch - ctx.now <= CHART_LEAD_MS && allocations.some((a) => a.status === "WL"))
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
      distanceKm: seg.b.distanceKm - seg.a.distanceKm,
    },
    passengers: input.passengers.map((p, i) => ({ ...p, seatId: undefined, allocation: allocations[i] })),
    fare: computeTotals(
      pricing.basePaise,
      opts.counter ? { ...fees, convenienceFeeFlatRupees: 0, convenienceFeePercent: 0 } : fees,
      discount,
      coupon && discount > 0 ? coupon.coupon!.code : null,
      pricing.label,
    ),
    couponCode: coupon ? coupon.coupon!.code : null,
    couponReserved: !!coupon,
    holdId: null,
    inventoryReserved: true,
    ...queueFields(invRef.id, allocations, times.departureEpoch),
  };
}

export function writeTrainInventory(tx: Transaction, ref: DocumentReference, trainId: string, startDate: string, cls: TrainClass, inv: TrainInventoryState, quota: Quota = "GN") {
  tx.set(
    ref,
    {
      trainId,
      startDate,
      classCode: cls,
      quota,
      capacity: inv.capacity,
      booked: inv.booked,
      rac: inv.rac,
      wl: inv.wl,
      nextBerthSeq: inv.nextBerthSeq,
      freeBerths: inv.freeBerths ?? [],
      nextQueueSeq: inv.nextQueueSeq ?? 0,
      blocked: inv.blocked ?? 0,
      ...(inv.berthLimit !== undefined ? { berthLimit: inv.berthLimit } : {}),
      ...(inv.releaseAt !== undefined ? { releaseAt: inv.releaseAt } : {}),
      tatkalReleased: inv.tatkalReleased ?? false,
      simulated: true,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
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
    fare: computeTotals(
      basePaise,
      fees,
      discount,
      coupon && discount > 0 ? coupon.coupon!.code : null,
      `Base fare${tatkalPerSeat ? ` incl. Tatkal ${formatINR(tatkalPerSeat)} per seat` : ""} (${paxSeats.length} seat${paxSeats.length > 1 ? "s" : ""})`,
    ),
    couponCode: coupon ? coupon.coupon!.code : null,
    couponReserved: !!coupon,
    holdId: input.holdId,
    inventoryReserved: true,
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
  const j = b.journey as unknown as { trainId: string; startDate: string; classCode: TrainClass; quota?: Quota };
  const train = await loadTrain(j.trainId, tx);
  const invRef = db().collection("trainInventory").doc(trainInventoryId(j.trainId, j.startDate, j.classCode, j.quota ?? "GN"));
  const inv = inventoryFromSnap(await tx.get(invRef), train, j.startDate, j.classCode, true, j.quota ?? "GN");
  const queue = await readQueue(tx, invRef.id, bookingId);
  return () => {
    releaseAllocations(inv, b.passengers.map((p) => p.allocation).filter((a): a is PassengerAllocation => !!a));
    // A freed berth goes to the first RAC passenger, and the first waitlisted passenger moves up to RAC.
    const moved = promoteQueue(inv, j.classCode, inv.racLimit ?? racQuota(j.classCode, inv.capacity), queue, now);
    writeQueue(tx, queue, moved);
    writeTrainInventory(tx, invRef, j.trainId, j.startDate, j.classCode, inv, j.quota ?? "GN");
    tx.update(db().collection("bookings").doc(bookingId), { waitKey: null, chartAt: null });
    return moved;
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
      const j = b.journey as unknown as { trainId: string; startDate: string; classCode: TrainClass; quota?: Quota };
      const train = await loadTrain(j.trainId, tx);
      const invRef = db().collection("trainInventory").doc(trainInventoryId(j.trainId, j.startDate, j.classCode, j.quota ?? "GN"));
      const inv = inventoryFromSnap(await tx.get(invRef), train, j.startDate, j.classCode, true, j.quota ?? "GN");
      try {
        allocations = allocatePassengers(inv, j.classCode, b.passengers.map((p) => p.age), CHILD_FREE_AGE);
        const qf = queueFields(invRef.id, allocations, b.journey.departureEpoch);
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

function refundQuoteFor(b: BookingDoc, now: number, rules: Awaited<ReturnType<typeof getSettings>>["cancellation"]) {
  return computeRefund(rules, {
    mode: b.mode,
    basePaise: b.fare.basePaise,
    discountPaise: b.fare.discountPaise,
    departureEpoch: b.journey.departureEpoch,
    now,
    classCode: (b.journey as { classCode?: TrainClass }).classCode,
    chargeablePassengers: chargeablePassengers(b.passengers.map((p) => p.age)),
    waitlisted:
      b.mode === "train" &&
      b.passengers.some((p) => (p as { allocation?: PassengerAllocation }).allocation?.status !== "CHILD_NO_BERTH") &&
      b.passengers.every((p) => {
        const s = (p as { allocation?: PassengerAllocation }).allocation?.status;
        return s === "RAC" || s === "WL" || s === "CHILD_NO_BERTH";
      }),
    tatkalConfirmed:
      (b.journey as { quota?: Quota }).quota === "TQ" &&
      b.passengers.some((p) => (p as { allocation?: PassengerAllocation }).allocation?.status === "CNF"),
  });
}

const isBookingAdmin = (ctx: CallContext) => ctx.role === "super_admin" || ctx.role === "ops_admin";

export async function quoteCancellation(ctx: CallContext, bookingId: string, asAdmin = false) {
  const snap = await db().collection("bookings").doc(bookingId).get();
  if (!snap.exists) return fail("not-found", "Booking not found.");
  const b = snap.data() as BookingDoc;
  // Return the same error for "not yours" and "does not exist" so booking ids cannot be probed (IDOR).
  if (b.uid !== ctx.uid && !(asAdmin && isBookingAdmin(ctx))) return fail("not-found", "Booking not found.");
  const { cancellation } = await getSettings();
  if (b.status !== "CONFIRMED") return { allowed: false, reason: "Only confirmed bookings can be cancelled.", refundPaise: 0 };
  const q = refundQuoteFor(b, ctx.now, cancellation);
  return { ...q, nonRefundablePaise: b.fare.convenienceFeePaise + b.fare.taxPaise, totalPaidPaise: b.fare.totalPaise, rules: cancellation[b.mode] };
}

export async function cancelBooking(ctx: CallContext, bookingId: string, reason: string, asAdmin = false, opts: { fullRefund?: boolean } = {}) {
  const ref = db().collection("bookings").doc(bookingId);
  const { cancellation } = await getSettings();
  const res = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return fail("not-found", "Booking not found.");
    const b = snap.data() as BookingDoc;
    if (b.uid !== ctx.uid && !(asAdmin && isBookingAdmin(ctx))) return fail("not-found", "Booking not found.");
    if (b.status === "CANCELLED") return { b, refundPaise: b.refund?.amountPaise ?? 0, refundId: b.refund?.refundId ?? null, already: true };
    if (b.status !== "CONFIRMED" && b.status !== "PENDING_PAYMENT") return fail("failed-precondition", "This booking cannot be cancelled.");

    const apply = await planRelease(tx, bookingId, b, ctx.now);
    let refundPaise = 0;
    let refundId: string | null = null;
    let quote = null;
    if (b.status === "CONFIRMED" && opts.fullRefund) {
      // Surya cancelled the journey (e.g. a timetable change): everything paid is refunded, fees included.
      refundPaise = b.payment ? b.fare.totalPaise : 0;
    } else if (b.status === "CONFIRMED") {
      quote = refundQuoteFor(b, ctx.now, cancellation);
      if (!quote.allowed) fail("failed-precondition", quote.reason ?? "This booking can no longer be cancelled.");
      refundPaise = quote.refundPaise;
    }
    // Writes
    const moved = apply();
    if (b.status === "PENDING_PAYMENT" && b.couponReserved && b.couponCode) releaseCoupon(tx, b.couponCode, b.uid);
    if (refundPaise > 0 && b.payment) {
      const rRef = db().collection("refunds").doc();
      refundId = rRef.id;
      tx.set(rRef, {
        bookingId,
        reference: b.reference,
        uid: b.uid,
        amountPaise: refundPaise,
        status: "PENDING",
        reason: opts.fullRefund ? "TRAIN_WITHDRAWN" : b.uid === ctx.uid ? "CUSTOMER_CANCELLATION" : "ADMIN_CANCELLATION",
        provider: b.payment.provider,
        paymentId: b.payment.paymentId,
        isDemo: b.payment.provider === "demo",
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    }
    const record = {
      at: ctx.now,
      byUid: ctx.uid,
      byRole: b.uid === ctx.uid ? "customer" : ctx.role,
      reason: reason.slice(0, 300),
      refundPaise,
      refundPercent: opts.fullRefund ? 100 : (quote?.refundPercent ?? 0),
      hoursBeforeDeparture: quote ? Math.round(quote.hoursBeforeDeparture * 10) / 10 : null,
    };
    tx.update(ref, {
      status: "CANCELLED",
      paymentStatus: b.status === "CONFIRMED" ? (refundPaise > 0 ? "REFUND_PENDING" : b.paymentStatus) : "PENDING",
      inventoryReserved: false,
      couponReserved: false,
      cancellation: record,
      refund: refundId ? { refundId, amountPaise: refundPaise, status: "PENDING" } : null,
      updatedAt: FieldValue.serverTimestamp(),
    });
    tx.set(db().collection("cancellationAudit").doc(), { bookingId, reference: b.reference, uid: b.uid, ...record, previousStatus: b.status, createdAt: FieldValue.serverTimestamp() });
    if (b.uid !== ctx.uid)
      writeAudit(ctx, { action: "booking.cancel", entityType: "booking", entityId: bookingId, before: { status: b.status }, after: { status: "CANCELLED", refundPaise }, note: reason }, tx);
    return { b, refundPaise, refundId, already: false, moved };
  });
  if (!res.already) {
    if ("moved" in res && res.moved) await notifyMovements(res.moved);
    const provider = res.b.mode === "train" ? getTrainProvider() : getBusProvider();
    await provider
      .cancelTicket({ id: bookingId, providerRef: res.b.providerRef })
      .catch((e) => logger.error("Provider cancel failed", { bookingId, err: (e as Error).message }));
    await createNotification(res.b.uid, {
      type: "BOOKING_CANCELLED",
      title: `Booking ${res.b.reference} cancelled`,
      body:
        res.refundPaise > 0
          ? `A refund of ${formatINR(res.refundPaise)} is pending. We will notify you when it has been sent.`
          : "No refund is applicable for this cancellation.",
      bookingId,
    });
    await deliverCancellation(bookingId).catch(() => undefined);
  }
  return { status: "CANCELLED", refundPaise: res.refundPaise, refundId: res.refundId };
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
 * passenger. Safe to run again: cancelled tickets are skipped.
 */
export async function cancelBookingsOnEndedTrains(ctx: CallContext): Promise<{ cancelled: number; refundedPaise: number; failed: string[] }> {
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
    if (b.status !== "CONFIRMED" && b.status !== "PENDING_PAYMENT") continue;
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
