/**
 * The switch to the train list of 26 December 2026 (catalog/trainList.ts). It happens once, when a Super Admin loads
 * the Surya timetable: the new trains start, every other train runs for the last time the day before, and tickets
 * booked on those move to the new train nearest their time between the same two stations. The passenger keeps the
 * PNR, class and fare, is emailed the new train, and may cancel before departure for everything paid. A ticket no
 * new train can take is cancelled with a full refund. Loading again finishes a switch that was interrupted.
 */
import { FieldValue, type DocumentData } from "firebase-admin/firestore";
import { buildTrainList, TRAIN_LIST_DATE } from "../catalog/trainList";
import { invalidateCaches } from "../lib/catalogCache";
import type { CallContext } from "../lib/context";
import { db } from "../lib/firebase";
import { logger } from "firebase-functions";
import { writeAudit } from "../lib/audit";
import { getRetimeFrom } from "../lib/timetable";
import { createNotification } from "../notifications/service";
import { deliverTicket } from "../notifications/messages";
import { addDays, boardingOf, formatDateIST, isListedTrain, QUOTA_NAMES, runsOn, todayIST, trainForJourney, type Train, type TrainClass } from "../shared";
import { planMove, type AlternateRun } from "./alternateMove";
import { journeyTimes, matchTrains, segment } from "./service";
import { queueFields } from "./waitlist";

/** Passengers need this long to read the email and reach the other train. */
const NOTICE_MS = 60 * 60_000;
/** A train on the day before or after counts only when it leaves this close to the booked time. */
const NEXT_DAY_MS = 3 * 3_600_000;
const MAX_TRIES = 12;

/** First day of the new list: 26 December 2026, or tomorrow when it is loaded later than that (IST). */
export const listStartDate = (now: number): string => {
  const today = todayIST(now);
  return today < TRAIN_LIST_DATE ? TRAIN_LIST_DATE : addDays(today, 1);
};

/** The first day of the list as it was switched on, or null before that. */
export async function trainListFrom(): Promise<string | null> {
  const v = (await db().collection("appSettings").doc("timetable").get()).data()?.trainListFrom;
  return typeof v === "string" ? v : null;
}

/** Gives every train that is not on the list its last day of service. Returns how many trains that changed. */
export async function retireOtherTrains(from: string): Promise<number> {
  const last = addDays(from, -1);
  const old = (await db().collection("trains").get()).docs.filter((d) => {
    const t = d.data() as Train;
    return !isListedTrain(t) && (!t.serviceEndDate || t.serviceEndDate > last);
  });
  for (let i = 0; i < old.length; i += 100) {
    const batch = db().batch();
    for (const d of old.slice(i, i + 100)) batch.update(d.ref, { serviceEndDate: last, updatedAt: FieldValue.serverTimestamp() });
    await batch.commit();
  }
  await db().collection("appSettings").doc("timetable").set({ trainListFrom: from }, { merge: true });
  return old.length;
}

/** Tickets still to travel on a run that is no longer there. */
async function ticketsOnOldTrains(from: string): Promise<{ id: string; b: DocumentData }[]> {
  const snap = await db().collection("bookings").where("mode", "==", "train").get();
  const listed = new Set(buildTrainList(from).map((t) => t.id));
  return snap.docs
    .map((d) => ({ id: d.id, b: d.data() }))
    .filter(({ b }) => (b.status === "CONFIRMED" || b.status === "PENDING_PAYMENT") && b.journey?.trainId && !listed.has(String(b.journey.trainId)) && String(b.journey.startDate ?? b.journey.journeyDate) >= from);
}

/** New trains a ticket could move to, nearest to its booked departure first. */
export function nearestRuns(b: DocumentData, trains: Train[], now: number, retimeFrom: string | null): AlternateRun[] {
  // Someone who moved their boarding station forward is waiting there, not at the original station.
  const board = boardingOf(b.journey);
  const runs: (AlternateRun & { gap: number })[] = [];
  for (const m of matchTrains(trains, [board.code], new Set([String(b.journey.to)]), b.journey.classCode as TrainClass).matches) {
    for (const shift of [-1, 0, 1]) {
      const date = addDays(board.date, shift);
      const train = trainForJourney(m.train, m.from, date, retimeFrom);
      const seg = segment(train, m.from, m.to);
      if (!seg) continue;
      const times = journeyTimes(train, seg.a, seg.b, date);
      const gap = Math.abs(times.departureEpoch - board.epoch);
      if (!runsOn(train, times.startDate) || times.departureEpoch < now + NOTICE_MS || (shift !== 0 && gap > NEXT_DAY_MS)) continue;
      runs.push({ trainId: train.id, date, from: m.from, to: m.to, departureEpoch: times.departureEpoch, gap });
    }
  }
  return runs
    .sort((x, y) => x.gap - y.gap || x.departureEpoch - y.departureEpoch)
    .slice(0, MAX_TRIES)
    .map(({ gap: _gap, ...run }) => run);
}

/** For the admin page, before loading: what the switch will do to the tickets already booked. */
export async function trainListPlan(now: number): Promise<{ from: string; done: boolean; trains: number; move: number; cancel: number; refundPaise: number }> {
  const known = await trainListFrom();
  const from = known ?? listStartDate(now);
  const trains = buildTrainList(from);
  const retimeFrom = await getRetimeFrom();
  const out = { from, done: !!known, trains: trains.length, move: 0, cancel: 0, refundPaise: 0 };
  for (const { b } of await ticketsOnOldTrains(from)) {
    if (nearestRuns(b, trains, now, retimeFrom).length) out.move++;
    else {
      out.cancel++;
      if (b.payment) out.refundPaise += Number(b.fare?.totalPaise ?? 0);
    }
  }
  return out;
}

export interface TicketMoves {
  moved: number;
  emailed: number;
  /** Tickets that could not be moved because of an error. They keep their old train until the timetable is loaded again. */
  failed: { id: string; text: string }[];
}

/** Confirmed passengers choose berths first, then RAC, then the waiting list; earlier bookings before later ones. */
const turn = (b: DocumentData) => Math.max(0, ...((b.passengers ?? []) as { allocation?: { status?: string } }[]).map((p) => (p.allocation?.status === "WL" ? 2 : p.allocation?.status === "RAC" ? 1 : 0)));

/** Moves every ticket it can to the nearest new train, with confirmed berths. The rest are left for a full refund. */
export async function moveTicketsToList(ctx: CallContext): Promise<TicketMoves> {
  const from = await trainListFrom();
  const out: TicketMoves = { moved: 0, emailed: 0, failed: [] };
  if (!from) return out;
  const trains = buildTrainList(from);
  const retimeFrom = await getRetimeFrom();
  const tickets = (await ticketsOnOldTrains(from)).sort((x, y) => turn(x.b) - turn(y.b) || String(x.b.reference).localeCompare(String(y.b.reference)));
  for (const { id, b: first } of tickets) {
    try {
      const runs = nearestRuns(first, trains, ctx.now, retimeFrom);
      if (!runs.length) continue;
      const ref = db().collection("bookings").doc(id);
      const done = await db().runTransaction(async (tx) => {
        const b = (await tx.get(ref)).data();
        if (!b || (b.status !== "CONFIRMED" && b.status !== "PENDING_PAYMENT") || b.journey.trainId !== first.journey.trainId) return null;
        const move = await planMove(tx, b, runs, ctx.now);
        if (!move) return null;
        // The berths come from General, whatever quota the ticket was sold in. The old run no longer exists, so
        // nothing has to be given back there.
        const journey: DocumentData = { ...move.booking.journey, quota: "GN", quotaName: QUOTA_NAMES.GN };
        move.write();
        tx.update(ref, {
          journey,
          passengers: move.booking.passengers,
          movedFrom: { ...move.booking.movedFrom, reason: "TIMETABLE", departure: b.journey.departure, journeyDate: b.journey.journeyDate },
          freeCancel: true,
          chartPrepared: false,
          ...queueFields(move.invId, move.allocations, move.departureEpoch, ctx.now),
          updatedAt: FieldValue.serverTimestamp(),
        });
        writeAudit(ctx, { action: "booking.trainList.move", entityType: "booking", entityId: id, before: { trainNumber: b.journey.trainNumber, startDate: b.journey.startDate }, after: { trainNumber: journey.trainNumber, startDate: journey.startDate }, note: "Moved to the new train list" }, tx);
        return { b, to: journey };
      });
      if (!done) continue;
      out.moved++;
      const { b, to } = done;
      const intro =
        `Surya has a new train timetable from ${formatDateIST(from)}, so ${b.journey.trainNumber} ${b.journey.trainName} no longer runs. ` +
        `Your ticket is now on ${to.trainNumber} ${to.trainName}, leaving ${to.fromName} on ${formatDateIST(to.journeyDate)} at ${to.departure} (you booked ${formatDateIST(b.journey.journeyDate)}, ${b.journey.departure}) and reaching ${to.toName} at ${to.arrival}. ` +
        `Your berths are confirmed, your PNR and class are the same, and nothing more is charged. If this train doesn't suit you, cancel before it leaves and we will refund everything you paid.`;
      const title = "Your train has changed";
      if (b.uid && !String(b.uid).startsWith("counter:")) await createNotification(String(b.uid), { type: "BOOKING_STATUS", title: `${b.reference}: your train has changed`, body: intro, bookingId: id }).catch(() => undefined);
      if (b.status !== "CONFIRMED") continue;
      const r = await deliverTicket(id, { title, intro });
      if ("email" in r && r.email === "SENT") out.emailed++;
    } catch (e) {
      logger.warn("Moving a ticket to the new train list failed", { bookingId: id, err: (e as Error).message });
      out.failed.push({ id, text: `${first.reference}: ${(e as Error).message}` });
    }
  }
  invalidateCaches();
  return out;
}
