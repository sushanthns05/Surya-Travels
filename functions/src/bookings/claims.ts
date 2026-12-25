/**
 * Refund claims on train tickets: the customer asks for money back because the train was cancelled, was very late,
 * or they could not travel. The server checks the claim against Surya's own records (cancelled runs and reported
 * delays) and works out a suggested refund; an admin approves it with an amount, or rejects it.
 *
 * Approving goes through the normal cancellation: the passengers' berths are given back, they come off the ticket
 * and a refund is opened in Admin → Refunds, never for more than was paid. Collection: refundClaims.
 */
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { writeAudit, writeAuditAsync } from "../lib/audit";
import { getSettings } from "../lib/settings";
import { getRetimeFrom } from "../lib/timetable";
import type { CallContext } from "../lib/context";
import {
  boardingOf, CLAIM_REASON_LABELS, CLAIM_REASONS, formatDateTimeIST, formatINR, MAX_CLAIMS_PER_BOOKING, premiumFor, rupeesToPaise, trainOn, WAITLIST_CLERKAGE_RUPEES,
  type BookingClaim, type BookingSettings, type ClaimReason, type ClaimStatus,
} from "../shared";
import { loadTrain, scheduleId } from "../trains/service";
import { runStatusId } from "../trains/tracking";
import { deliverClaimRejected } from "../notifications/messages";
import { createNotification } from "../notifications/service";
import { activePassengers, cancelBooking, netFareOf, summarize, type BookingDoc } from "./service";

/** What Surya's records say about the run, seen from where these passengers board. */
export interface ClaimEvidence {
  trainCancelled: boolean;
  /** Longest delay reported at or before the boarding station. */
  delayMinutes: number;
}

export interface RefundClaim {
  bookingId: string;
  reference: string;
  pnr: string | null;
  uid: string;
  reason: ClaimReason;
  passengers: number[];
  passengerNames: string[];
  details: string;
  status: ClaimStatus;
  journey: string;
  departureEpoch: number;
  evidence: ClaimEvidence;
  suggestedPaise: number;
  /** The most that can be refunded for these passengers. */
  maxPaise: number;
  createdAtMs: number;
  decidedAt: number | null;
  decidedBy: string | null;
  refundPaise: number | null;
  refundId: string | null;
  note: string | null;
}

async function evidenceFor(b: BookingDoc): Promise<ClaimEvidence> {
  const j = b.journey as BookingDoc["journey"] & { trainId: string; startDate: string };
  const runId = runStatusId(j.trainId, j.startDate);
  const [sched, latest, events, train, retimeFrom] = await Promise.all([
    db().collection("schedules").doc(scheduleId("train", j.trainId, j.startDate)).get(),
    db().collection("trainRunStatus").doc(runId).get(),
    db().collection("trainRunEvents").where("runId", "==", runId).get(),
    loadTrain(j.trainId),
    getRetimeFrom(),
  ]);
  const codes = trainOn(train, j.startDate, retimeFrom).stops.map((s) => s.code);
  const board = codes.indexOf(boardingOf(b.journey).code);
  // A delay reported further along the route did not hold up these passengers' departure.
  const reported = [latest.data(), ...events.docs.map((d) => d.data())].filter((r) => r && codes.indexOf(String(r.fromStation ?? "")) <= board).map((r) => Number(r!.delayMinutes ?? 0));
  return { trainCancelled: sched.data()?.cancelled === true, delayMinutes: Math.max(0, ...reported) };
}

/** Why a claim for this reason can't be made now, or null when it can. */
export function claimBlocked(reason: ClaimReason, b: Pick<BookingDoc, "journey">, e: ClaimEvidence, rules: BookingSettings, now: number): string | null {
  if (reason === "TRAIN_CANCELLED") return e.trainCancelled ? null : "Our records don't show this train as cancelled.";
  if (reason === "LONG_DELAY")
    return e.delayMinutes >= rules.claimMinDelayMinutes ? null : `Our records show ${e.delayMinutes ? `a delay of ${e.delayMinutes} minutes` : "no delay"} at your boarding station. Claims need a delay of at least ${rules.claimMinDelayMinutes} minutes.`;
  return now >= boardingOf(b.journey).epoch ? null : "You can make this claim after the train has left your boarding station. Before that, cancel the booking instead.";
}

/** Why no claim at all can be made on this booking, or null. */
function bookingBlocked(b: BookingDoc, rules: BookingSettings, now: number): string | null {
  if (b.mode !== "train") return "Refund claims are for train tickets. Contact support about a bus booking.";
  if (!rules.refundClaims) return "Refund claims are switched off at the moment. Please contact support.";
  if (b.status !== "CONFIRMED" || !b.payment) return "Claims can be made only on a confirmed, paid ticket.";
  if (b.claim?.status === "PENDING") return "A refund claim is already open on this ticket.";
  if ((b.claimCount ?? 0) >= MAX_CLAIMS_PER_BOOKING) return "No more claims can be made on this ticket. Please contact support.";
  if (now > b.journey.arrivalEpoch + rules.claimWindowDays * 86_400_000) return `Claims can be made until ${rules.claimWindowDays} days after the journey.`;
  return null;
}

/**
 * Suggested and largest refund for these passengers. Cancelled train: everything still paid for. Long delay: their
 * fare. Not travelling: nothing by default, except for those the chart left on the waiting list (fare minus clerkage).
 */
export function claimAmounts(b: BookingDoc, reason: ClaimReason, positions: number[]): { suggestedPaise: number; maxPaise: number } {
  const whole = positions.length === activePassengers(b).length;
  const fare = netFareOf(b, positions);
  const maxPaise = fare + premiumFor(b, positions) + (whole ? b.fare.convenienceFeePaise + b.fare.taxPaise : 0);
  if (reason === "TRAIN_CANCELLED") return { suggestedPaise: maxPaise, maxPaise };
  if (reason === "LONG_DELAY") return { suggestedPaise: fare, maxPaise };
  const waiting = positions.filter((i) => b.passengers[i]!.allocation?.status === "WL");
  const suggestedPaise = waiting.reduce((n, i) => n + Math.max(0, netFareOf(b, [i]) - rupeesToPaise(WAITLIST_CLERKAGE_RUPEES)), 0);
  return { suggestedPaise, maxPaise };
}

async function ownTicket(ctx: CallContext, bookingId: string): Promise<BookingDoc> {
  const b = (await db().collection("bookings").doc(bookingId).get()).data() as BookingDoc | undefined;
  if (!b || b.uid !== ctx.uid) return fail("not-found", "Booking not found.");
  return b;
}

/** Which claims the customer can make on a ticket right now. */
export async function getClaimOptions(ctx: CallContext, bookingId: string) {
  const b = await ownTicket(ctx, bookingId);
  const rules = (await getSettings()).booking;
  const reason = bookingBlocked(b, rules, ctx.now);
  if (reason) return { allowed: false, reason, reasons: [] };
  const e = await evidenceFor(b);
  const reasons = CLAIM_REASONS.map((r) => ({ reason: r, blocked: claimBlocked(r, b, e, rules, ctx.now) }));
  return { allowed: reasons.some((r) => !r.blocked), reason: null, reasons };
}

export async function fileRefundClaim(ctx: CallContext, input: { bookingId: string; reason: ClaimReason; passengers?: number[]; details: string }) {
  const rules = (await getSettings()).booking;
  const evidence = await evidenceFor(await ownTicket(ctx, input.bookingId));
  const ref = db().collection("bookings").doc(input.bookingId);
  const claimRef = db().collection("refundClaims").doc();
  const b = await db().runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as BookingDoc;
    const blocked = bookingBlocked(b, rules, ctx.now) ?? claimBlocked(input.reason, b, evidence, rules, ctx.now);
    if (blocked) fail("failed-precondition", blocked);
    const active = activePassengers(b);
    // A cancelled train concerns everyone on the ticket.
    const passengers = input.reason === "TRAIN_CANCELLED" || !input.passengers ? active : [...new Set(input.passengers)].sort((x, y) => x - y);
    if (!passengers.length || passengers.some((i) => !active.includes(i))) fail("invalid-argument", "Select the passengers who did not travel.");
    const claim: RefundClaim = {
      bookingId: input.bookingId,
      reference: b.reference,
      pnr: b.pnr ?? null,
      uid: b.uid,
      reason: input.reason,
      passengers,
      passengerNames: passengers.map((i) => b.passengers[i]!.name),
      details: input.details,
      status: "PENDING",
      journey: summarize(b),
      departureEpoch: b.journey.departureEpoch,
      evidence,
      ...claimAmounts(b, input.reason, passengers),
      createdAtMs: ctx.now,
      decidedAt: null,
      decidedBy: null,
      refundPaise: null,
      refundId: null,
      note: null,
    };
    tx.set(claimRef, { ...claim, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    const summary: BookingClaim = { id: claimRef.id, reason: input.reason, status: "PENDING", passengers, at: ctx.now };
    tx.update(ref, { claim: summary, claimCount: (b.claimCount ?? 0) + 1, updatedAt: FieldValue.serverTimestamp() });
    return b;
  });
  await createNotification(b.uid, { type: "REFUND_UPDATE", title: `Refund claim received for ${b.reference}`, body: `${CLAIM_REASON_LABELS[input.reason]}. We will check it and tell you the decision here and by email.`, bookingId: input.bookingId });
  return { bookingId: input.bookingId, claimId: claimRef.id };
}

/** The customer takes back a claim nobody has decided yet (they travelled after all, for example). */
export async function withdrawRefundClaim(ctx: CallContext, bookingId: string) {
  const ref = db().collection("bookings").doc(bookingId);
  await db().runTransaction(async (tx) => {
    const b = (await tx.get(ref)).data() as BookingDoc | undefined;
    if (!b || b.uid !== ctx.uid) return fail("not-found", "Booking not found.");
    if (b.claim?.status !== "PENDING") return fail("failed-precondition", "There is no open claim on this ticket.");
    tx.update(db().collection("refundClaims").doc(b.claim.id), { status: "WITHDRAWN", decidedAt: ctx.now, updatedAt: FieldValue.serverTimestamp() });
    tx.update(ref, { claim: { ...b.claim, status: "WITHDRAWN", decidedAt: ctx.now }, updatedAt: FieldValue.serverTimestamp() });
  });
  return { bookingId };
}

/** Claims for the admin page: those waiting (oldest first), or the latest of another status. */
export async function listRefundClaims(status: ClaimStatus) {
  const snap = await db().collection("refundClaims").where("status", "==", status).get();
  const claims = snap.docs.map((d) => {
    const { createdAt: _c, updatedAt: _u, ...c } = d.data() as RefundClaim & { createdAt?: unknown; updatedAt?: unknown };
    return { id: d.id, ...c };
  });
  claims.sort((a, b) => (status === "PENDING" ? a.createdAtMs - b.createdAtMs : b.createdAtMs - a.createdAtMs));
  return { claims: claims.slice(0, 200), total: claims.length };
}

export async function decideRefundClaim(ctx: CallContext, input: { claimId: string; decision: "approve" | "reject"; amountPaise?: number; note?: string }) {
  const claimRef = db().collection("refundClaims").doc(input.claimId);
  const claim = (await claimRef.get()).data() as RefundClaim | undefined;
  if (!claim) return fail("not-found", "Claim not found.");
  if (claim.status !== "PENDING") return fail("failed-precondition", "This claim has already been decided or withdrawn.");
  const note = input.note?.trim() || null;

  if (input.decision === "approve") {
    const amount = Math.round(input.amountPaise ?? claim.suggestedPaise);
    if (!(amount > 0)) return fail("invalid-argument", "Enter the amount to refund, or reject the claim.");
    if (amount > claim.maxPaise) return fail("invalid-argument", `The refund for these passengers can be at most ${formatINR(claim.maxPaise)}.`);
    const r = await cancelBooking(ctx, claim.bookingId, `Refund claim approved: ${CLAIM_REASON_LABELS[claim.reason]}`, true, { passengers: claim.passengers, claim: { id: input.claimId, refundPaise: amount, note } });
    await writeAuditAsync(ctx, { action: "refundClaim.approve", entityType: "refundClaim", entityId: input.claimId, before: { status: "PENDING", suggestedPaise: claim.suggestedPaise }, after: { status: "APPROVED", refundPaise: amount, refundId: r.refundId, bookingId: claim.bookingId }, note: note ?? undefined });
    return { bookingId: claim.bookingId, status: "APPROVED" as const, refundPaise: amount };
  }

  if (!note || note.length < 3) return fail("invalid-argument", "Tell the customer why the claim is rejected.");
  const ref = db().collection("bookings").doc(claim.bookingId);
  await db().runTransaction(async (tx) => {
    const [c, s] = await Promise.all([tx.get(claimRef), tx.get(ref)]);
    if (c.data()?.status !== "PENDING") fail("failed-precondition", "This claim has already been decided or withdrawn.");
    tx.update(claimRef, { status: "REJECTED", note, decidedAt: ctx.now, decidedBy: ctx.uid, updatedAt: FieldValue.serverTimestamp() });
    const b = s.data() as BookingDoc | undefined;
    if (b?.claim?.id === input.claimId) tx.update(ref, { claim: { ...b.claim, status: "REJECTED", note, decidedAt: ctx.now }, updatedAt: FieldValue.serverTimestamp() });
    writeAudit(ctx, { action: "refundClaim.reject", entityType: "refundClaim", entityId: input.claimId, before: { status: "PENDING" }, after: { status: "REJECTED", bookingId: claim.bookingId }, note }, tx);
  });
  await createNotification(claim.uid, { type: "REFUND_UPDATE", title: `Refund claim not approved for ${claim.reference}`, body: `${note} (Claim made ${formatDateTimeIST(claim.createdAtMs)}.)`, bookingId: claim.bookingId });
  await deliverClaimRejected(claim.bookingId);
  return { bookingId: claim.bookingId, status: "REJECTED" as const };
}
