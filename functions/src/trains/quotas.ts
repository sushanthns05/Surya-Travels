/**
 * Admin → Quotas: which quotas are offered, how many berths each keeps per class, and the Premium Tatkal fare range.
 * Saving applies to upcoming runs at once: a quota only takes berths that are free and that nobody is waiting for,
 * never one already sold, and berths it no longer needs go to waiting passengers first.
 */
import { FieldValue } from "firebase-admin/firestore";
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { writeAuditAsync } from "../lib/audit";
import { clearSettingsCache, getSettings } from "../lib/settings";
import { mergeQuotaSettings, todayIST, type QuotaSettings, type TrainClass } from "../shared";
import { applyQuotaPlan, inventoryFromSnap, loadTrain, plannedQuotas, racQuota, trainInventoryId, writeTrainInventory } from "./service";
import { notifyMovements, promoteQueue, readQueue, writeQueue, type Movement } from "./waitlist";

export async function getQuotaSettings(): Promise<QuotaSettings> {
  return (await getSettings()).quotas;
}

export async function updateQuotaSettings(ctx: CallContext, input: QuotaSettings) {
  if (input.premium.maxPct < input.premium.startPct) fail("invalid-argument", "The highest Premium Tatkal increase can't be lower than the starting increase.");
  const before = (await getSettings()).quotas;
  const next = mergeQuotaSettings(input);
  await db().collection("appSettings").doc("quotas").set({ ...next, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
  clearSettingsCache();
  await getSettings();
  const applied = await applyToUpcomingRuns(ctx.now);
  await writeAuditAsync(ctx, { action: "quotas.settings.update", entityType: "settings", entityId: "quotas", before, after: { ...next, applied } });
  return { settings: next, ...applied };
}

/** Brings runs that already have bookings in line with the settings (other runs read the settings when first booked). */
export async function applyToUpcomingRuns(now = Date.now()): Promise<{ runs: number; confirmed: number; failed: number }> {
  await getSettings();
  const snap = await db().collection("trainInventory").where("startDate", ">=", todayIST(now)).get();
  let runs = 0;
  let confirmed = 0;
  let failed = 0;
  for (const d of snap.docs) {
    const v = d.data() as { trainId: string; startDate: string; classCode: TrainClass; quota?: string; tatkalReleased?: boolean; releaseAt?: number };
    if (v.quota === "TQ" || v.tatkalReleased || (v.releaseAt ?? Infinity) <= now) continue;
    try {
      const out = await db().runTransaction(async (tx) => {
        const train = await loadTrain(v.trainId, tx);
        const ref = db().collection("trainInventory").doc(trainInventoryId(v.trainId, v.startDate, v.classCode));
        const cur = await tx.get(ref);
        const queue = await readQueue(tx, ref.id);
        const inv = inventoryFromSnap(cur, train, v.startDate, v.classCode, true, "GN", now);
        if (inv.tatkalReleased) return null;
        const { changed, freed } = applyQuotaPlan(inv, plannedQuotas(train, v.classCode, inv.capacity));
        if (!changed) return null;
        const moved: Movement[] = freed ? promoteQueue(inv, v.classCode, inv.racLimit ?? racQuota(v.classCode, inv.capacity), queue, now) : [];
        writeQueue(tx, queue, moved);
        writeTrainInventory(tx, ref, v.trainId, v.startDate, v.classCode, inv);
        return moved;
      });
      if (!out) continue;
      runs++;
      confirmed += out.reduce((n, m) => n + m.changes.filter((c) => c.includes("confirmed")).length, 0);
      await notifyMovements(out);
    } catch (e) {
      failed++;
      logger.warn("Could not apply the quotas to a run", { inventory: d.id, err: (e as Error).message });
    }
  }
  return { runs, confirmed, failed };
}
