/** Paying for flights with the site's payment system: Razorpay, or direct UPI checked by staff. */
import { FieldValue } from "firebase-admin/firestore";
import type { CallContext } from "../lib/context";
import { writeAuditAsync } from "../lib/audit";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { randomCode } from "../lib/ids";
import { demoPaymentsEnabled, paymentMode } from "../lib/settings";
import { razorpayCreds, rzp, verifyHmac } from "../payments/service";
import { providerById } from "./search";
import { flightRef, loadFlight, ownFlight, recordFlightPayment, type FlightBookingDoc } from "./bookings";

const payable = (b: FlightBookingDoc, now: number) => {
  if (b.status !== "AWAITING_PAYMENT") fail("failed-precondition", "This booking is no longer awaiting payment.");
  if (b.expiresAt <= now) fail("failed-precondition", "The payment window for this booking has expired. Please search again.");
};
const orders = new Map<string, Promise<string>>();

export async function createFlightPaymentOrder(ctx: CallContext, id: string) {
  const b = await ownFlight(ctx, id);
  payable(b, ctx.now);
  const common = { id, reference: b.reference, amountPaise: b.fare.totalPaise, expiresAt: b.expiresAt, demo: demoPaymentsEnabled() };
  if (paymentMode() !== "razorpay") {
    const upiId = (process.env.MERCHANT_UPI_ID ?? "").trim();
    const payeeName = (process.env.MERCHANT_UPI_NAME ?? "Surya Travels").trim();
    const q = Object.entries({ pa: upiId, pn: payeeName, am: (b.fare.totalPaise / 100).toFixed(2), cu: "INR", tn: `Surya Travels ${b.reference}` }).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
    return { mode: "upi" as const, ...common, configured: Boolean(upiId), upiId: upiId || null, payeeName, upiUri: upiId ? `upi://pay?${q}` : "" };
  }
  // Two tabs opening at once share one Razorpay order.
  let making = b.razorpayOrderId ? Promise.resolve(b.razorpayOrderId) : orders.get(id);
  if (!making) {
    making = (async () => {
      const o = await rzp<{ id: string }>("/orders", { method: "POST", body: { amount: b.fare.totalPaise, currency: "INR", receipt: b.reference, payment_capture: 1, notes: { flightBookingId: id, reference: b.reference } } });
      await flightRef(id).update({ razorpayOrderId: o.id, updatedAt: FieldValue.serverTimestamp() });
      return o.id;
    })();
    orders.set(id, making);
    making.finally(() => orders.delete(id)).catch(() => undefined);
  }
  return { mode: "razorpay" as const, ...common, orderId: await making, keyId: process.env.RAZORPAY_KEY_ID!, prefill: { email: b.contact.email, contact: b.contact.phone } };
}

export async function verifyFlightPayment(ctx: CallContext, i: { id: string; razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string }) {
  const b = await ownFlight(ctx, i.id);
  if (paymentMode() !== "razorpay") fail("failed-precondition", "Online payments are not enabled.");
  if (!b.razorpayOrderId || b.razorpayOrderId !== i.razorpayOrderId) fail("invalid-argument", "Payment does not match this booking.");
  if (!verifyHmac(`${i.razorpayOrderId}|${i.razorpayPaymentId}`, i.razorpaySignature, razorpayCreds().secret)) return fail("permission-denied", "Payment verification failed. If money was deducted, our team will review it.");
  const p = await rzp<{ amount: number; currency: string; status: string; method?: string; order_id: string }>(`/payments/${encodeURIComponent(i.razorpayPaymentId)}`, { method: "GET" });
  if (p.order_id !== i.razorpayOrderId || p.currency !== "INR") fail("invalid-argument", "Payment does not match this booking.");
  // Only money that has arrived buys a ticket. An authorised payment is finished by the webhook once it is captured.
  if (p.status !== "captured") return { status: b.status, waiting: true };
  return recordFlightPayment(i.id, { provider: "razorpay", orderId: p.order_id, paymentId: i.razorpayPaymentId, amountPaise: p.amount, method: p.method ?? null }, ctx.now);
}

export async function submitFlightUpi(ctx: CallContext, i: { id: string; utr: string }) {
  const own = await ownFlight(ctx, i.id);
  payable(own, ctx.now);
  if (paymentMode() === "razorpay") fail("failed-precondition", "This payment method is not available.");
  const used = await db().collection("payments").where("utr", "==", i.utr).limit(1).get();
  if (!used.empty && used.docs[0]!.data().bookingId !== i.id) fail("already-exists", "This UTR reference has already been submitted for another booking.");
  const payRef = db().collection("payments").doc(`upi_${i.utr}`);
  await db().runTransaction(async (tx) => {
    const [bs, ps] = await Promise.all([tx.get(flightRef(i.id)), tx.get(payRef)]);
    const b = bs.data() as unknown as FlightBookingDoc;
    if (b.status !== "AWAITING_PAYMENT") fail("failed-precondition", "This booking is no longer awaiting payment.");
    if (ps.exists && ps.data()!.bookingId !== i.id) fail("already-exists", "This UTR reference has already been submitted for another booking.");
    tx.set(payRef, { mode: "flight", bookingId: i.id, reference: b.reference, uid: b.uid, provider: "upi_direct", orderId: null, paymentId: `upi_${i.utr}`, utr: i.utr, amountPaise: b.fare.totalPaise, currency: "INR", status: "AWAITING_VERIFICATION", isDemo: false, submittedAt: ctx.now, createdAt: FieldValue.serverTimestamp() });
    tx.update(flightRef(i.id), { status: "PAYMENT_REVIEW", paymentStatus: "AWAITING_VERIFICATION", upiUtr: i.utr, lastPaymentError: null, updatedAt: FieldValue.serverTimestamp() });
  });
  // Staff may need time to find the money: Surya's own seats stay kept meanwhile. If they are gone, the order step refunds.
  await providerById(own.provider)?.hold?.(i.id, own.offer.id, ctx.now + 48 * 3600_000).catch((e) => console.warn("[flights] seats not kept", i.id, (e as Error).message));
  await writeAuditAsync(ctx, { action: "flight.payment.submit", entityType: "flightBooking", entityId: i.id, after: { utr: i.utr, amountPaise: own.fare.totalPaise } });
  return { status: "PAYMENT_REVIEW" };
}

/** Staff: the money is in the bank account, or it is not. Approving places the airline order at once. */
export async function reviewFlightUpi(ctx: CallContext, i: { id: string; decision: "approve" | "reject"; note?: string }) {
  const b = await loadFlight(i.id);
  if (b.status !== "PAYMENT_REVIEW" || !b.upiUtr) return fail("failed-precondition", "This booking has no payment waiting to be checked.");
  const pay = db().collection("payments").doc(`upi_${b.upiUtr}`);
  await writeAuditAsync(ctx, { action: `flight.payment.${i.decision}`, entityType: "flightBooking", entityId: i.id, after: { utr: b.upiUtr, amountPaise: b.fare.totalPaise }, note: i.note });
  if (i.decision === "reject") {
    const reason = i.note?.trim() || "The UPI payment could not be found by Surya Travels.";
    await db().runTransaction(async (tx) => {
      const [bs, ps] = await Promise.all([tx.get(flightRef(i.id)), tx.get(pay)]);
      // Another member of staff may have approved it a moment ago.
      if (bs.data()!.status !== "PAYMENT_REVIEW" || ps.data()?.status !== "AWAITING_VERIFICATION") fail("failed-precondition", "This booking has no payment waiting to be checked.");
      tx.set(pay, { status: "FAILED", reviewNote: reason, reviewedBy: ctx.uid, reviewedAt: ctx.now }, { merge: true });
      // The fare may already be gone, so the customer gets time to correct the reference only while it still holds.
      tx.update(flightRef(i.id), { status: b.offer.expiresAt > ctx.now + 120_000 ? "AWAITING_PAYMENT" : "EXPIRED", paymentStatus: "FAILED", lastPaymentError: reason, expiresAt: Math.max(ctx.now, b.offer.expiresAt - 60_000), updatedAt: FieldValue.serverTimestamp() });
    });
    const after = await loadFlight(i.id);
    if (after.status === "EXPIRED") await providerById(b.provider)?.release?.(i.id, b.offer.id);
    return { status: after.status };
  }
  await pay.set({ reviewedBy: ctx.uid, reviewedAt: ctx.now }, { merge: true });
  return recordFlightPayment(i.id, { provider: "upi_direct", orderId: null, paymentId: `upi_${b.upiUtr}`, amountPaise: b.fare.totalPaise, method: "upi" }, ctx.now);
}

/** Local emulators only. The booking step already refuses a live airline connection there, and ordering checks again. */
export async function completeFlightTestPayment(ctx: CallContext, i: { id: string; outcome: "success" | "failure" }) {
  if (!demoPaymentsEnabled()) fail("permission-denied", "This payment method is not available.");
  const b = await ownFlight(ctx, i.id);
  payable(b, ctx.now);
  if (i.outcome === "failure") {
    await flightRef(i.id).update({ paymentStatus: "FAILED", lastPaymentError: "Test payment marked as failed", updatedAt: FieldValue.serverTimestamp() });
    return { status: b.status };
  }
  return recordFlightPayment(i.id, { provider: "demo", orderId: null, paymentId: `DEMO-PAY-${randomCode(12)}`, amountPaise: b.fare.totalPaise, method: "demo" }, ctx.now);
}

/** Razorpay's webhook, for orders that are not a train or bus booking. The signature was checked by the caller. */
export async function flightRazorpayEvent(event: string, p: { id: string; order_id: string; amount: number; method?: string; error_description?: string }): Promise<boolean> {
  const q = await db().collection("flightBookings").where("razorpayOrderId", "==", p.order_id).limit(1).get();
  if (q.empty) return false;
  const id = q.docs[0]!.id;
  if (event === "payment.captured") await recordFlightPayment(id, { provider: "razorpay", orderId: p.order_id, paymentId: p.id, amountPaise: p.amount, method: p.method ?? null });
  else if ((await loadFlight(id)).status === "AWAITING_PAYMENT") await flightRef(id).update({ paymentStatus: "FAILED", lastPaymentError: p.error_description ?? "Payment failed", updatedAt: FieldValue.serverTimestamp() });
  return true;
}
