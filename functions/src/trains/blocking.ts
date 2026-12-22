/**
 * Blocked berths: berths Surya Travels holds back on a train run (staff, emergency quota, counter sales) so they are
 * not sold online. Only free berths can be blocked; releasing them moves RAC and waitlisted passengers up first.
 */
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { writeAudit } from "../lib/audit";
import { getSettings } from "../lib/settings";
import { addDays, heldTotal, runsOn, type TrainClass } from "../shared";
import { inventoryFromSnap, loadTrain, racQuota, trainInventoryId, writeTrainInventory } from "./service";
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
  await getSettings();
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
      // Berths already sold stay sold, and other quotas keep theirs: only free General berths can be held back.
      const blocked = Math.max(0, Math.min(input.blocked, inv.capacity - inv.booked - heldTotal(inv.quotaHeld)));
      inv.blocked = blocked;
      const m = blocked < before ? promoteQueue(inv, input.classCode, inv.racLimit ?? racQuota(input.classCode, inv.capacity), queue, ctx.now) : [];
      writeQueue(tx, queue, m);
      writeTrainInventory(tx, ref, train.id, date, input.classCode, inv, "GN", { blockedReason: blocked ? input.reason : null, blockedBy: ctx.uid });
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
