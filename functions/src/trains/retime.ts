import { db } from "../lib/firebase";
import { writeAudit } from "../lib/audit";
import type { CallContext } from "../lib/context";
import { getRetimeFrom, setRetimeCache } from "../lib/timetable";
import { invalidateCaches } from "../lib/catalogCache";
import { addDays, CHART_LEAD_MS, EXPRESS_RETIME_DATE, isRetimedType, istToEpoch, todayIST, trainOn, type BoardingPoint, type Train } from "../shared";
import { createNotification } from "../notifications/service";
import { deliverTicket } from "../notifications/messages";
import { loadTrain } from "./service";

/** A booked journey whose times move when the timetable switches. */
export interface RetimedBooking {
  bookingId: string;
  reference: string;
  status: string;
  trainNumber: string;
  trainName: string;
  from: string;
  to: string;
  startDate: string;
  passengers: number;
  old: { journeyDate: string; departure: string; arrival: string };
  next: { journeyDate: string; departure: string; arrival: string; departureEpoch: number; arrivalEpoch: number; durationMin: number };
  /** New times at the boarding station the customer changed to, if any. */
  boardAt?: BoardingPoint;
}

type Journey = {
  trainId: string;
  trainNumber: string;
  trainName: string;
  from: string;
  to: string;
  startDate: string;
  journeyDate: string;
  departure: string;
  arrival: string;
};

/** Train bookings still to travel (not cancelled, expired or failed) on trains the faster timetable covers. */
async function upcomingExpressBookings(now: number) {
  const today = todayIST(now);
  const snap = await db().collection("bookings").where("mode", "==", "train").get();
  const trains = new Map<string, Train | null>();
  const out: { id: string; data: Record<string, unknown>; j: Journey; train: Train }[] = [];
  for (const d of snap.docs) {
    const data = d.data() as Record<string, unknown>;
    const status = String(data.status);
    if (status !== "CONFIRMED" && status !== "PENDING_PAYMENT") continue;
    const j = data.journey as Journey | undefined;
    if (!j?.trainId || !j.startDate || j.startDate < addDays(today, -2)) continue;
    if (!trains.has(j.trainId)) trains.set(j.trainId, await loadTrain(j.trainId).catch(() => null));
    const train = trains.get(j.trainId);
    if (!train || !isRetimedType(train)) continue;
    out.push({ id: d.id, data, j, train });
  }
  return out;
}

/** Each booking's times on the timetable that applies with `retimeFrom` (null = old timetable), where they differ. */
async function bookingsToRetime(retimeFrom: string | null, now: number): Promise<RetimedBooking[]> {
  const list: RetimedBooking[] = [];
  for (const { id, data, j, train } of await upcomingExpressBookings(now)) {
    const t = trainOn(train, j.startDate, retimeFrom);
    const a = t.stops.find((s) => s.code === j.from);
    const b = t.stops.find((s) => s.code === j.to);
    if (!a?.departure || !b?.arrival) continue;
    const journeyDate = addDays(j.startDate, a.dayOffset);
    if (a.departure === j.departure && b.arrival === j.arrival && journeyDate === j.journeyDate) continue;
    const departureEpoch = istToEpoch(j.startDate, a.departure, a.dayOffset);
    const arrivalEpoch = istToEpoch(j.startDate, b.arrival, b.dayOffset);
    const board = (data.journey as { boardAt?: BoardingPoint | null }).boardAt;
    const stop = board && t.stops.find((s) => s.code === board.code);
    list.push({
      ...(board && stop?.departure ? { boardAt: { ...board, departure: stop.departure, date: addDays(j.startDate, stop.dayOffset), epoch: istToEpoch(j.startDate, stop.departure, stop.dayOffset) } } : {}),
      bookingId: id,
      reference: String(data.reference ?? id),
      status: String(data.status),
      trainNumber: j.trainNumber,
      trainName: j.trainName,
      from: j.from,
      to: j.to,
      startDate: j.startDate,
      passengers: Array.isArray(data.passengers) ? data.passengers.length : 0,
      old: { journeyDate: j.journeyDate, departure: j.departure, arrival: j.arrival },
      next: { journeyDate, departure: a.departure, arrival: b.arrival, departureEpoch, arrivalEpoch, durationMin: Math.round((arrivalEpoch - departureEpoch) / 60_000) },
    });
  }
  return list.sort((x, y) => x.next.departureEpoch - y.next.departureEpoch);
}

/** Admin view: is the faster timetable on, and which booked journeys would move if it were switched on (or off). */
export async function getExpressRetime(now: number) {
  const current = await getRetimeFrom();
  const target = current ? null : EXPRESS_RETIME_DATE;
  return {
    retimeFrom: current,
    plannedFrom: EXPRESS_RETIME_DATE,
    /** Bookings whose times change if the switch is flipped now. */
    affected: await bookingsToRetime(target, now),
  };
}

/**
 * Switch the faster Express timetable on (from `EXPRESS_RETIME_DATE`) or off. Booked journeys on those trips
 * move to the new times (same train, run, coach and berth); each passenger gets an in-app notice, and the
 * updated e-ticket by email when `emailPassengers` is set.
 */
export async function setExpressRetime(ctx: CallContext, input: { enabled: boolean; emailPassengers: boolean }) {
  const before = await getRetimeFrom();
  const value = input.enabled ? EXPRESS_RETIME_DATE : null;
  const moved = await bookingsToRetime(value, ctx.now);
  await db().collection("appSettings").doc("timetable").set({ expressRetimeFrom: value, updatedAt: ctx.now, updatedBy: ctx.uid }, { merge: true });
  setRetimeCache(value);
  // Search results, running status and the line plan all pick up the new times at once.
  invalidateCaches();
  let emailed = 0;
  for (const m of moved) {
    const ref = db().collection("bookings").doc(m.bookingId);
    await db().runTransaction(async (tx) => {
      const chartAt = (await tx.get(ref)).data()?.chartAt;
      tx.update(ref, {
        "journey.journeyDate": m.next.journeyDate,
        "journey.departure": m.next.departure,
        "journey.arrival": m.next.arrival,
        "journey.departureEpoch": m.next.departureEpoch,
        "journey.arrivalEpoch": m.next.arrivalEpoch,
        "journey.durationMin": m.next.durationMin,
        ...(m.boardAt ? { "journey.boardAt": m.boardAt } : {}),
        // The chart stays four hours before departure; null means it has been prepared.
        ...(typeof chartAt === "number" ? { chartAt: m.next.departureEpoch - CHART_LEAD_MS } : {}),
        retimedAt: ctx.now,
      });
    });
    const snap = await ref.get();
    const uid = String(snap.data()?.uid ?? "");
    if (uid && !uid.startsWith("counter:"))
      await createNotification(uid, {
        type: "ANNOUNCEMENT",
        title: `New timings for ${m.trainNumber} on your ticket ${m.reference}`,
        body: `Surya's faster timetable: departs ${m.from} at ${m.next.departure} (was ${m.old.departure}${m.next.journeyDate !== m.old.journeyDate ? `, ${m.old.journeyDate}` : ""}) on ${m.next.journeyDate}, arrives ${m.to} at ${m.next.arrival}. Same coach and berth.`,
      }).catch(() => undefined);
    if (input.emailPassengers && m.status === "CONFIRMED") {
      const r = await deliverTicket(m.bookingId).catch(() => null);
      if (r && !("skipped" in r) && (r as { status?: string }).status === "SENT") emailed++;
    }
  }
  await writeAudit(ctx, {
    action: "timetable.expressRetime",
    entityType: "appSettings",
    entityId: "timetable",
    before: { expressRetimeFrom: before },
    after: { expressRetimeFrom: value, bookingsMoved: moved.length, emailed },
  });
  return { retimeFrom: value, moved: moved.length, emailed, bookings: moved };
}
