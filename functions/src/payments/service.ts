import { createHmac, timingSafeEqual } from "node:crypto";
import { deliverRefundUpdate } from "../notifications/messages";
import { FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { randomCode } from "../lib/ids";
import type { CallContext } from "../lib/context";
import { demoPaymentsEnabled, paymentMode } from "../lib/settings";
import { writeAuditAsync } from "../lib/audit";
import { finalizeBooking, markPaymentFailed, type BookingDoc } from "../bookings/service";
import { createNotification } from "../notifications/service";
import { formatINR } from "../shared";

const RZP_API = "https://api.razorpay.com/v1";

export function razorpayCreds() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !secret) return fail("failed-precondition", "Online payments are not configured yet. Please try again later.");
  return { keyId, secret };
}

export async function rzp<T>(path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<T> {
  const { keyId, secret } = razorpayCreds();
  const res = await fetch(`${RZP_API}${path}`, {
    method: init.method,
    headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${secret}`).toString("base64")}`, "Content-Type": "application/json" },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: { description?: string } };
  if (!res.ok) {
    logger.error("Razorpay API error", { path: path.replace(/pay_[A-Za-z0-9]+/, "pay_***"), status: res.status, description: json.error?.description });
    return fail("unavailable", "The payment provider could not process this request. Please try again.");
  }
  return json;
}

/** Constant-time HMAC-SHA256 hex comparison. */
export function verifyHmac(payload: string, signature: string, secret: string): boolean {
  const expected = createHmac("sha256", secret).update(payload).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(String(signature), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function ownedPendingBooking(ctx: CallContext, bookingId: string) {
  const ref = db().collection("bookings").doc(bookingId);
  const snap = await ref.get();
  if (!snap.exists) return fail("not-found", "Booking not found.");
  const b = snap.data() as BookingDoc & { razorpayOrderId?: string };
  if (b.uid !== ctx.uid) return fail("not-found", "Booking not found.");
  return { ref, b };
}

export async function createPaymentOrder(ctx: CallContext, bookingId: string) {
  const { ref, b } = await ownedPendingBooking(ctx, bookingId);
  if (b.status === "CONFIRMED") return { mode: "already-paid" as const, bookingId };
  if (b.status !== "PENDING_PAYMENT") fail("failed-precondition", "This booking is no longer awaiting payment.");
  if (b.expiresAt <= ctx.now) fail("deadline-exceeded", "The payment window for this booking has expired. Please start a new booking.");
  const amountPaise = b.fare.totalPaise;
  const mode = paymentMode();

  // Direct UPI QR + UTR verification (no Razorpay required).
  const upiId = (process.env.MERCHANT_UPI_ID ?? "").trim();
  const payeeName = (process.env.MERCHANT_UPI_NAME ?? "Surya Travels").trim();
  if (mode !== "razorpay") {
    const amountRupees = (amountPaise / 100).toFixed(2);
    const upiUri = upiId
      ? `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(payeeName)}&am=${encodeURIComponent(amountRupees)}&cu=INR&tn=${encodeURIComponent(`Surya Travels ${b.reference}`)}`
      : "";
    return {
      mode: "upi" as const,
      bookingId,
      reference: b.reference,
      amountPaise,
      expiresAt: b.expiresAt,
      configured: Boolean(upiId),
      upiId: upiId || null,
      payeeName,
      upiUri,
      isDemo: false,
    };
  }

  let orderId = b.razorpayOrderId;
  if (!orderId) {
    const order = await rzp<{ id: string; amount: number; status: string }>("/orders", {
      method: "POST",
      body: { amount: amountPaise, currency: "INR", receipt: b.reference, notes: { bookingId, reference: b.reference } },
    });
    orderId = order.id;
    await ref.update({ razorpayOrderId: orderId, updatedAt: FieldValue.serverTimestamp() });
    await db().collection("payments").doc(`razorpay_${orderId}`).set({
      bookingId,
      reference: b.reference,
      uid: b.uid,
      provider: "razorpay",
      orderId,
      amountPaise,
      currency: "INR",
      status: "ORDER_CREATED",
      isDemo: false,
      createdAt: FieldValue.serverTimestamp(),
    });
  }
  return {
    mode: "razorpay" as const,
    bookingId,
    reference: b.reference,
    amountPaise,
    currency: "INR",
    orderId,
    keyId: process.env.RAZORPAY_KEY_ID!,
    expiresAt: b.expiresAt,
    prefill: { email: b.contact.email, contact: b.contact.phone },
    isDemo: false,
  };
}

/** Called after Razorpay Checkout returns. The signature is verified server-side before anything is marked paid. */
export async function verifyPayment(ctx: CallContext, input: { bookingId: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string }) {
  const { b } = await ownedPendingBooking(ctx, input.bookingId);
  if (paymentMode() !== "razorpay") fail("failed-precondition", "Online payments are not enabled.");
  if (!b.razorpayOrderId || b.razorpayOrderId !== input.razorpayOrderId) fail("invalid-argument", "Payment does not match this booking.");
  const { secret } = razorpayCreds();
  if (!verifyHmac(`${input.razorpayOrderId}|${input.razorpayPaymentId}`, input.razorpaySignature, secret)) {
    await markPaymentFailed(input.bookingId, { provider: "razorpay", orderId: input.razorpayOrderId, paymentId: input.razorpayPaymentId, reason: "Signature verification failed" });
    return fail("permission-denied", "Payment verification failed. If money was deducted it will be refunded automatically by your bank or reviewed by our team.");
  }
  // Confirm the captured amount with Razorpay rather than trusting the client.
  const payment = await rzp<{ amount: number; status: string; method?: string; order_id: string }>(`/payments/${encodeURIComponent(input.razorpayPaymentId)}`, { method: "GET" });
  if (payment.order_id !== input.razorpayOrderId) fail("invalid-argument", "Payment does not match this booking.");
  if (payment.status !== "captured" && payment.status !== "authorized") fail("failed-precondition", "Payment is not complete yet.");
  return finalizeBooking(input.bookingId, { provider: "razorpay", orderId: input.razorpayOrderId, paymentId: input.razorpayPaymentId, amountPaise: payment.amount, method: payment.method ?? null }, ctx.now);
}

/**
 * Direct UPI payment: customer submits their 12-digit UTR / transaction reference after paying to
 * MERCHANT_UPI_ID. Booking moves to AWAITING_VERIFICATION until an admin verifies and confirms it.
 */
export async function submitUpiPayment(ctx: CallContext, input: { bookingId: string; utr: string }) {
  const { ref, b } = await ownedPendingBooking(ctx, input.bookingId);
  if (b.status === "CONFIRMED") return { status: "CONFIRMED", alreadyProcessed: true };
  if (b.status !== "PENDING_PAYMENT") fail("failed-precondition", "This booking is no longer awaiting payment.");
  const utr = input.utr.trim();
  if (!/^\d{12}$/.test(utr)) fail("invalid-argument", "Please enter a valid 12-digit UPI UTR / transaction reference number.");

  const dupSnap = await db().collection("payments").where("utr", "==", utr).limit(1).get();
  if (!dupSnap.empty) {
    const existing = dupSnap.docs[0]!.data() as { bookingId?: string };
    if (existing.bookingId !== input.bookingId) {
      fail("already-exists", "This UTR reference has already been submitted for another booking.");
    }
  }

  const paymentId = `upi_${utr}`;
  await Promise.all([
    db().collection("payments").doc(paymentId).set(
      {
        bookingId: input.bookingId,
        reference: b.reference,
        uid: b.uid,
        provider: "upi_direct",
        orderId: null,
        paymentId,
        utr,
        amountPaise: b.fare.totalPaise,
        currency: "INR",
        status: "AWAITING_VERIFICATION",
        isDemo: false,
        submittedAt: ctx.now,
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    ),
    ref.update({
      paymentMode: "upi_direct",
      paymentStatus: "AWAITING_VERIFICATION",
      upiUtr: utr,
      updatedAt: FieldValue.serverTimestamp(),
    }),
  ]);

  await writeAuditAsync(ctx, {
    action: "payment.upi.submit",
    entityType: "booking",
    entityId: input.bookingId,
    after: { utr, amountPaise: b.fare.totalPaise, status: "AWAITING_VERIFICATION" },
  });

  return { ok: true, status: "PENDING_PAYMENT", paymentStatus: "AWAITING_VERIFICATION", utr };
}

/** Admin action to approve or reject a submitted Direct UPI UTR payment. */
export async function reviewUpiPayment(
  ctx: CallContext,
  input: { bookingId: string; decision: "approve" | "reject"; note?: string },
) {
  const ref = db().collection("bookings").doc(input.bookingId);
  const snap = await ref.get();
  if (!snap.exists) return fail("not-found", "Booking not found.");
  const b = snap.data() as BookingDoc & { upiUtr?: string };
  if (b.status === "CONFIRMED") return { status: "CONFIRMED", alreadyProcessed: true };
  const utr = b.upiUtr;
  if (!utr) return fail("failed-precondition", "No UPI UTR has been submitted for this booking.");

  if (input.decision === "reject") {
    const reason = input.note?.trim() || "UPI reference could not be verified by Surya Travels.";
    await Promise.all([
      db().collection("payments").doc(`upi_${utr}`).set({ status: "FAILED", reviewNote: reason, reviewedBy: ctx.uid, reviewedAt: ctx.now }, { merge: true }),
      // Give the customer 15 more minutes to send a correct UTR before the berths are released.
      ref.update({ paymentStatus: "FAILED", lastPaymentError: reason, expiresAt: Math.max(b.expiresAt, ctx.now + 15 * 60_000), updatedAt: FieldValue.serverTimestamp() }),
    ]);
    await writeAuditAsync(ctx, { action: "payment.upi.reject", entityType: "booking", entityId: input.bookingId, after: { utr, reason } });
    return { status: "PENDING_PAYMENT", paymentStatus: "FAILED", utr };
  }

  await db().collection("payments").doc(`upi_${utr}`).set({ status: "CAPTURED", reviewedBy: ctx.uid, reviewedAt: ctx.now, reviewNote: input.note ?? null }, { merge: true });
  await writeAuditAsync(ctx, { action: "payment.upi.approve", entityType: "booking", entityId: input.bookingId, after: { utr, amountPaise: b.fare.totalPaise } });
  return finalizeBooking(
    input.bookingId,
    { provider: "upi_direct", orderId: null, paymentId: `upi_${utr}`, amountPaise: b.fare.totalPaise, method: "upi" },
    ctx.now,
  );
}

/** TEST PAYMENT: no money moves. Available only while PAYMENT_MODE is not "razorpay"; the booking is marked as a test payment. */
export async function completeDemoPayment(ctx: CallContext, input: { bookingId: string; outcome: "success" | "failure" }) {
  if (!demoPaymentsEnabled()) fail("permission-denied", "This payment method is not available.");
  const { b } = await ownedPendingBooking(ctx, input.bookingId);
  if (b.status === "CONFIRMED") return { status: "CONFIRMED", alreadyProcessed: true };
  if (b.status !== "PENDING_PAYMENT") fail("failed-precondition", "This booking is no longer awaiting payment.");
  if (b.expiresAt <= ctx.now) fail("deadline-exceeded", "The payment window for this booking has expired. Please start a new booking.");
  if (input.outcome === "failure") {
    await markPaymentFailed(input.bookingId, { provider: "demo", orderId: null, paymentId: `DEMO-FAIL-${randomCode(10)}`, reason: "Test payment marked as failed" });
    return { status: "PENDING_PAYMENT", paymentStatus: "FAILED" };
  }
  return finalizeBooking(input.bookingId, { provider: "demo", orderId: null, paymentId: `DEMO-PAY-${randomCode(12)}`, amountPaise: b.fare.totalPaise, method: "demo" }, ctx.now);
}

// ───────────── Webhook ─────────────

interface RazorpayWebhookBody {
  event: string;
  payload: {
    payment?: { entity: { id: string; order_id: string; amount: number; status: string; method?: string; error_description?: string } };
    refund?: { entity: { id: string; payment_id: string; amount: number; status: string; notes?: Record<string, string> } };
  };
}

export async function handleRazorpayWebhook(rawBody: Buffer, signature: string | undefined): Promise<{ status: number; message: string }> {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return { status: 503, message: "webhook not configured" };
  if (!signature || !verifyHmac(rawBody.toString("utf8"), signature, secret)) return { status: 401, message: "invalid signature" };
  const body = JSON.parse(rawBody.toString("utf8")) as RazorpayWebhookBody;

  const bookingForOrder = async (orderId: string) => {
    const q = await db().collection("bookings").where("razorpayOrderId", "==", orderId).limit(1).get();
    return q.empty ? null : q.docs[0];
  };

  // Loaded when needed: the flight payments use this file too.
  const flightEvent = async (event: string, p: NonNullable<RazorpayWebhookBody["payload"]["payment"]>["entity"]) => (await import("../flights/payments")).flightRazorpayEvent(event, p);

  switch (body.event) {
    case "payment.captured": {
      const p = body.payload.payment!.entity;
      const booking = await bookingForOrder(p.order_id);
      if (!booking) return { status: 200, message: (await flightEvent(body.event, p)) ? "ok" : "no booking" };
      await finalizeBooking(booking.id, { provider: "razorpay", orderId: p.order_id, paymentId: p.id, amountPaise: p.amount, method: p.method ?? null });
      return { status: 200, message: "ok" };
    }
    case "payment.failed": {
      const p = body.payload.payment!.entity;
      const booking = await bookingForOrder(p.order_id);
      if (booking) await markPaymentFailed(booking.id, { provider: "razorpay", orderId: p.order_id, paymentId: p.id, reason: p.error_description ?? "Payment failed" });
      else await flightEvent(body.event, p);
      return { status: 200, message: "ok" };
    }
    case "refund.processed":
    case "refund.failed": {
      const r = body.payload.refund!.entity;
      const q = await db().collection("refunds").where("providerRefundId", "==", r.id).limit(1).get();
      if (!q.empty) await setRefundStatus(q.docs[0].id, body.event === "refund.processed" ? "SUCCESSFUL" : "FAILED", { source: "razorpay-webhook" });
      return { status: 200, message: "ok" };
    }
    default:
      return { status: 200, message: "ignored" };
  }
}

// ───────────── Refunds ─────────────

type RefundStatus = "PENDING" | "PROCESSING" | "SUCCESSFUL" | "FAILED";

/** The other refunds of the same payment on the same booking. */
async function otherRefunds(refundId: string, r: FirebaseFirestore.DocumentData): Promise<{ amountPaise: number; status: RefundStatus }[]> {
  const snap = await db().collection("refunds").where("bookingId", "==", r.bookingId).get();
  return snap.docs.filter((d) => d.id !== refundId && d.data().paymentId === r.paymentId).map((d) => ({ amountPaise: Number(d.data().amountPaise ?? 0), status: d.data().status as RefundStatus }));
}

export async function setRefundStatus(refundId: string, status: RefundStatus, extra: Record<string, unknown> = {}) {
  const ref = db().collection("refunds").doc(refundId);
  const snap = await ref.get();
  if (!snap.exists) return fail("not-found", "Refund not found.");
  const r = snap.data()!;
  await ref.update({ status, ...extra, updatedAt: FieldValue.serverTimestamp(), history: FieldValue.arrayUnion({ status, at: Date.now() }) });
  const bRef = db().collection(r.mode === "flight" ? "flightBookings" : "bookings").doc(r.bookingId);
  const bSnap = await bRef.get();
  if (bSnap.exists) {
    const b = bSnap.data() as BookingDoc;
    // A ticket can have several refunds (passengers cancelled at different times): it is settled once all are sent.
    const others = await otherRefunds(refundId, r);
    const sent = others.filter((o) => o.status === "SUCCESSFUL").reduce((n, o) => n + o.amountPaise, 0);
    const waiting = status !== "SUCCESSFUL" || others.some((o) => o.status !== "SUCCESSFUL");
    const paymentStatus = waiting ? "REFUND_PENDING" : r.amountPaise + sent >= b.fare.totalPaise ? "REFUNDED" : "PARTIALLY_REFUNDED";
    // The booking shows its latest refund; an earlier one finishing later must not replace it.
    const current = !b.refund?.refundId || b.refund.refundId === refundId;
    await bRef.update({ ...(current ? { refund: { refundId, amountPaise: r.amountPaise, status } } : {}), paymentStatus, updatedAt: FieldValue.serverTimestamp() });
  }
  const label = { PENDING: "pending", PROCESSING: "being processed", SUCCESSFUL: "completed", FAILED: "failed" }[status];
  await createNotification(r.uid, {
    type: "REFUND_UPDATE",
    title: `Refund ${label}`,
    body:
      status === "SUCCESSFUL" && typeof extra.refundUtr === "string"
        ? `Your refund of ${formatINR(r.amountPaise)} for ${r.reference} has been sent by UPI to the account you paid from (UPI reference ${extra.refundUtr}).`
        : `Your refund of ${formatINR(r.amountPaise)} for ${r.reference} is ${label}.${r.isDemo ? " This booking was paid with a test payment, so no money was charged or returned." : ""}`,
    ...(r.mode === "flight" ? {} : { bookingId: r.bookingId }),
  });
  // Email the customer once the money has gone (or the attempt failed). Never blocks the refund itself.
  if (r.mode === "flight") {
    if (status === "SUCCESSFUL" || status === "FAILED") await (await import("../flights/notify")).notifyFlight(r.bookingId, status === "SUCCESSFUL" ? "refunded" : "refundFailed");
  } else if (status === "SUCCESSFUL" || status === "FAILED") await deliverRefundUpdate(refundId).catch(() => undefined);
  return { refundId, status };
}

/**
 * Admin refund workflow.
 *  - Razorpay refunds: "initiate" calls the Razorpay Refunds API; final state only comes from Razorpay ("sync" or webhook).
 *  - Demo refunds: transitions are SIMULATED and labelled as such.
 */
export async function adminRefundAction(ctx: CallContext, input: { refundId: string; action: "initiate" | "sync" | "mark_processing" | "mark_successful" | "mark_failed" | "set_amount"; note?: string; amountPaise?: number }) {
  const ref = db().collection("refunds").doc(input.refundId);
  const snap = await ref.get();
  if (!snap.exists) return fail("not-found", "Refund not found.");
  const r = snap.data()!;
  const before = { status: r.status, amountPaise: r.amountPaise };
  let result: { refundId: string; status: string };

  if (input.action === "set_amount") {
    // An admin can change how much is refunded (e.g. a goodwill full refund) until the money has been sent.
    if (r.status !== "PENDING" && r.status !== "FAILED") fail("failed-precondition", "The refund amount can only be changed before the refund is sent.");
    const reason = (input.note ?? "").trim();
    if (reason.length < 3) fail("invalid-argument", "Give a reason for changing the refund amount.");
    const bookings = db().collection(r.mode === "flight" ? "flightBookings" : "bookings");
    const b = (await bookings.doc(r.bookingId).get()).data() as BookingDoc | undefined;
    // Together, the refunds of one payment can never be more than what was paid.
    const elsewhere = (await otherRefunds(input.refundId, r)).reduce((n, o) => n + o.amountPaise, 0);
    const paid = Math.max(0, (b?.fare.totalPaise ?? r.amountPaise) - elsewhere);
    const amount = Math.round(input.amountPaise ?? -1);
    if (!(amount >= 0 && amount <= paid)) fail("invalid-argument", `The refund must be between ₹0 and ${elsewhere ? "what is left of the payment after its other refunds" : "the amount paid"} (${formatINR(paid)}).`);
    await ref.update({ amountPaise: amount, amountChangedBy: ctx.uid, amountNote: reason, updatedAt: FieldValue.serverTimestamp(), history: FieldValue.arrayUnion({ status: r.status, amountPaise: amount, at: Date.now() }) });
    if (b) await bookings.doc(r.bookingId).update({ refund: { refundId: input.refundId, amountPaise: amount, status: r.status }, updatedAt: FieldValue.serverTimestamp() });
    await writeAuditAsync(ctx, { action: "refund.set_amount", entityType: "refund", entityId: input.refundId, before, after: { status: r.status, amountPaise: amount }, note: reason });
    return { refundId: input.refundId, status: r.status as string, amountPaise: amount };
  }

  if (r.isDemo) {
    const target: Record<string, RefundStatus> = { initiate: "PROCESSING", mark_processing: "PROCESSING", mark_successful: "SUCCESSFUL", mark_failed: "FAILED", sync: r.status };
    const next = target[input.action];
    if (r.status === "SUCCESSFUL") fail("failed-precondition", "This refund is already complete.");
    result = await setRefundStatus(input.refundId, next, { simulated: true, lastNote: input.note ?? null });
  } else if (r.provider === "upi_direct" || r.provider === "counter") {
    // Direct-UPI and counter payments are refunded by Surya staff (UPI transfer, or cash at the counter), then recorded.
    if (r.status === "SUCCESSFUL") fail("failed-precondition", "This refund is already complete.");
    if (input.action === "sync") fail("failed-precondition", "These refunds are updated by an admin after the money is returned.");
    if (input.action === "mark_successful") {
      const utr = (input.note ?? "").trim();
      if (r.provider === "upi_direct" && !/^\d{12}$/.test(utr)) fail("invalid-argument", "Enter the 12-digit UPI reference (UTR) of the refund you sent.");
      if (r.provider === "counter" && utr.length < 3) fail("invalid-argument", "Enter how the refund was paid, e.g. the UPI UTR or \"cash at Bengaluru counter\".");
      result = await setRefundStatus(input.refundId, "SUCCESSFUL", /^\d{12}$/.test(utr) ? { refundUtr: utr, refundedBy: ctx.uid } : { refundNote: utr, refundedBy: ctx.uid });
    } else {
      result = await setRefundStatus(input.refundId, input.action === "mark_failed" ? "FAILED" : "PROCESSING", { lastNote: input.note ?? null });
    }
  } else if (input.action === "initiate") {
    if (r.status !== "PENDING" && r.status !== "FAILED") fail("failed-precondition", "Refund has already been initiated.");
    const rf = await rzp<{ id: string; status: string }>(`/payments/${encodeURIComponent(r.paymentId)}/refund`, {
      method: "POST",
      body: { amount: r.amountPaise, notes: { refundId: input.refundId, reference: r.reference } },
    });
    result = await setRefundStatus(input.refundId, rf.status === "processed" ? "SUCCESSFUL" : "PROCESSING", { providerRefundId: rf.id });
  } else if (input.action === "sync") {
    if (!r.providerRefundId) fail("failed-precondition", "Refund has not been initiated with the payment provider yet.");
    const rf = await rzp<{ status: string }>(`/refunds/${encodeURIComponent(r.providerRefundId)}`, { method: "GET" });
    const map: Record<string, RefundStatus> = { pending: "PROCESSING", processed: "SUCCESSFUL", failed: "FAILED" };
    result = await setRefundStatus(input.refundId, map[rf.status] ?? "PROCESSING");
  } else {
    return fail("failed-precondition", "Live refund status can only be updated by the payment provider.");
  }
  await writeAuditAsync(ctx, { action: `refund.${input.action}`, entityType: "refund", entityId: input.refundId, before, after: { status: result.status }, note: input.note });
  return result;
}

/** Customer-visible refund status (owner only). */
export async function checkRefundStatus(ctx: CallContext, refundId: string) {
  const snap = await db().collection("refunds").doc(refundId).get();
  if (!snap.exists || snap.data()!.uid !== ctx.uid) return fail("not-found", "Refund not found.");
  const r = snap.data()!;
  return { refundId, status: r.status, amountPaise: r.amountPaise, isDemo: r.isDemo, reference: r.reference };
}
