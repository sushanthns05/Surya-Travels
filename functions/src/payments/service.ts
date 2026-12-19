import { createHmac, timingSafeEqual } from "node:crypto";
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

function razorpayCreds() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !secret) return fail("failed-precondition", "Online payments are not configured yet. Please try again later.");
  return { keyId, secret };
}

async function rzp<T>(path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<T> {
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

  if (mode === "demo") {
    if (!demoPaymentsEnabled()) fail("failed-precondition", "Payments are not available right now.");
    return { mode: "demo" as const, bookingId, reference: b.reference, amountPaise, expiresAt: b.expiresAt, isDemo: true };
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

/** TEST PAYMENT: no money moves. Available only while PAYMENT_MODE is not "razorpay"; the booking is marked as a test payment. */
export async function completeDemoPayment(ctx: CallContext, input: { bookingId: string; outcome: "success" | "failure" }) {
  if (!demoPaymentsEnabled()) fail("permission-denied", "Demo payments are disabled in this environment.");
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

  switch (body.event) {
    case "payment.captured": {
      const p = body.payload.payment!.entity;
      const booking = await bookingForOrder(p.order_id);
      if (!booking) return { status: 200, message: "no booking" };
      await finalizeBooking(booking.id, { provider: "razorpay", orderId: p.order_id, paymentId: p.id, amountPaise: p.amount, method: p.method ?? null });
      return { status: 200, message: "ok" };
    }
    case "payment.failed": {
      const p = body.payload.payment!.entity;
      const booking = await bookingForOrder(p.order_id);
      if (booking) await markPaymentFailed(booking.id, { provider: "razorpay", orderId: p.order_id, paymentId: p.id, reason: p.error_description ?? "Payment failed" });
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

export async function setRefundStatus(refundId: string, status: RefundStatus, extra: Record<string, unknown> = {}) {
  const ref = db().collection("refunds").doc(refundId);
  const snap = await ref.get();
  if (!snap.exists) return fail("not-found", "Refund not found.");
  const r = snap.data()!;
  await ref.update({ status, ...extra, updatedAt: FieldValue.serverTimestamp(), history: FieldValue.arrayUnion({ status, at: Date.now() }) });
  const bRef = db().collection("bookings").doc(r.bookingId);
  const bSnap = await bRef.get();
  if (bSnap.exists) {
    const b = bSnap.data() as BookingDoc;
    const paymentStatus = status === "SUCCESSFUL" ? (r.amountPaise >= b.fare.totalPaise ? "REFUNDED" : "PARTIALLY_REFUNDED") : "REFUND_PENDING";
    await bRef.update({ refund: { refundId, amountPaise: r.amountPaise, status }, paymentStatus, updatedAt: FieldValue.serverTimestamp() });
  }
  const label = { PENDING: "pending", PROCESSING: "being processed", SUCCESSFUL: "completed", FAILED: "failed" }[status];
  await createNotification(r.uid, {
    type: "REFUND_UPDATE",
    title: `Refund ${label}${r.isDemo ? " (simulated)" : ""}`,
    body: `Your refund of ${formatINR(r.amountPaise)} for ${r.reference} is ${label}.${r.isDemo ? " This is a demo booking — no real money is involved." : ""}`,
    bookingId: r.bookingId,
  });
  return { refundId, status };
}

/**
 * Admin refund workflow.
 *  - Razorpay refunds: "initiate" calls the Razorpay Refunds API; final state only comes from Razorpay ("sync" or webhook).
 *  - Demo refunds: transitions are SIMULATED and labelled as such.
 */
export async function adminRefundAction(ctx: CallContext, input: { refundId: string; action: "initiate" | "sync" | "mark_processing" | "mark_successful" | "mark_failed"; note?: string }) {
  const ref = db().collection("refunds").doc(input.refundId);
  const snap = await ref.get();
  if (!snap.exists) return fail("not-found", "Refund not found.");
  const r = snap.data()!;
  const before = { status: r.status };
  let result: { refundId: string; status: string };

  if (r.isDemo) {
    const target: Record<string, RefundStatus> = { initiate: "PROCESSING", mark_processing: "PROCESSING", mark_successful: "SUCCESSFUL", mark_failed: "FAILED", sync: r.status };
    const next = target[input.action];
    if (r.status === "SUCCESSFUL") fail("failed-precondition", "This refund is already complete.");
    result = await setRefundStatus(input.refundId, next, { simulated: true, lastNote: input.note ?? null });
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
