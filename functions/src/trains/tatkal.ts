/**
 * Train Tatkal quota upkeep.
 *
 * - releaseDueTatkal (also releases what the other quotas in Admin → Quotas have left): when Tatkal closes for a run (Admin → Tatkal, 6 hours before departure by default), the
 *   Tatkal berths nobody bought move to the General quota of the same class, and General RAC and waitlisted
 *   passengers move up into them in queue order (before the chart is prepared 4 hours before departure).
 * - migrateTatkalSplit: one-off, for runs that already had inventory before the Tatkal split existed. Where no
 *   General berth beyond the new General share was sold yet, the class is split (25% Tatkal by default); otherwise
 *   the run keeps its earlier layout, so no berth is ever given to two passengers.
 */
import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";
import { getSettings } from "../lib/settings";
import { heldTotal, isTatkalClass, quotaCounts, tatkalClosesAt, tatkalSplit, todayIST, type TrainClass } from "../shared";
import { handOverToGeneral, inventoryFromSnap, loadTrain, racQuota, runDepartureEpoch, tatkalRulesFor, trainInventoryId, writeTrainInventory } from "./service";
import { touch } from "../realtime/tatkal";
import { notifyMovements, promoteQueue, readQueue, writeQueue, type Movement } from "./waitlist";

/** Moves unsold Tatkal berths of one run and class to General. Idempotent. Returns how many berths moved. */
export async function releaseTatkalRun(trainId: string, startDate: string, cls: TrainClass, now = Date.now()): Promise<{ moved: number; promoted: Movement[] }> {
  await getSettings();
  const gnRef = db().collection("trainInventory").doc(trainInventoryId(trainId, startDate, cls, "GN"));
  const tqRef = db().collection("trainInventory").doc(trainInventoryId(trainId, startDate, cls, "TQ"));
  return db().runTransaction(async (tx) => {
    const train = await loadTrain(trainId, tx);
    const [gnSnap, tqSnap] = await Promise.all([tx.get(gnRef), tx.get(tqRef)]);
    const queue = await readQueue(tx, gnRef.id);
    // Read both quotas as they were just before closing (a missing document means its untouched share).
    const before = (gnSnap.data()?.releaseAt as number | undefined) ?? (tqSnap.data()?.releaseAt as number | undefined) ?? now;
    const gn = inventoryFromSnap(gnSnap, train, startDate, cls, true, "GN", Math.min(now, before - 1));
    const tq = inventoryFromSnap(tqSnap, train, startDate, cls, true, "TQ", Math.min(now, before - 1));
    if (gn.tatkalReleased && tq.tatkalReleased) return { moved: 0, promoted: [] };
    const unsold = tq.tatkalReleased ? 0 : handOverToGeneral(tq, gn, cls);
    const kept = heldTotal(gn.quotaHeld);
    gn.quotaHeld = quotaCounts();
    gn.tatkalReleased = true;
    tq.tatkalReleased = true;
    const promoted = unsold || kept || gn.segmentWise ? promoteQueue(gn, cls, gn.racLimit ?? racQuota(cls, gn.capacity), queue, now) : [];
    writeQueue(tx, queue, promoted);
    writeTrainInventory(tx, gnRef as DocumentReference, trainId, startDate, cls, gn, "GN");
    writeTrainInventory(tx, tqRef as DocumentReference, trainId, startDate, cls, tq, "TQ");
    if (unsold) tx.set(db().collection("tatkalBookingEvents").doc(), { type: "QUOTA_RELEASED", mode: "train", trainId, trainNumber: train.number, startDate, classCode: cls, berths: unsold, at: now });
    return { moved: unsold, promoted };
  });
}

/** Runs every few minutes: releases Tatkal for runs whose Tatkal has closed. */
export async function releaseDueTatkal(now = Date.now()): Promise<{ tatkalReleased: number }> {
  const due = await db().collection("trainInventory").where("releaseAt", "<=", now).get();
  const runs = new Map<string, { trainId: string; startDate: string; cls: TrainClass }>();
  for (const d of due.docs) {
    const v = d.data();
    if (v.tatkalReleased) continue;
    runs.set(`${v.trainId}_${v.startDate}_${v.classCode}`, { trainId: v.trainId, startDate: v.startDate, cls: v.classCode });
  }
  let n = 0;
  for (const r of runs.values()) {
    try {
      const out = await releaseTatkalRun(r.trainId, r.startDate, r.cls, now);
      n++;
      touch({ mode: "train", id: r.trainId, date: r.startDate });
      await notifyMovements(out.promoted);
    } catch (e) {
      logger.warn("Tatkal release failed", { ...r, err: (e as Error).message });
    }
  }
  return { tatkalReleased: n };
}

/** One-off: gives runs stored before the Tatkal split their Tatkal share and closing time (see the file header). */
export async function migrateTatkalSplit(now = Date.now()): Promise<{ split: number; kept: number }> {
  const flag = db().collection("meta").doc("migrations");
  if ((await flag.get()).data()?.tatkalSplit) return { split: 0, kept: 0 };
  await getSettings();
  const snap = await db().collection("trainInventory").where("startDate", ">=", todayIST(now)).get();
  const runs = new Map<string, { trainId: string; startDate: string; cls: TrainClass }>();
  for (const d of snap.docs) {
    const v = d.data();
    if (v.releaseAt != null) continue;
    runs.set(`${v.trainId}_${v.startDate}_${v.classCode}`, { trainId: v.trainId, startDate: v.startDate, cls: v.classCode });
  }
  let split = 0;
  let kept = 0;
  for (const r of runs.values()) {
    try {
      const did = await db().runTransaction(async (tx) => {
        const train = await loadTrain(r.trainId, tx);
        const gnRef = db().collection("trainInventory").doc(trainInventoryId(r.trainId, r.startDate, r.cls, "GN"));
        const tqRef = db().collection("trainInventory").doc(trainInventoryId(r.trainId, r.startDate, r.cls, "TQ"));
        const [g, t] = await Promise.all([tx.get(gnRef), tx.get(tqRef)]);
        const gd = g.data();
        const td = t.data();
        if ((gd && gd.releaseAt != null) || (td && td.releaseAt != null)) return null;
        const rules = tatkalRulesFor(train);
        const classCapacity = train.classes[r.cls]?.capacity ?? 0;
        const sp = tatkalSplit(classCapacity, isTatkalClass(r.cls, rules) ? rules.quotaPercent : 0);
        const releaseAt = tatkalClosesAt(runDepartureEpoch(train, r.startDate), rules);
        const gnFits = !gd || ((gd.nextBerthSeq ?? 0) <= sp.general && (gd.booked ?? 0) + (gd.blocked ?? 0) <= sp.general && (gd.capacity ?? classCapacity) >= classCapacity);
        const tqEmpty = !td || (!(td.booked ?? 0) && !(td.rac ?? 0) && !(td.wl ?? 0));
        const stamp = { releaseAt, tatkalReleased: false, updatedAt: FieldValue.serverTimestamp() };
        if (gnFits && tqEmpty) {
          if (gd) tx.set(gnRef, { ...stamp, capacity: sp.general, berthLimit: sp.general }, { merge: true });
          if (td) tx.set(tqRef, { ...stamp, capacity: sp.tatkal, nextBerthSeq: sp.general, berthLimit: classCapacity, freeBerths: [] }, { merge: true });
          return true;
        }
        // Keep the earlier layout: General keeps the whole class, Tatkal stays the extra 10% numbered after it.
        if (gd) tx.set(gnRef, stamp, { merge: true });
        if (td) tx.set(tqRef, stamp, { merge: true });
        else
          tx.set(tqRef, {
            ...stamp,
            trainId: r.trainId, startDate: r.startDate, classCode: r.cls, quota: "TQ",
            capacity: Math.max(4, Math.round(classCapacity * 0.1)), booked: 0, rac: 0, wl: 0, nextBerthSeq: classCapacity, freeBerths: [], nextQueueSeq: 0, blocked: 0,
          });
        return false;
      });
      if (did === true) split++;
      else if (did === false) kept++;
    } catch (e) {
      logger.warn("Tatkal split migration failed", { ...r, err: (e as Error).message });
    }
  }
  await flag.set({ tatkalSplit: true, tatkalSplitRuns: split, tatkalSplitKept: kept, tatkalSplitAt: now }, { merge: true });
  return { split, kept };
}
