/**
 * Keeps the record of who holds which berth between which stations (`sold` in trainInventory) in step with the
 * bookings themselves. Needed before segment-wise booking is switched on, because berths sold earlier were counted
 * but not recorded stretch by stretch. Safe to run again at any time: it rebuilds the record from the bookings and
 * changes nothing that is already right.
 */
import { logger } from "firebase-functions";
import { db } from "../lib/firebase";
import { getSettings } from "../lib/settings";
import { addDays, todayIST, stockOf, type Quota, type TrainClass } from "../shared";
import { berthSeq, handOverToGeneral, inventoryFromSnap, loadTrain, racQuota, simulatedBerth, trainInventoryId, writeTrainInventory, type PassengerAllocation } from "./service";
import { occupyBerth, unheldBerths, type SoldLeg } from "./berths";
import { notifyMovements, promoteQueue, readQueue, writeQueue, type Movement } from "./waitlist";

interface BookingRow {
  mode?: string;
  status?: string;
  inventoryReserved?: boolean;
  reference?: string;
  journey?: { trainId?: string; startDate?: string; classCode?: TrainClass; quota?: Quota; from?: string; to?: string };
  passengers?: { allocation?: PassengerAllocation }[];
}
type Stock = ReturnType<typeof stockOf>;
interface Held extends SoldLeg {
  quota: Stock;
  reference: string;
}
interface Run {
  trainId: string;
  startDate: string;
  cls: TrainClass;
}

export interface BerthRecordReport {
  /** Train runs and classes with bookings or stored inventory. */
  runs: number;
  /** Runs whose record differs from the bookings (put right when applied). */
  outOfDate: number;
  berths: number;
  /** Two passengers on the same berth over the same stretch: staff should move one of them in Passenger charts. */
  conflicts: { trainId: string; startDate: string; classCode: TrainClass; coach: string; berth: number; references: string[] }[];
  applied: boolean;
}

function heldBerths(rows: BookingRow[]): Held[] {
  return rows.flatMap((b) => {
    if (b.mode !== "train" || !b.inventoryReserved || (b.status !== "CONFIRMED" && b.status !== "PENDING_PAYMENT")) return [];
    return (b.passengers ?? []).flatMap((p) => {
      const s = p.allocation?.status === "CNF" ? berthSeq(p.allocation.coach, p.allocation.berth) : null;
      return s ? [{ s, f: String(b.journey?.from ?? ""), t: String(b.journey?.to ?? ""), quota: stockOf(b.journey?.quota), reference: String(b.reference ?? "") }] : [];
    });
  });
}

const same = (a: SoldLeg[], b: SoldLeg[]) => {
  const k = (x: SoldLeg[]) => x.map((e) => `${e.s}|${e.f}|${e.t}`).sort().join(",");
  return k(a) === k(b);
};
const runKey = (r: Run) => `${r.trainId}_${r.startDate}_${r.cls}`;
const upcomingFrom = (now: number) => addDays(todayIST(now), -3); // trains can still be on the way for days after they start

/** Which quota's inventory looks after each held berth: its own, or General once a Tatkal berth was handed over. */
function split(held: Held[], generalNow: SoldLeg[]): Record<Stock, SoldLeg[]> {
  const out: Record<Stock, SoldLeg[]> = { GN: [], TQ: [] };
  for (const h of held) {
    const inGeneral = h.quota === "GN" || generalNow.some((e) => e.s === h.s && e.f === h.f && e.t === h.t);
    out[inGeneral ? "GN" : "TQ"].push({ s: h.s, f: h.f, t: h.t });
  }
  return out;
}

export async function syncBerthRecords(opts: { apply: boolean; now?: number }): Promise<BerthRecordReport> {
  const now = opts.now ?? Date.now();
  await getSettings();
  const from = upcomingFrom(now);
  const [bookings, inventories] = await Promise.all([
    db().collection("bookings").where("journey.startDate", ">=", from).get(),
    db().collection("trainInventory").where("startDate", ">=", from).get(),
  ]);
  const runs = new Map<string, Run & { rows: BookingRow[] }>();
  const add = (r: Run) => runs.get(runKey(r)) ?? runs.set(runKey(r), { ...r, rows: [] }).get(runKey(r))!;
  for (const d of bookings.docs) {
    const b = d.data() as BookingRow;
    const j = b.journey;
    if (b.mode === "train" && j?.trainId && j.startDate && j.classCode) add({ trainId: j.trainId, startDate: j.startDate, cls: j.classCode }).rows.push(b);
  }
  const stored = new Map(inventories.docs.map((d) => [d.id, d.data()]));
  for (const v of stored.values()) if (v.trainId && v.classCode) add({ trainId: v.trainId, startDate: v.startDate, cls: v.classCode });

  const report: BerthRecordReport = { runs: runs.size, outOfDate: 0, berths: 0, conflicts: [], applied: opts.apply };
  const stops = new Map<string, string[]>();
  for (const r of runs.values()) {
    const held = heldBerths(r.rows);
    report.berths += new Set(held.map((h) => h.s)).size;
    if (new Set(held.map((h) => h.s)).size < held.length) {
      if (!stops.has(r.trainId)) stops.set(r.trainId, await loadTrain(r.trainId).then((t) => t.stops.map((x) => x.code), () => []));
      report.conflicts.push(...conflictsIn(r, held, stops.get(r.trainId)!));
    }
    const recorded = (q: Stock) => (stored.get(trainInventoryId(r.trainId, r.startDate, r.cls, q))?.sold ?? []) as SoldLeg[];
    const want = split(held, recorded("GN"));
    if (same(want.GN, recorded("GN")) && same(want.TQ, recorded("TQ"))) continue;
    report.outOfDate++;
    if (opts.apply) await rebuildRun(r, now);
  }
  return report;
}

function conflictsIn(r: Run, held: Held[], codes: string[]): BerthRecordReport["conflicts"] {
  const out: BerthRecordReport["conflicts"] = [];
  const bySeq = new Map<number, Held[]>();
  for (const h of held) bySeq.set(h.s, [...(bySeq.get(h.s) ?? []), h]);
  const span = (h: Held): [number, number] => {
    const a = codes.indexOf(h.f);
    const b = codes.indexOf(h.t);
    return a < 0 || b <= a ? [-1, Infinity] : [a, b];
  };
  for (const [seq, hs] of bySeq) {
    const clash = hs.some((x, i) => hs.slice(i + 1).some((y) => span(x)[0] < span(y)[1] && span(y)[0] < span(x)[1]));
    if (clash) out.push({ trainId: r.trainId, startDate: r.startDate, classCode: r.cls, coach: simulatedBerth(r.cls, seq).coach, berth: simulatedBerth(r.cls, seq).berth, references: [...new Set(hs.map((h) => h.reference))] });
  }
  return out;
}

/** Rebuilds the record of one run and class from its bookings (transactional). */
async function rebuildRun(r: Run, now: number): Promise<void> {
  await db().runTransaction(async (tx) => {
    const train = await loadTrain(r.trainId, tx);
    const ref = (q: Stock) => db().collection("trainInventory").doc(trainInventoryId(r.trainId, r.startDate, r.cls, q));
    const [gs, ts] = await Promise.all([tx.get(ref("GN")), tx.get(ref("TQ"))]);
    const rows = await tx.get(db().collection("bookings").where("journey.trainId", "==", r.trainId).where("journey.startDate", "==", r.startDate));
    const held = heldBerths(rows.docs.map((d) => d.data() as BookingRow).filter((b) => b.journey?.classCode === r.cls));
    const want = split(held, (gs.data()?.sold ?? []) as SoldLeg[]);
    for (const [q, snap] of [["GN", gs], ["TQ", ts]] as const) {
      if (!snap.exists) continue; // nothing was ever sold from it
      const inv = inventoryFromSnap(snap, train, r.startDate, r.cls, true, q, now);
      inv.sold = [];
      // A berth someone holds must not also be listed as free. If it is, count it as sold.
      const free = new Set(unheldBerths(inv));
      const wrong = new Set(want[q].map((e) => e.s).filter((s) => free.has(s)));
      if (wrong.size) {
        logger.warn("Berths were listed as free while held", { ...r, quota: q, berths: [...wrong] });
        for (const s of wrong) occupyBerth(inv, r.cls, s);
        inv.booked = Math.min(inv.capacity, inv.booked);
      }
      inv.sold = want[q];
      writeTrainInventory(tx, ref(q), r.trainId, r.startDate, r.cls, inv, q);
    }
  });
}

/**
 * After segment-wise booking is switched on: gives newly usable stretches of berths to the passengers already
 * waiting, before anyone new can book them. Runs whose Tatkal has closed also hand their sold Tatkal berths over.
 */
export async function confirmWaitingPassengers(now = Date.now()): Promise<{ runs: number; confirmed: number }> {
  await getSettings();
  const snap = await db().collection("trainInventory").where("startDate", ">=", upcomingFrom(now)).get();
  const runs = new Map<string, Run>();
  for (const d of snap.docs) {
    const v = d.data();
    if ((v.rac ?? 0) + (v.wl ?? 0) > 0 || (v.quota === "TQ" && v.tatkalReleased && v.sold?.length)) runs.set(runKey({ trainId: v.trainId, startDate: v.startDate, cls: v.classCode }), { trainId: v.trainId, startDate: v.startDate, cls: v.classCode });
  }
  let confirmed = 0;
  for (const r of runs.values()) {
    try {
      const moved = await db().runTransaction(async (tx) => {
        const train = await loadTrain(r.trainId, tx);
        const load = async (quota: Stock) => {
          const ref = db().collection("trainInventory").doc(trainInventoryId(r.trainId, r.startDate, r.cls, quota));
          const s = await tx.get(ref);
          return { quota, ref, exists: s.exists, inv: inventoryFromSnap(s, train, r.startDate, r.cls, true, quota, now), queue: await readQueue(tx, ref.id) };
        };
        const [gn, tq] = [await load("GN"), await load("TQ")];
        const out: Movement[] = [];
        for (const x of [tq, gn]) {
          if (x === gn && tq.exists && tq.inv.tatkalReleased) handOverToGeneral(tq.inv, gn.inv, r.cls);
          const m = promoteQueue(x.inv, r.cls, x.inv.racLimit ?? racQuota(r.cls, x.inv.capacity), x.queue, now);
          writeQueue(tx, x.queue, m);
          out.push(...m);
        }
        for (const x of [tq, gn]) if (x.exists || x === gn) writeTrainInventory(tx, x.ref, r.trainId, r.startDate, r.cls, x.inv, x.quota);
        return out;
      });
      confirmed += moved.reduce((n, m) => n + m.changes.filter((c) => c.includes("confirmed")).length, 0);
      await notifyMovements(moved);
    } catch (e) {
      logger.warn("Could not move the queue up", { ...r, err: (e as Error).message });
    }
  }
  return { runs: runs.size, confirmed };
}
