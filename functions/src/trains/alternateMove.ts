/**
 * Moving a ticket that is still fully waitlisted to another train when its chart is prepared, if the customer agreed
 * beforehand. The other train goes between the same stations in the same class, leaves no earlier than the one booked
 * and within the hours set by the admins, and must have a confirmed berth for everyone. The PNR and the amount paid
 * stay the same: nothing more is charged and no difference is refunded.
 */
import { type DocumentData, type DocumentReference, type Transaction } from "firebase-admin/firestore";
import { catalog } from "../lib/catalogCache";
import { db } from "../lib/firebase";
import { AppError } from "../lib/errors";
import { getRetimeFrom } from "../lib/timetable";
import { addDays, bookedAs, boardingOf, CHILD_FREE_AGE, getStation, isAfterChart, runsOn, trainForJourney, type MovedFrom, type Train, type TrainClass } from "../shared";
import { freeOnLeg, type PassengerAllocation } from "./berths";
import { allocatePassengers, currentBookingFree, inventoryFromSnap, journeyTimes, loadTrain, matchTrains, scheduleId, segment, trainInventoryId, writeTrainInventory } from "./service";

/** Customers need this long to read the news and reach the other train. */
const NOTICE_MS = 60 * 60_000;
/** Trains tried for one ticket. */
const MAX_TRIES = 12;

export interface AlternateRun {
  trainId: string;
  /** Date of boarding. */
  date: string;
  from: string;
  to: string;
  departureEpoch: number;
}

/** Trains this ticket could move to, in order of departure. Berths are checked later, inside the transaction. */
export async function alternateRuns(b: DocumentData, now: number, maxHours: number): Promise<AlternateRun[]> {
  // Someone who moved their boarding station forward is waiting there, not at the original station.
  const board = boardingOf(b.journey);
  const earliest = Math.max(board.epoch, now + NOTICE_MS);
  const latest = board.epoch + maxHours * 3_600_000;
  const all = (await catalog<Omit<Train, "id">>("trains", now)) as Train[];
  const retimeFrom = await getRetimeFrom();
  const runs: AlternateRun[] = [];
  for (const m of matchTrains(all, [board.code], new Set([String(b.journey.to)]), b.journey.classCode as TrainClass).matches) {
    if (m.train.id === b.journey.trainId) continue;
    for (let date = board.date, n = 0; n <= Math.ceil(maxHours / 24); n++, date = addDays(date, 1)) {
      const train = trainForJourney(m.train, m.from, date, retimeFrom);
      const seg = segment(train, m.from, m.to);
      if (!seg) continue;
      const times = journeyTimes(train, seg.a, seg.b, date);
      if (runsOn(train, times.startDate) && times.departureEpoch >= earliest && times.departureEpoch <= latest)
        runs.push({ trainId: train.id, date, from: m.from, to: m.to, departureEpoch: times.departureEpoch });
    }
  }
  return runs.sort((x, y) => x.departureEpoch - y.departureEpoch).slice(0, MAX_TRIES);
}

export interface Move {
  invId: string;
  allocations: PassengerAllocation[];
  /** Fields to store on the booking. */
  booking: { journey: DocumentData; passengers: DocumentData[]; movedFrom: MovedFrom };
  departureEpoch: number;
  write: () => void;
}

/**
 * Finds the first of these trains with a confirmed berth for everyone still on the ticket. Only reads; `write` takes
 * the berths. Null when none has room.
 */
export async function planMove(tx: Transaction, b: DocumentData, runs: AlternateRun[], now: number): Promise<Move | null> {
  const cls = b.journey.classCode as TrainClass;
  const passengers = b.passengers as { age: number; berthPreference?: string; allocation?: PassengerAllocation }[];
  const travelling = passengers.map((p, i) => ({ p, i })).filter(({ p }) => p.allocation?.status !== "CAN");
  const need = travelling.filter(({ p }) => p.age >= CHILD_FREE_AGE).length;
  const retimeFrom = await getRetimeFrom();
  for (const run of runs) {
    const train = trainForJourney(await loadTrain(run.trainId, tx), run.from, run.date, retimeFrom);
    const seg = segment(train, run.from, run.to);
    if (!train.active || train.isDemo !== !!b.isDemo || !train.classes[cls] || !seg) continue;
    const times = journeyTimes(train, seg.a, seg.b, run.date);
    const ref: DocumentReference = db().collection("trainInventory").doc(trainInventoryId(train.id, times.startDate, cls));
    const [invSnap, sched] = await Promise.all([tx.get(ref), tx.get(db().collection("schedules").doc(scheduleId("train", train.id, times.startDate)))]);
    const s = sched.data();
    const inv = inventoryFromSnap(invSnap, train, times.startDate, cls, !(s?.bookingOpen === false || s?.cancelled === true), "GN", now);
    const leg = { from: run.from, to: run.to };
    const afterChart = isAfterChart(times.departureEpoch, now);
    if (!inv.bookingOpen || (afterChart ? currentBookingFree(inv, leg) : freeOnLeg(inv, leg)) < need) continue;
    let given: PassengerAllocation[];
    try {
      given = allocatePassengers(inv, cls, travelling.map(({ p }) => p.age), CHILD_FREE_AGE, { leg, prefs: travelling.map(({ p }) => p.berthPreference), rule: "CONFIRMED" });
    } catch (e) {
      if (e instanceof AppError) continue;
      throw e;
    }
    const moved = passengers.slice();
    // The status they booked stays on the ticket ("booked WL 5"), but not a berth on the train they leave.
    travelling.forEach(({ p, i }, n) => {
      const label = given[n]!.label;
      moved[i] = { ...p, allocation: { ...given[n]!, bookingLabel: bookedAs({ label, bookingLabel: p.allocation?.bookingLabel ?? p.allocation?.label }, true) ?? label } };
    });
    const j = b.journey;
    return {
      invId: ref.id,
      allocations: given,
      departureEpoch: times.departureEpoch,
      booking: {
        passengers: moved,
        movedFrom: { trainId: j.trainId, trainNumber: j.trainNumber, trainName: j.trainName, startDate: j.startDate, departureEpoch: j.departureEpoch, at: now },
        journey: {
          ...j,
          trainId: train.id,
          trainNumber: train.number,
          trainName: train.name,
          from: run.from,
          fromName: getStation(run.from)?.name ?? run.from,
          to: run.to,
          toName: getStation(run.to)?.name ?? run.to,
          journeyDate: run.date,
          startDate: times.startDate,
          departure: seg.a.departure,
          arrival: seg.b.arrival,
          departureEpoch: times.departureEpoch,
          arrivalEpoch: times.arrivalEpoch,
          durationMin: times.durationMin,
          distanceKm: seg.b.distanceKm - seg.a.distanceKm,
          boardAt: null,
          ...(afterChart ? { currentBooking: true } : {}),
        },
      },
      write: () => writeTrainInventory(tx, ref, train.id, times.startDate, cls, inv),
    };
  }
  return null;
}
