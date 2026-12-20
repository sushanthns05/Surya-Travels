/**
 * Blocked berths: berths Surya Travels holds back on a train run (staff, emergency quota, counter sales) so they are
 * not sold online. Only free berths can be blocked; releasing them moves RAC and waitlisted passengers up first.
 */
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { writeAudit } from "../lib/audit";
import { addDays, runsOn, type TrainClass } from "../shared";
import { inventoryFromSnap, loadTrain, racQuota, trainInventoryId } from "./service";
import { notifyMovements, promoteQueue, readQueue, writeQueue, type Movement } from "./waitlist";

export interface BlockInput {
  trainId: string;
  classCode: TrainClass;
  fromDate: string;
  toDate: string;
  blocked: number;
  reason: string;
}

export const MAX_BLOCK_DAYS = 120;

/** Sets the number of blocked berths (general quota) on every run of a train between two start dates. */
export async function setBlockedBerths(ctx: CallContext, input: BlockInput) {
  if (input.toDate < input.fromDate) fail("invalid-argument", "The end date is before the start date.");
  const train = await loadTrain(input.trainId);
  const cls = train.classes[input.classCode];
  if (!cls) fail("invalid-argument", "This class is not on the selected train.");
  const dates: string[] = [];
  for (let d = input.fromDate; d <= input.toDate; d = addDays(d, 1)) {
    if (dates.length >= MAX_BLOCK_DAYS) fail("invalid-argument", `Choose at most ${MAX_BLOCK_DAYS} days at a time.`);
    if (runsOn(train, d)) dates.push(d);
  }
  if (!dates.length) fail("failed-precondition", "The train does not run on any day in this range.");

  const results: { date: string; blocked: number; requested: number; booked: number; capacity: number }[] = [];
  const moved: Movement[] = [];
  for (const date of dates) {
    const r = await db().runTransaction(async (tx) => {
      const ref = db().collection("trainInventory").doc(trainInventoryId(train.id, date, input.classCode));
      const snap = await tx.get(ref);
      const queue = await readQueue(tx, ref.id);
      const inv = inventoryFromSnap(snap, train, date, input.classCode, true, "GN", ctx.now);
      const before = inv.blocked ?? 0;
      // Berths already sold stay sold: only free berths can be held back.
      const blocked = Math.max(0, Math.min(input.blocked, inv.capacity - inv.booked));
      inv.blocked = blocked;
      const m = blocked < before ? promoteQueue(inv, input.classCode, inv.racLimit ?? racQuota(input.classCode, inv.capacity), queue, ctx.now) : [];
      writeQueue(tx, queue, m);
      tx.set(
        ref,
        {
          trainId: train.id,
          startDate: date,
          classCode: input.classCode,
          quota: "GN",
          capacity: inv.capacity,
          booked: inv.booked,
          rac: inv.rac,
          wl: inv.wl,
          nextBerthSeq: inv.nextBerthSeq,
          freeBerths: inv.freeBerths ?? [],
          nextQueueSeq: inv.nextQueueSeq ?? 0,
          blocked,
          releaseAt: inv.releaseAt ?? null,
          tatkalReleased: inv.tatkalReleased ?? false,
          blockedReason: blocked ? input.reason : null,
          blockedBy: ctx.uid,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      writeAudit(
        ctx,
        { action: "train.berths.block", entityType: "trainInventory", entityId: ref.id, before: { blocked: before }, after: { blocked, requested: input.blocked }, note: input.reason },
        tx,
      );
      return { result: { date, blocked, requested: input.blocked, booked: inv.booked, capacity: inv.capacity }, m };
    });
    results.push(r.result);
    moved.push(...r.m);
  }
  await notifyMovements(moved);
  return { train: { id: train.id, number: train.number, name: train.name }, classCode: input.classCode, results };
}
