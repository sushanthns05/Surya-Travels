/**
 * Changes a customer can make to a train ticket after booking it:
 *  - another boarding station, until the chart is prepared. Only where they board changes: the berth stays theirs
 *    from the original station, and the fare and refund times stay those of the original journey.
 *  - a transfer to family members, once per ticket, until some hours before departure.
 */
import { FieldValue, type Transaction } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { writeAudit } from "../lib/audit";
import { getSettings } from "../lib/settings";
import { getRetimeFrom } from "../lib/timetable";
import type { CallContext } from "../lib/context";
import {
  addDays, boardingOf, canTransferQuota, CHILD_FREE_AGE, FAMILY_RELATION_LABELS, formatDateIST, getStation, isAfterChart, isHeldQuota, istToEpoch, QUOTA_NAMES,
  quotaPassengerError, trainOn, type BoardingPoint, type BookingSettings, type FamilyRelation, type IdProof, type Quota, type Train,
} from "../shared";
import { loadTrain } from "../trains/service";
import { deliverTicket } from "../notifications/messages";
import { createNotification } from "../notifications/service";
import { dropMealOrders } from "../meals/service";
import { activePassengers, type BookingDoc } from "./service";

/** Someone this age or over must lead a ticket and carry the photo ID. */
const LEAD_AGE = 12;

/** The caller's own booking. "Not yours" and "does not exist" get the same answer, so ids can't be probed. */
async function ownBooking(ctx: CallContext, bookingId: string, tx?: Transaction): Promise<BookingDoc> {
  const ref = db().collection("bookings").doc(bookingId);
  const snap = tx ? await tx.get(ref) : await ref.get();
  const b = snap.data() as BookingDoc | undefined;
  if (!b || b.uid !== ctx.uid) return fail("not-found", "Booking not found.");
  return b;
}

/** Stations the ticket can board at: from the original station up to the one before the destination. */
function stationsOf(train: Train, j: BookingDoc["journey"], retimeFrom: string | null): BoardingPoint[] {
  const startDate = String(j.startDate);
  const stops = trainOn(train, startDate, retimeFrom).stops;
  const a = stops.findIndex((s) => s.code === j.from);
  const b = stops.findIndex((s) => s.code === j.to);
  if (a < 0 || b <= a) return [];
  return stops.slice(a, b).flatMap((s) =>
    s.departure ? [{ code: s.code, name: getStation(s.code)?.name ?? s.code, departure: s.departure, date: addDays(startDate, s.dayOffset), epoch: istToEpoch(startDate, s.departure, s.dayOffset) }] : [],
  );
}

/** Why the boarding station can't be changed now, or null when it can. */
function boardingBlocked(b: BookingDoc, rules: BookingSettings, now: number): string | null {
  if (b.mode !== "train") return "Only the boarding station of a train ticket can be changed.";
  if (!rules.boardingChange) return "Changing the boarding station is switched off at the moment.";
  if (b.status !== "CONFIRMED") return "The boarding station can be changed once the booking is confirmed.";
  if (b.chartPrepared || isAfterChart(b.journey.departureEpoch, now)) return "The chart for this train has been prepared, so the boarding station can no longer be changed.";
  if (b.claim?.status === "PENDING") return "A refund claim is open on this ticket. Withdraw it first.";
  return null;
}

/** Stations to choose from, and whether the change is still possible. */
export async function getBoardingOptions(ctx: CallContext, bookingId: string) {
  const b = await ownBooking(ctx, bookingId);
  const reason = boardingBlocked(b, (await getSettings()).booking, ctx.now);
  if (reason) return { allowed: false, reason, current: null, stations: [] as BoardingPoint[] };
  const train = await loadTrain(String(b.journey.trainId));
  return { allowed: true, reason: null, current: boardingOf(b.journey).code, stations: stationsOf(train, b.journey, await getRetimeFrom()) };
}

export async function changeBoarding(ctx: CallContext, input: { bookingId: string; station: string }) {
  const rules = (await getSettings()).booking;
  const retimeFrom = await getRetimeFrom();
  const out = await db().runTransaction(async (tx) => {
    const b = await ownBooking(ctx, input.bookingId, tx);
    const reason = boardingBlocked(b, rules, ctx.now);
    if (reason) fail("failed-precondition", reason);
    const train = await loadTrain(String(b.journey.trainId), tx);
    const to = stationsOf(train, b.journey, retimeFrom).find((s) => s.code === input.station);
    if (!to) return fail("invalid-argument", "This train does not pick up passengers at that station on your journey.");
    const from = boardingOf(b.journey);
    if (from.code === to.code) return fail("invalid-argument", `You are already boarding at ${to.name}.`);
    // Going back to the original station simply removes the change.
    tx.update(db().collection("bookings").doc(input.bookingId), { journey: { ...b.journey, boardAt: to.code === b.journey.from ? null : to }, updatedAt: FieldValue.serverTimestamp() });
    writeAudit(ctx, { action: "booking.boarding.change", entityType: "booking", entityId: input.bookingId, before: { station: from.code }, after: { station: to.code } }, tx);
    return { b, to };
  });
  // Meals for stations before the new one can't reach anybody.
  const dropped = await dropMealOrders({ bookingId: input.bookingId }, "Boarding station changed", (o) => o.dueEpoch < out.to.epoch && o.station !== out.to.code);
  const text = `Board ${out.b.journey.trainNumber} at ${out.to.name} (${out.to.code}) on ${formatDateIST(out.to.date)} at ${out.to.departure}. Your berth and fare have not changed.${dropped ? " Meals ordered for an earlier station have been cancelled." : ""}`;
  await createNotification(out.b.uid, { type: "BOOKING_STATUS", title: `Boarding station changed for ${out.b.reference}`, body: text, bookingId: input.bookingId });
  await deliverTicket(input.bookingId, { title: "Your boarding station has changed", intro: text });
  return { bookingId: input.bookingId, boarding: out.to };
}

export interface TransferInput {
  bookingId: string;
  passengers: { index: number; name: string; age: number; gender: "M" | "F" | "O"; relation: FamilyRelation }[];
  idProof?: IdProof | null;
}

/** Why a ticket can't be transferred now, or null when it can. */
function transferBlocked(b: BookingDoc, rules: BookingSettings, now: number): string | null {
  if (b.mode !== "train") return "Only train tickets can be transferred.";
  if (!rules.ticketTransfer) return "Ticket transfer is switched off at the moment.";
  if (b.status !== "CONFIRMED") return "Only a confirmed ticket can be transferred.";
  if (b.transfer) return "This ticket has already been transferred once, so it can't be transferred again.";
  if (!canTransferQuota(b.journey.quota as string)) return `${QUOTA_NAMES[b.journey.quota as Quota]} tickets can't be transferred.`;
  if (b.journey.departureEpoch - now < rules.transferHoursBefore * 3_600_000) return `A ticket can be transferred only until ${rules.transferHoursBefore} hours before departure.`;
  if (b.claim?.status === "PENDING") return "A refund claim is open on this ticket. Withdraw it first.";
  return null;
}

/** Gives the places of one or more passengers to members of their family. The berths and the fare stay the same. */
export async function transferTicket(ctx: CallContext, input: TransferInput) {
  const settings = await getSettings();
  const ref = db().collection("bookings").doc(input.bookingId);
  const out = await db().runTransaction(async (tx) => {
    const b = await ownBooking(ctx, input.bookingId, tx);
    const reason = transferBlocked(b, settings.booking, ctx.now);
    if (reason) fail("failed-precondition", reason);
    if (new Set(input.passengers.map((p) => p.index)).size !== input.passengers.length) fail("invalid-argument", "Choose each passenger only once.");
    const passengers = b.passengers.slice();
    const changed = input.passengers.map((n) => {
      const p = b.passengers[n.index];
      if (!p) return fail("invalid-argument", "Choose a passenger on this ticket.");
      if (p.allocation?.status !== "CNF") fail("failed-precondition", `${p.name} doesn't have a confirmed berth, so their place can't be transferred.`);
      if (b.fare.concessions?.some((c) => c.passenger === n.index)) fail("failed-precondition", `${p.name} paid a concession fare, so their place can't be transferred.`);
      if (n.age < CHILD_FREE_AGE) fail("invalid-argument", `The new passenger must be ${CHILD_FREE_AGE} or over, because the place includes a berth.`);
      if (n.name.toLowerCase() === p.name.toLowerCase()) fail("invalid-argument", `Enter the name of the family member who will travel instead of ${p.name}.`);
      passengers[n.index] = { ...p, name: n.name, age: n.age, gender: n.gender };
      return { index: n.index, fromName: p.name, toName: n.name, relation: n.relation };
    });
    const travelling = activePassengers(b);
    const lead = travelling.find((i) => passengers[i]!.age >= LEAD_AGE);
    if (lead === undefined) return fail("invalid-argument", `At least one passenger must be ${LEAD_AGE} years or older.`);
    // Quotas for some passengers only (Ladies, Senior Citizen) still have to fit whoever travels now.
    const quota = b.journey.quota as Quota | undefined;
    if (isHeldQuota(quota)) {
      const wrong = quotaPassengerError(quota, travelling.map((i) => passengers[i]!), settings.quotas.quotas[quota].maxPassengers);
      if (wrong) fail("invalid-argument", wrong);
    }
    // The photo ID belonged to someone who no longer travels: one passenger of the new party has to give theirs.
    let idProof = b.idProof ?? null;
    if (!idProof || changed.some((c) => c.index === idProof!.passenger)) {
      if (input.idProof) idProof = { type: input.idProof.type, last4: input.idProof.last4, passenger: lead! };
      else if (settings.booking.requireIdProof) fail("invalid-argument", `Add a photo ID for ${passengers[lead!]!.name}: choose the type and enter its last 4 characters.`, { fields: { "idProof.last4": "Enter the last 4 characters of the photo ID" } });
      else idProof = null;
    }
    const transfer = { at: ctx.now, byUid: ctx.uid, passengers: changed };
    tx.update(ref, { passengers, idProof, transfer, updatedAt: FieldValue.serverTimestamp() });
    writeAudit(
      ctx,
      {
        action: "booking.transfer",
        entityType: "booking",
        entityId: input.bookingId,
        before: { passengers: changed.map((c) => ({ index: c.index, name: c.fromName, age: b.passengers[c.index]!.age, gender: b.passengers[c.index]!.gender })) },
        after: { passengers: changed.map((c) => ({ index: c.index, name: c.toName, age: passengers[c.index]!.age, gender: passengers[c.index]!.gender, relation: c.relation })) },
        note: `Transferred to family: ${changed.map((c) => FAMILY_RELATION_LABELS[c.relation]).join(", ")}`,
      },
      tx,
    );
    return { b, changed };
  });
  const text = `${out.changed.map((c) => `${c.toName} now travels instead of ${c.fromName}`).join(". ")}. A ticket can be transferred only once.`;
  await createNotification(out.b.uid, { type: "BOOKING_STATUS", title: `Ticket ${out.b.reference} transferred`, body: text, bookingId: input.bookingId });
  await deliverTicket(input.bookingId, { title: "Your ticket has been transferred", intro: text });
  return { bookingId: input.bookingId, transferred: out.changed.length };
}

/**
 * Lets the customer agree, or stop agreeing, to be moved to another train if everyone on the ticket is still
 * waitlisted when the chart is prepared.
 */
export async function setAlternateConsent(ctx: CallContext, input: { bookingId: string; agree: boolean }) {
  const rules = (await getSettings()).booking;
  await db().runTransaction(async (tx) => {
    const b = await ownBooking(ctx, input.bookingId, tx);
    if (b.mode !== "train" || (b.journey.quota ?? "GN") !== "GN") fail("failed-precondition", "Only General quota train tickets can be moved to another train.");
    if (input.agree && !rules.alternateTrain) fail("failed-precondition", "Moving to another train is switched off at the moment.");
    if (b.status !== "CONFIRMED" || b.chartPrepared || isAfterChart(b.journey.departureEpoch, ctx.now)) fail("failed-precondition", "The chart for this train has been prepared, so this can no longer be changed.");
    if (input.agree && !b.passengers.some((p) => p.allocation?.status === "WL")) fail("failed-precondition", "Nobody on this ticket is waitlisted.");
    if (!!b.alternateOk === input.agree) return;
    tx.update(db().collection("bookings").doc(input.bookingId), { alternateOk: input.agree, updatedAt: FieldValue.serverTimestamp() });
    writeAudit(ctx, { action: "booking.alternate.consent", entityType: "booking", entityId: input.bookingId, before: { alternateOk: !!b.alternateOk }, after: { alternateOk: input.agree } }, tx);
  });
  return { bookingId: input.bookingId, agree: input.agree };
}
