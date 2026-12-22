/**
 * How often waitlisted tickets were confirmed, from real past bookings only.
 *
 * When a chart is prepared, each passenger who was booked on the General waiting list is counted under the position
 * they had when they booked: confirmed, RAC or neither. Counts are kept per train and class, and per class for all
 * trains. Passengers who cancelled, unpaid bookings, demo trains and staff-only quotas are not counted.
 */
import type { DocumentData, DocumentSnapshot, Transaction } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { cachedSettings } from "../lib/settings";
import { onInvalidate } from "../lib/catalogCache";
import { bookedPosition, waitlistChance, type TrainClass, type TrainSearchResult, type WaitlistOutcomes } from "../shared";

const col = () => db().collection("waitlistStats");
const idsFor = (trainId: string, cls: string) => [`${trainId}_${cls}`, `all_${cls}`] as const;
type Outcome = { position: number; status: string };

/** Reason stored on tickets cancelled because nobody on them was confirmed. */
export const NOT_CONFIRMED_REASON = "Waitlisted when the chart was prepared";

/** What the chart decided for each passenger who had been booked on the waiting list. */
export function outcomesOf(b: DocumentData): Outcome[] {
  if (b.mode !== "train" || b.isDemo || b.movedFrom || (b.journey?.quota ?? "GN") !== "GN") return [];
  return ((b.passengers ?? []) as { allocation?: { status: string; label: string; bookingLabel?: string } }[]).flatMap((p) => {
    const position = bookedPosition(p.allocation);
    return position && p.allocation!.status !== "CAN" ? [{ position, status: p.allocation!.status }] : [];
  });
}

export function addOutcomes(to: WaitlistOutcomes, list: Outcome[]): WaitlistOutcomes {
  const out = { ...to };
  for (const { position, status } of list) {
    const [cnf, rac, all] = out[position] ?? [0, 0, 0];
    out[position] = [cnf + (status === "CNF" ? 1 : 0), rac + (status === "RAC" ? 1 : 0), all + 1];
  }
  return out;
}

/** Reads what is needed to count a ticket's outcome, and returns the write. Call before the transaction's first write. */
export async function countOutcome(tx: Transaction, b: DocumentData): Promise<() => void> {
  const list = outcomesOf(b);
  if (!list.length) return () => undefined;
  const refs = idsFor(String(b.journey.trainId), String(b.journey.classCode)).map((id) => col().doc(id));
  const snaps = await Promise.all(refs.map((r) => tx.get(r)));
  return () => refs.forEach((r, i) => tx.set(r, { wl: addOutcomes((snaps[i]!.data()?.wl ?? {}) as WaitlistOutcomes, list), updatedAt: FieldValue.serverTimestamp() }));
}

/** Counts every chart prepared so far and replaces the stored counts. Returns the passengers counted. */
export async function rebuildOutcomes(): Promise<number> {
  const past = await db().collection("bookings").where("chartPrepared", "==", true).get();
  const totals = new Map<string, WaitlistOutcomes>();
  let n = 0;
  for (const d of past.docs) {
    const b = d.data();
    if (b.status !== "CONFIRMED" && b.cancellation?.reason !== NOT_CONFIRMED_REASON) continue;
    const list = outcomesOf(b);
    n += list.length;
    if (list.length) for (const id of idsFor(String(b.journey.trainId), String(b.journey.classCode))) totals.set(id, addOutcomes(totals.get(id) ?? {}, list));
  }
  for (const [id, wl] of totals) await col().doc(id).set({ wl, updatedAt: FieldValue.serverTimestamp() });
  return n;
}

let backfilled = false;
/**
 * One-off: counts the charts prepared before outcomes were recorded. Runs before the first chart is handled and is
 * remembered in meta/migrations. If it is interrupted, the next run starts from nothing, so no ticket counts twice.
 */
export async function backfillOutcomes(): Promise<void> {
  if (backfilled) return;
  const flag = db().collection("meta").doc("migrations");
  if (!(await flag.get()).data()?.waitlistOutcomes) {
    await rebuildOutcomes();
    await flag.set({ waitlistOutcomes: true }, { merge: true });
  }
  backfilled = true;
}

const cache = new Map<string, { at: number; wl: WaitlistOutcomes }>();
const KEEP_MS = 10 * 60_000;
onInvalidate(() => {
  if (process.env.SEARCH_CACHE_MS === "0") cache.clear();
});

/** Adds the chance of being confirmed to waitlisted classes, where past bookings say enough. */
export async function addChances(results: TrainSearchResult[], now = Date.now()): Promise<void> {
  if (!cachedSettings().booking.waitlistChance) return;
  const waiting = results.flatMap((r) => (r.isDemo ? [] : r.classes.filter((c) => c.status === "WAITLIST").map((c) => ({ r, c }))));
  if (!waiting.length) return;
  const fresh = (id: string) => process.env.SEARCH_CACHE_MS !== "0" && now - (cache.get(id)?.at ?? -Infinity) < KEEP_MS;
  const missing = [...new Set(waiting.flatMap((w) => [...idsFor(w.r.trainId, w.c.classCode)]))].filter((id) => !fresh(id));
  if (missing.length) {
    const snaps: DocumentSnapshot[] = await db().getAll(...missing.map((id) => col().doc(id)));
    missing.forEach((id, i) => cache.set(id, { at: now, wl: (snaps[i]!.data()?.wl ?? {}) as WaitlistOutcomes }));
  }
  const wl = (trainId: string, cls: TrainClass) => idsFor(trainId, cls).map((id) => cache.get(id)?.wl);
  for (const { r, c } of waiting) {
    const [own, all] = wl(r.trainId, c.classCode);
    const chance = waitlistChance(own, all, c.count);
    if (chance) c.chance = chance;
  }
}
