/**
 * RAC and waiting-list movement for Surya trains.
 *
 * - When a confirmed berth is given back (cancellation, unpaid booking expiring), the first RAC passenger gets it
 *   and the first waitlisted passenger moves up to RAC. Queue order is first come, first served (queueSeq).
 * - Positions are renumbered after every change, so "WL 5" becomes "WL 3" when two people ahead cancel.
 * - The chart is prepared CHART_LEAD_MS before departure: RAC passengers travel on a shared berth, and bookings in
 *   which every passenger is still waitlisted are cancelled automatically with a refund (fare minus clerkage).
 */
import { deliverChartStatus, deliverNotConfirmed, deliverRunChart } from "../notifications/messages";
import { FieldValue, type DocumentReference, type Transaction } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { logger } from "firebase-functions";
import { CHART_LEAD_MS, WAITLIST_CLERKAGE_RUPEES, formatDateIST, formatINR, isAfterChart, passengerShares, premiumFor, rupeesToPaise, type BookingInsurance, type BookingClaim, type Quota, type TrainClass } from "../shared";
import { createNotification } from "../notifications/service";
import { waitlistMoved } from "../realtime/tatkal";
import {
  cnfLabel,
  inventoryFromSnap,
  loadTrain,
  trainInventoryId,
  wlPrefixOf,
} from "./service";
import { alternateRuns, planMove } from "./alternateMove";
import { backfillOutcomes, countOutcome, NOT_CONFIRMED_REASON } from "./waitlistChance";
import { writeAudit } from "../lib/audit";
import { anonymousContext } from "../lib/context";
import { getSettings } from "../lib/settings";
import { deliverTicket } from "../notifications/messages";
import { occupyBerth, pickBerths, type Leg, type PassengerAllocation, type TrainInventoryState } from "./berths";

export { CHART_LEAD_MS };

interface QueuedPassenger {
  allocation?: PassengerAllocation;
  berthPreference?: string;
  [k: string]: unknown;
}
export interface QueueBooking {
  id: string;
  ref: DocumentReference;
  uid: string;
  reference: string;
  status: string;
  createdAtMs: number;
  passengers: QueuedPassenger[];
  departureEpoch: number;
  /** Stations the passengers travel between. */
  leg?: Leg;
}
/** When a ticket is cancelled another way, a refund claim still waiting on it is closed. Returns the booking's new claim field. */
export function closeOpenClaim(tx: Transaction, b: { claim?: BookingClaim | null } | FirebaseFirestore.DocumentData, now: number): { claim?: BookingClaim } {
  const claim = b.claim as BookingClaim | null | undefined;
  if (claim?.status !== "PENDING") return {};
  tx.update(db().collection("refundClaims").doc(claim.id), { status: "CLOSED", decidedAt: now, updatedAt: FieldValue.serverTimestamp() });
  return { claim: { ...claim, status: "CLOSED", decidedAt: now } };
}

export interface Movement {
  bookingId: string;
  uid: string;
  reference: string;
  changes: string[];
}

export const isQueued = (a?: PassengerAllocation) => a?.status === "RAC" || a?.status === "WL";

/** Reads the bookings waiting in the RAC/WL queue of one inventory (inside a transaction, before any write). */
export async function readQueue(tx: Transaction, invId: string, excludeBookingId?: string): Promise<QueueBooking[]> {
  const snap = await tx.get(db().collection("bookings").where("waitKey", "==", invId));
  return snap.docs
    .filter((d) => d.id !== excludeBookingId)
    .map((d) => {
      const b = d.data();
      return {
        id: d.id,
        ref: d.ref,
        uid: b.uid,
        reference: b.reference,
        status: b.status,
        createdAtMs: typeof b.createdAt?.toMillis === "function" ? b.createdAt.toMillis() : 0,
        passengers: (b.passengers ?? []) as QueuedPassenger[],
        departureEpoch: b.journey?.departureEpoch ?? 0,
        leg: { from: String(b.journey?.from ?? ""), to: String(b.journey?.to ?? "") },
      };
    })
    .filter((b) => b.status === "CONFIRMED" || b.status === "PENDING_PAYMENT");
}

/**
 * Moves the queue up as far as the inventory allows (mutates `inv` and the queue's passengers), then renumbers
 * every RAC and WL position. A freed berth goes to the first passenger in the queue whose whole journey fits it, so
 * with segment-wise booking someone travelling a short stretch can be confirmed before a long-distance passenger
 * the berth was no use to. Returns what changed per booking. Pure apart from the mutation, so it is unit-tested.
 */
export function promoteQueue(inv: TrainInventoryState, cls: TrainClass, racLimit: number, queue: QueueBooking[], now = Date.now()): Movement[] {
  const entries = queue.flatMap((b) =>
    b.passengers.map((p, i) => ({ b, p, i })).filter((e) => isQueued(e.p.allocation) && e.b.departureEpoch - now > CHART_LEAD_MS),
  );
  const order = (e: (typeof entries)[number]) => e.p.allocation!.queueSeq ?? e.b.createdAtMs * 10 + e.i;
  entries.sort((x, y) => order(x) - order(y));
  const changes = new Map<string, Movement>();
  const note = (b: QueueBooking, i: number, text: string) => {
    const m = changes.get(b.id) ?? { bookingId: b.id, uid: b.uid, reference: b.reference, changes: [] };
    m.changes.push(`Passenger ${i + 1}: ${text}`);
    changes.set(b.id, m);
  };
  const setAlloc = (e: (typeof entries)[number], a: PassengerAllocation) => {
    const prev = e.p.allocation!;
    e.p.allocation = { ...a, queueSeq: prev.queueSeq, bookingLabel: prev.bookingLabel ?? prev.label };
  };

  const confirm = (e: (typeof entries)[number]) => {
    const coaches = e.b.passengers.flatMap((p) => (p.allocation?.status === "CNF" && p.allocation.coach ? [p.allocation.coach] : []));
    const [seq] = pickBerths(inv, cls, [e.p.berthPreference], e.b.leg, coaches);
    return seq === undefined ? null : occupyBerth(inv, cls, seq, e.b.leg);
  };

  // 1. RAC passengers get freed berths, in queue order.
  for (const e of entries) {
    if (e.p.allocation!.status !== "RAC") continue;
    const b = confirm(e);
    if (!b) continue;
    inv.rac = Math.max(0, inv.rac - 1);
    setAlloc(e, { status: "CNF", label: cnfLabel(b), ...b });
    note(e.b, e.i, `confirmed, ${b.coach} berth ${b.berth} (${b.berthType})`);
  }
  // 2. Waitlisted passengers take any berth still free, then RAC places.
  for (const e of entries) {
    if (e.p.allocation!.status !== "WL") continue;
    const b = confirm(e);
    if (b) {
      inv.wl = Math.max(0, inv.wl - 1);
      setAlloc(e, { status: "CNF", label: cnfLabel(b), ...b });
      note(e.b, e.i, `confirmed, ${b.coach} berth ${b.berth} (${b.berthType})`);
    } else if (inv.rac < racLimit) {
      inv.rac++;
      inv.wl = Math.max(0, inv.wl - 1);
      setAlloc(e, { status: "RAC", label: "RAC", position: 0 });
      note(e.b, e.i, "moved up to RAC");
    }
  }
  // 3. Renumber the queue.
  let rac = 0;
  let wl = 0;
  const prefix = wlPrefixOf(inv);
  for (const e of entries) {
    const a = e.p.allocation!;
    if (a.status !== "RAC" && a.status !== "WL") continue;
    const position = a.status === "RAC" ? ++rac : ++wl;
    const label = a.status === "RAC" ? `RAC ${position}` : `${prefix} ${position}`;
    if (a.label !== label) {
      const moved = a.position !== undefined && a.position > 0 && position < a.position;
      e.p.allocation = { ...a, position, label };
      if (moved && !changes.get(e.b.id)?.changes.some((c) => c.startsWith(`Passenger ${e.i + 1}:`))) note(e.b, e.i, `now ${label}`);
      else if (!changes.has(e.b.id)) changes.set(e.b.id, { bookingId: e.b.id, uid: e.b.uid, reference: e.b.reference, changes: [] });
    }
  }
  return [...changes.values()];
}

/** Writes the queue bookings changed by promoteQueue (inside the same transaction). */
export function writeQueue(tx: Transaction, queue: QueueBooking[], moved: Movement[]): void {
  const ids = new Set(moved.map((m) => m.bookingId));
  for (const b of queue) {
    if (!ids.has(b.id)) continue;
    const stillQueued = b.passengers.some((p) => isQueued(p.allocation));
    tx.update(b.ref, {
      passengers: b.passengers,
      ...(stillQueued ? {} : { waitKey: null }),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }
}

/** Tells customers their RAC/WL status improved. */
export async function notifyMovements(moved: Movement[]): Promise<void> {
  for (const m of moved) {
    if (!m.changes.length) continue;
    waitlistMoved(m.uid, m.bookingId, m.reference, m.changes);
    await createNotification(m.uid, {
      type: "BOOKING_STATUS",
      title: `Status update for ${m.reference}`,
      body: m.changes.join(". ") + ".",
      bookingId: m.bookingId,
      push: { kind: "moved", ref: m.reference, changes: m.changes },
    }).catch((e) => logger.warn("Status notification failed", { bookingId: m.bookingId, err: (e as Error).message }));
  }
}

/**
 * Every train booking gets a chart time (4 hours before departure); only RAC/WL bookings join the queue. A booking
 * made after the chart with everyone confirmed is final straight away, so it has no chart to wait for.
 */
export function queueFields(invId: string, allocations: PassengerAllocation[], departureEpoch: number, now?: number): { waitKey: string | null; chartAt: number | null; chartPrepared?: boolean } {
  if (now !== undefined && isAfterChart(departureEpoch, now) && !allocations.some(isQueued)) return { waitKey: null, chartAt: null, chartPrepared: true };
  return { waitKey: allocations.some(isQueued) ? invId : null, chartAt: departureEpoch - CHART_LEAD_MS };
}

/**
 * Prepares charts that are due: RAC passengers keep their shared berth. Bookings that are entirely waitlisted move to
 * another train when the customer agreed to that and one has room; otherwise they are cancelled with a refund of the
 * fare minus clerkage. Whoever joined a waiting list first is handled first. Safe to run repeatedly.
 */
export async function prepareDueCharts(now = Date.now()): Promise<{ charted: number; dropped: number; moved: number }> {
  await backfillOutcomes().catch((e) => logger.warn("Counting past waitlist outcomes failed", { err: (e as Error).message }));
  const rules = (await getSettings()).booking;
  const due = await db().collection("bookings").where("chartAt", "<=", now).limit(200).get();
  const joined = (d: (typeof due.docs)[number]) => Math.min(...((d.data().passengers ?? []) as QueuedPassenger[]).map((p) => p.allocation?.queueSeq ?? Infinity));
  const inOrder = due.docs.map((d) => ({ d, seq: joined(d) })).sort((x, y) => (x.seq === y.seq ? 0 : x.seq - y.seq)).map((x) => x.d);
  let moved = 0;
  let charted = 0;
  let dropped = 0;
  const runs = new Map<string, { trainId: string; startDate: string }>();
  for (const d of inOrder) {
    try {
      const first = d.data();
      const others = rules.alternateTrain && first.alternateOk && first.waitKey ? await alternateRuns(first, now, rules.alternateMaxHours) : [];
      const out = await db().runTransaction(async (tx) => {
        const snap = await tx.get(d.ref);
        const b = snap.data();
        if (!b || b.chartAt == null || b.chartAt > now) return null;
        const passengers = (b.passengers ?? []) as QueuedPassenger[];
        const chargeable = passengers.filter((p) => p.allocation && p.allocation.status !== "CHILD_NO_BERTH" && p.allocation.status !== "CAN");
        const allWaitlisted = b.status === "CONFIRMED" && chargeable.length > 0 && chargeable.every((p) => p.allocation!.status === "WL");
        const count = b.status === "CONFIRMED" ? await countOutcome(tx, b) : () => undefined;
        if (!allWaitlisted) {
          count();
          tx.update(d.ref, { waitKey: null, chartAt: null, chartPrepared: b.status === "CONFIRMED", updatedAt: FieldValue.serverTimestamp() });
          return b.status === "CONFIRMED" ? { kind: "charted" as const, b } : null;
        }
        const j = b.journey as { trainId: string; trainNumber: string; startDate: string; classCode: TrainClass; quota?: Quota };
        const train = await loadTrain(j.trainId, tx);
        const invRef = db().collection("trainInventory").doc(trainInventoryId(j.trainId, j.startDate, j.classCode, j.quota ?? "GN"));
        const inv = inventoryFromSnap(await tx.get(invRef), train, j.startDate, j.classCode, true, j.quota ?? "GN");
        const move = others.length && b.alternateOk ? await planMove(tx, b, others, now) : null;
        if (move) {
          count();
          tx.set(invRef, { wl: Math.max(0, inv.wl - chargeable.length), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
          move.write();
          tx.update(d.ref, { ...move.booking, chartPrepared: false, ...queueFields(move.invId, move.allocations, move.departureEpoch, now), ...closeOpenClaim(tx, b, now), updatedAt: FieldValue.serverTimestamp() });
          writeAudit(
            anonymousContext(now),
            { action: "booking.alternate.move", entityType: "booking", entityId: d.id, before: { trainNumber: j.trainNumber, startDate: j.startDate }, after: { trainNumber: move.booking.journey.trainNumber, startDate: move.booking.journey.startDate }, note: "Still waitlisted at chart time; moved with the customer's consent" },
            tx,
          );
          return { kind: "moved" as const, b, to: move.booking.journey };
        }
        // Only the passengers still on the ticket: anyone cancelled earlier has had their own refund.
        const shares = passengerShares(Math.max(0, (b.fare?.basePaise ?? 0) - (b.fare?.discountPaise ?? 0)), passengers.map((p) => Number(p.age ?? 30)), b.fare);
        const refundable = passengers.reduce((n, p, i) => n + (chargeable.includes(p) ? shares[i]! : 0), 0);
        // Nobody travelled on this ticket, so nobody was insured: the premium goes back as well.
        const premium = premiumFor({ insurance: b.insurance as BookingInsurance | null | undefined, passengers }, passengers.flatMap((p, i) => (p.allocation?.status === "CAN" ? [] : [i])));
        const refundPaise = Math.max(0, refundable - rupeesToPaise(WAITLIST_CLERKAGE_RUPEES) * chargeable.length) + premium;
        count();
        inv.wl = Math.max(0, inv.wl - chargeable.length);
        tx.set(invRef, { wl: inv.wl, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        let refundId: string | null = null;
        if (refundPaise > 0 && b.payment) {
          const rRef = db().collection("refunds").doc();
          refundId = rRef.id;
          tx.set(rRef, {
            bookingId: d.id,
            reference: b.reference,
            uid: b.uid,
            amountPaise: refundPaise,
            status: "PENDING",
            reason: "WAITLIST_NOT_CONFIRMED",
            provider: b.payment.provider,
            paymentId: b.payment.paymentId,
            isDemo: b.payment.provider === "demo",
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
        tx.update(d.ref, {
          status: "CANCELLED",
          paymentStatus: refundId ? "REFUND_PENDING" : b.paymentStatus,
          inventoryReserved: false,
          waitKey: null,
          chartAt: null,
          chartPrepared: true,
          cancellation: { at: now, byUid: null, byRole: "system", reason: NOT_CONFIRMED_REASON, refundPaise, refundPercent: null, hoursBeforeDeparture: 4 },
          refund: refundId ? { refundId, amountPaise: refundPaise, status: "PENDING" } : (b.refund ?? null),
          ...closeOpenClaim(tx, b, now),
          updatedAt: FieldValue.serverTimestamp(),
        });
        return { kind: "dropped" as const, b, refundPaise };
      });
      if (!out) continue;
      const jj = out.b.journey as { trainId: string; startDate: string };
      runs.set(`${jj.trainId}_${jj.startDate}`, { trainId: jj.trainId, startDate: jj.startDate });
      if (out.kind === "charted") {
        charted++;
        const finals = ((out.b.passengers ?? []) as QueuedPassenger[]).map((p, i) => `Passenger ${i + 1}: ${p.allocation?.label ?? "-"}`);
        await createNotification(out.b.uid, { type: "BOOKING_STATUS", title: `Chart prepared for ${out.b.reference}`, body: `Final status. ${finals.join(". ")}.`, bookingId: d.id, push: { kind: "chart", ref: out.b.reference, finals } });
        await deliverChartStatus(d.id);
      } else if (out.kind === "moved") {
        moved++;
        const text = `${out.b.journey.trainNumber} ${out.b.journey.trainName} had no berth for you, so as you agreed your ticket is now on ${out.to.trainNumber} ${out.to.trainName}, leaving ${out.to.fromName} on ${formatDateIST(out.to.journeyDate)} at ${out.to.departure}. Your berths are confirmed. Your PNR is the same and nothing more was charged.`;
        await createNotification(out.b.uid, { type: "BOOKING_STATUS", title: `${out.b.reference}: you have a confirmed berth on another train`, body: text, bookingId: d.id, push: { kind: "otherTrain", ref: out.b.reference, train: `${out.to.trainNumber} ${out.to.trainName}`, from: String(out.to.fromName), date: String(out.to.journeyDate), time: String(out.to.departure) } });
        await deliverTicket(d.id, { title: "Your ticket has moved to another train", intro: text });
      } else {
        dropped++;
        await createNotification(out.b.uid, {
          type: "BOOKING_CANCELLED",
          title: `${out.b.reference} was not confirmed`,
          body: `Your waitlisted ticket was not confirmed when the chart was prepared, so it has been cancelled.${out.refundPaise > 0 ? ` A refund of ${formatINR(out.refundPaise)} is pending.` : ""}`,
          bookingId: d.id,
          push: { kind: "dropped", ref: out.b.reference, refundPaise: out.refundPaise },
        });
        await deliverNotConfirmed(d.id, out.refundPaise);
      }
    } catch (e) {
      logger.warn("Chart preparation failed", { bookingId: d.id, err: (e as Error).message });
    }
  }
  // The full chart of each train run goes to operations once.
  for (const r of runs.values()) await deliverRunChart(r.trainId, r.startDate, now);
  return { charted, dropped, moved };
}

/**
 * One-off: bookings confirmed before every train booking got a chart time are given one, so their passengers
 * also receive the chart email. Recorded in meta/migrations so it runs once.
 */
export async function backfillChartTimes(now = Date.now()): Promise<number> {
  const flag = db().collection("meta").doc("migrations");
  if ((await flag.get()).data()?.chartAtAllTrainBookings) return 0;
  const snap = await db().collection("bookings").where("chartAt", "==", null).limit(2000).get();
  let n = 0;
  let batch = db().batch();
  for (const d of snap.docs) {
    const b = d.data();
    const dep = Number(b.journey?.departureEpoch ?? 0);
    if (b.mode !== "train" || b.status !== "CONFIRMED" || b.chartPrepared || dep <= now) continue;
    batch.update(d.ref, { chartAt: dep - CHART_LEAD_MS });
    if (++n % 400 === 0) {
      await batch.commit();
      batch = db().batch();
    }
  }
  await batch.commit();
  await flag.set({ chartAtAllTrainBookings: true, chartAtBackfilled: n, at: now }, { merge: true });
  return n;
}
