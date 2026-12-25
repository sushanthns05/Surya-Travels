/**
 * Admin passenger chart for one train run: who holds a confirmed berth, who is RAC and who is waitlisted, with
 * edits to passenger details and berth moves or swaps. Every edit is transactional and audited.
 */
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { writeAudit } from "../lib/audit";
import { bookedAs, CHILD_FREE_AGE, quotaCounts, stockOf, TRAIN_CLASSES, type BoardingPoint, type Quota, type TrainClass } from "../shared";
import { COACH_PREFIX, PER_COACH, berthSeq, cnfLabel, inventoryFromSnap, loadTrain, simulatedBerth, trainInventoryId, writeTrainInventory, type Berth, type Leg, type PassengerAllocation } from "./service";
import { getSettings } from "../lib/settings";
import { holdsBerth, isFreeFor, legsOverlap, moveRecord, occupyBerth, otherLegs, vacateBerth } from "./berths";

const ACTIVE = new Set(["CONFIRMED", "PENDING_PAYMENT"]);

interface ChartBooking {
  reference: string;
  status: string;
  paymentStatus: string;
  uid: string;
  contact: { email: string; phone: string };
  chartPrepared?: boolean;
  journey: { trainId: string; trainNumber: string; trainName: string; startDate: string; journeyDate: string; from: string; to: string; classCode: TrainClass; quota?: Quota; boardAt?: BoardingPoint | null; currentBooking?: boolean };
  passengers: { name: string; age: number; gender: string; allocation?: PassengerAllocation }[];
  idProof?: { type: string; last4: string; passenger: number } | null;
  movedFrom?: unknown;
  createdAt?: { toMillis(): number };
}

async function findTrainId(q: { trainId?: string; trainNumber?: string }): Promise<{ id: string; number: string; name: string }> {
  if (q.trainId) {
    const s = await db().collection("trains").doc(q.trainId).get();
    if (!s.exists) fail("not-found", "Train not found.");
    return { id: s.id, number: s.data()!.number, name: s.data()!.name };
  }
  const s = await db().collection("trains").where("number", "==", String(q.trainNumber ?? "").trim()).limit(1).get();
  if (s.empty) fail("not-found", `No train with number ${q.trainNumber}.`);
  return { id: s.docs[0].id, number: s.docs[0].data().number, name: s.docs[0].data().name };
}

/** Passenger chart of one train for one start date (all classes and quotas). */
export async function getTrainChart(q: { trainId?: string; trainNumber?: string; startDate: string; includeCancelled?: boolean }) {
  const train = await findTrainId(q);
  const [bookings, invs] = await Promise.all([
    db().collection("bookings").where("journey.trainId", "==", train.id).where("journey.startDate", "==", q.startDate).get(),
    db().collection("trainInventory").where("trainId", "==", train.id).where("startDate", "==", q.startDate).get(),
  ]);
  const passengers = bookings.docs.flatMap((d) => {
    const b = d.data() as ChartBooking;
    if (!q.includeCancelled && !ACTIVE.has(b.status)) return [];
    return b.passengers.map((p, index) => ({ p, index })).filter(({ p }) => q.includeCancelled || p.allocation?.status !== "CAN").map(({ p, index }) => ({
      bookingId: d.id,
      index,
      reference: b.reference,
      bookingStatus: b.status,
      paymentStatus: b.paymentStatus,
      chartPrepared: !!b.chartPrepared,
      classCode: b.journey.classCode,
      quota: b.journey.quota ?? "GN",
      from: b.journey.from,
      to: b.journey.to,
      boardAt: b.journey.boardAt?.code ?? null,
      currentBooking: !!b.journey.currentBooking,
      journeyDate: b.journey.journeyDate,
      contact: b.contact,
      bookedAt: b.createdAt?.toMillis() ?? null,
      name: p.name,
      age: p.age,
      gender: p.gender,
      allocation: p.allocation ? { ...p.allocation, bookingLabel: bookedAs(p.allocation, !!b.movedFrom) ?? undefined } : null,
      idProof: b.idProof && b.idProof.passenger === index ? { type: b.idProof.type, last4: b.idProof.last4 } : null,
    }));
  });
  const inventory = invs.docs
    .map((d) => {
      const v = d.data();
      return { classCode: v.classCode as TrainClass, quota: (v.quota ?? "GN") as Quota, capacity: v.capacity ?? 0, booked: v.booked ?? 0, rac: v.rac ?? 0, wl: v.wl ?? 0, blocked: (v.blocked ?? 0) as number, blockedReason: (v.blockedReason ?? null) as string | null, freeBerths: (v.freeBerths ?? []) as Berth[], quotaHeld: quotaCounts(v.quotaHeld), quotaSold: quotaCounts(v.quotaSold) };
    })
    .sort((a, b) => TRAIN_CLASSES.indexOf(a.classCode) - TRAIN_CLASSES.indexOf(b.classCode) || a.quota.localeCompare(b.quota));
  return { train, startDate: q.startDate, inventory, passengers };
}

export interface PassengerEdit {
  bookingId: string;
  index: number;
  name?: string;
  age?: number;
  gender?: "M" | "F" | "O";
  /** Move a confirmed passenger to this berth: any berth free for their journey, or swap with whoever holds it. */
  berth?: { coach: string; berth: number };
  reason: string;
}

function berthOf(cls: TrainClass, coach: string, berth: number): Berth {
  const prefix = COACH_PREFIX[cls];
  const m = new RegExp(`^${prefix}(\\d{1,2})$`).exec(coach.trim().toUpperCase());
  if (!m || +m[1] < 1) fail("invalid-argument", `Coach must look like ${prefix}1, ${prefix}2… for ${cls}.`);
  const per = PER_COACH[cls];
  if (!Number.isInteger(berth) || berth < 1 || berth > per) fail("invalid-argument", `Berth must be between 1 and ${per} in ${cls}.`);
  return simulatedBerth(cls, (+m![1] - 1) * per + berth);
}

const sameBerth = (a: { coach?: string; berth?: number }, b: { coach?: string; berth?: number }) => a.coach === b.coach && a.berth === b.berth;

/** Edits one passenger on a train booking (details and/or berth). */
export async function updateTrainPassenger(ctx: CallContext, input: PassengerEdit) {
  await getSettings();
  const ref = db().collection("bookings").doc(input.bookingId);
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return fail("not-found", "Booking not found.");
    const b = snap.data() as ChartBooking & { mode: string };
    if (b.mode !== "train") fail("invalid-argument", "Only train bookings have a passenger chart.");
    if (!ACTIVE.has(b.status)) fail("failed-precondition", "Only active bookings can be edited.");
    const p = b.passengers[input.index];
    if (!p) return fail("not-found", "Passenger not found on this booking.");
    if (p.allocation?.status === "CAN") fail("failed-precondition", "This passenger has been cancelled.");
    const before = { name: p.name, age: p.age, gender: p.gender, allocation: p.allocation?.label ?? null };
    const next = { ...p };
    if (input.name !== undefined) next.name = input.name;
    if (input.gender !== undefined) next.gender = input.gender;
    if (input.age !== undefined) {
      if ((input.age < CHILD_FREE_AGE) !== (p.age < CHILD_FREE_AGE))
        fail("failed-precondition", `Age can't move across ${CHILD_FREE_AGE} years: that changes whether a berth is needed. Cancel and rebook instead.`);
      next.age = input.age;
    }

    const updates: { ref: FirebaseFirestore.DocumentReference; passengers: ChartBooking["passengers"] }[] = [];
    let writeInventories: (() => void) | null = null;
    if (input.berth) {
      const a = p.allocation;
      if (a?.status !== "CNF" || !a.coach || !a.berth) fail("failed-precondition", "Only passengers with a confirmed berth can be moved.");
      const cls = b.journey.classCode;
      const target = berthOf(cls, input.berth.coach, input.berth.berth);
      if (sameBerth(target, a!)) fail("invalid-argument", "The passenger already has this berth.");
      const mine: Berth = { coach: a!.coach!, berth: a!.berth!, berthType: a!.berthType ?? "" };
      const myLeg: Leg = { from: b.journey.from, to: b.journey.to };
      const [mySeq, targetSeq] = [berthSeq(mine.coach, mine.berth)!, berthSeq(target.coach, target.berth)!];
      const { trainId, startDate } = b.journey;

      const train = await loadTrain(trainId, tx);
      const load = async (quota: Quota) => {
        const ref = db().collection("trainInventory").doc(trainInventoryId(trainId, startDate, cls, quota));
        return { quota, ref, inv: inventoryFromSnap(await tx.get(ref), train, startDate, cls, true, quota, ctx.now) };
      };
      const own = await load(stockOf(b.journey.quota));
      const other = await load(own.quota === "GN" ? "TQ" : "GN");
      // The inventory that looks after a passenger's berth (General takes over sold Tatkal berths when Tatkal closes).
      const homeOf = (seq: number, leg: Leg, quota: Quota) => [own, other].find((x) => holdsBerth(x.inv, seq, leg)) ?? (own.quota === stockOf(quota) ? own : other);

      // Who holds that berth on this passenger's stretch (both quotas share the coaches)?
      const run = await tx.get(db().collection("bookings").where("journey.trainId", "==", trainId).where("journey.startDate", "==", startDate));
      const holders: { id: string; data: ChartBooking; index: number; leg: Leg }[] = [];
      for (const d of run.docs) {
        const o = d.data() as ChartBooking;
        if (!ACTIVE.has(o.status) || o.journey.classCode !== cls) continue;
        const leg = { from: o.journey.from, to: o.journey.to };
        o.passengers.forEach((op, i) => {
          if (op.allocation?.status === "CNF" && sameBerth(op.allocation, target) && !(d.id === input.bookingId && i === input.index) && legsOverlap(own.inv, myLeg, leg)) holders.push({ id: d.id, data: o, index: i, leg });
        });
      }
      const home = homeOf(mySeq, myLeg, own.quota);
      if (holders.length > 1) fail("failed-precondition", "That berth is held by more than one passenger on this part of the route. Choose another berth.");
      const h = holders[0];
      let theirHome = home;
      if (h) {
        // Swap: each berth must be free for the other passenger once these two have let go of theirs.
        theirHome = homeOf(targetSeq, h.leg, h.data.journey.quota ?? "GN");
        const onMine = otherLegs(home.inv, mySeq, myLeg);
        const onTheirs = otherLegs(theirHome.inv, targetSeq, h.leg);
        if (onMine.some((leg) => legsOverlap(own.inv, h.leg, leg)) || onTheirs.some((leg) => legsOverlap(own.inv, myLeg, leg)))
          fail("failed-precondition", "These two passengers can't swap: someone else holds one of the berths on another part of their journey.");
        if (home !== theirHome && (onMine.length || onTheirs.length)) fail("failed-precondition", "These two passengers can't swap: one of the berths is also sold on another part of the route in a different quota.");
        // Each quota keeps looking after its own passenger, now on the other berth.
        moveRecord(home.inv, mySeq, targetSeq, myLeg);
        moveRecord(theirHome.inv, targetSeq, mySeq, h.leg);
        const theirs = { ...h.data.passengers[h.index]!.allocation!, ...mine, label: cnfLabel(mine) };
        if (h.id === input.bookingId) b.passengers[h.index] = { ...b.passengers[h.index]!, allocation: theirs };
        else updates.push({ ref: db().collection("bookings").doc(h.id), passengers: h.data.passengers.map((op, i) => (i === h.index ? { ...op, allocation: theirs } : op)) });
      } else {
        if (!isFreeFor(home.inv, targetSeq, myLeg)) fail("failed-precondition", "That berth is not free for this journey. Choose a free berth, or one held by another passenger to swap.");
        vacateBerth(home.inv, mine, myLeg);
        occupyBerth(home.inv, cls, targetSeq, myLeg);
      }
      next.allocation = { ...a!, ...target, label: cnfLabel(target) };
      writeInventories = () => {
        for (const x of new Set([home, theirHome])) writeTrainInventory(tx, x.ref, trainId, startDate, cls, x.inv, x.quota);
      };
    }

    const passengers = b.passengers.slice();
    passengers[input.index] = next;
    tx.update(ref, { passengers, updatedAt: FieldValue.serverTimestamp() });
    for (const u of updates) tx.update(u.ref, { passengers: u.passengers, updatedAt: FieldValue.serverTimestamp() });
    writeInventories?.();
    writeAudit(
      ctx,
      {
        action: "booking.passenger.update",
        entityType: "booking",
        entityId: input.bookingId,
        before,
        after: { name: next.name, age: next.age, gender: next.gender, allocation: next.allocation?.label ?? null, swappedWith: updates[0]?.ref.id ?? null },
        note: input.reason,
      },
      tx,
    );
    return { ok: true, allocation: next.allocation ?? null };
  });
}

/** Train lookup by number for admin forms: stops, classes and running days. */
export async function findTrainByNumber(number: string) {
  const t = await findTrainId({ trainNumber: number });
  const s = await db().collection("trains").doc(t.id).get();
  const d = s.data()!;
  return {
    id: t.id,
    number: d.number as string,
    name: d.name as string,
    runningDays: d.runningDays as number[],
    serviceStartDate: (d.serviceStartDate as string | undefined) ?? null,
    serviceEndDate: (d.serviceEndDate as string | undefined) ?? null,
    classes: TRAIN_CLASSES.filter((c) => d.classes?.[c]).map((c) => ({ classCode: c, capacity: d.classes[c].capacity as number })),
    stops: (d.stops as { code: string; name?: string; departure?: string | null; arrival?: string | null; day?: number }[]).map((x) => ({ code: x.code, name: x.name ?? x.code, departure: x.departure ?? null, arrival: x.arrival ?? null, day: x.day ?? 1 })),
  };
}
