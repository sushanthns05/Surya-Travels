/** Segment-wise berths, cancelling some passengers and photo ID, end to end against the emulators. */
process.env.GCLOUD_PROJECT ||= "demo-surya-travels";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.SEARCH_CACHE_MS = "0";
process.env.PAYMENT_MODE = "demo";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../lib/firebase";
import { dispatch } from "../lib/dispatcher";
import type { CallContext } from "../lib/context";
import { adminOps, customerOps, paymentOps, publicOps } from "../api";
import { seedDemoCatalog } from "../admin/seed";
import { catalogChanged } from "../lib/catalogCache";
import { clearSettingsCache } from "../lib/settings";
import { syncBerthRecords } from "../trains/berthRecords";
import { addDays, todayIST, type AdminRole, type Train, type TrainSearchResult } from "../shared";

let seq = 0;
const key = () => `seg-key-${Date.now()}-${seq++}`;
const ctx = (uid: string | null, role: AdminRole | null = null): CallContext => ({ uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now: Date.now() });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown) => dispatch(ops, c, { op, data }) as Promise<T>;
const contact = { phone: "9876543210", email: "segments@example.com" };
const idProof = { type: "PAN", last4: "234F" };
const boss = ctx("boss", "super_admin");
const DATE = addDays(todayIST(), 20);
const get = async (id: string) => (await db().collection("bookings").doc(id).get()).data()!;

let t: TrainSearchResult;
let train: Train;
let codes: string[];
let invId: string;

async function setSwitch(booking: { segmentWise: boolean; requireIdProof: boolean }) {
  const s = await call(adminOps, boss, "getOperationsSettings", {});
  return call(adminOps, boss, "updateOperationsSettings", { fees: s.fees, cancellation: s.cancellation, booking });
}
const input = (from: string, to: string, n: number, extra: object = {}) => ({
  mode: "train", trainId: t.trainId, date: DATE, from, to, classCode: "SL", contact, idempotencyKey: key(), idProof,
  passengers: Array.from({ length: n }, (_, i) => ({ name: `Rider ${String.fromCharCode(65 + i)}`, age: 30 + i, gender: "F" })), ...extra,
});
async function book(uid: string, from: string, to: string, n = 1, extra: object = {}) {
  const b = await call(customerOps, ctx(uid), "createBooking", input(from, to, n, extra));
  await call(paymentOps, ctx(uid), "completeDemoPayment", { bookingId: b.bookingId, outcome: "success" });
  return b.bookingId as string;
}
const shown = async (from: string, to: string) => {
  const s = await call(publicOps, ctx(null), "getTrainDetails", { trainId: t.trainId, from, to, date: DATE });
  return s.journey.classes.find((c: { classCode: string }) => c.classCode === "SL") as { status: string; count: number };
};
const seat = (b: FirebaseFirestore.DocumentData, i = 0) => `${b.passengers[i].allocation.coach}/${b.passengers[i].allocation.berth}`;

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set");
  if ((await db().collection("trains").limit(1).get()).empty) await seedDemoCatalog(db());
  const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: DATE });
  for (const r of s.results) {
    const d = (await db().collection("trains").doc(r.trainId).get()).data() as Train;
    const c = d.stops.map((x) => x.code);
    if (r.from === "SBC" && d.classes.SL && c[0] === "SBC" && c.length >= 4 && r.startDate === DATE) { t = r; train = d; codes = c; break; }
  }
  if (!t) throw new Error("No suitable train for the test");
  // A tiny class: 2 General berths, no Tatkal, so the last berth matters.
  await db().collection("trains").doc(t.trainId).update({ "classes.SL.capacity": 2, tatkal: { enabled: false } });
  catalogChanged();
  invId = `${t.trainId}_${DATE}_SL`;
});
afterAll(async () => {
  await db().collection("trains").doc(t.trainId).update({ "classes.SL.capacity": train.classes.SL!.capacity, tatkal: (train as { tatkal?: unknown }).tatkal ?? null });
  await db().collection("appSettings").doc("operations").set({ booking: { segmentWise: false, requireIdProof: true } }, { merge: true });
  catalogChanged();
  clearSettingsCache();
});

describe("photo ID", () => {
  it("is compulsory by default, stored short, and never shown publicly", async () => {
    const [a, , , z] = [codes[0]!, codes[1]!, codes[2]!, codes[codes.length - 1]!];
    await expect(call(customerOps, ctx("s-id"), "createBooking", input(a, z, 1, { idProof: null }))).rejects.toMatchObject({ code: "invalid-argument" });
    const id = await book("s-id", a, z);
    const b = await get(id);
    expect(b.idProof).toEqual({ type: "PAN", last4: "234F", passenger: 0 });
    const pub = [await call(publicOps, ctx(null), "pnrStatus", { pnr: b.pnr }), await call(publicOps, ctx(null), "lookupBooking", { reference: b.reference, contact: contact.email })];
    expect(JSON.stringify(pub)).not.toContain("234F");
    await call(customerOps, ctx("s-id"), "cancelBooking", { bookingId: id, reason: "test over" });
    await setSwitch({ segmentWise: false, requireIdProof: false });
    const open = await call(customerOps, ctx("s-id"), "createBooking", input(a, z, 1, { idProof: null }));
    await call(customerOps, ctx("s-id"), "cancelBooking", { bookingId: open.bookingId, reason: "test over" });
    await setSwitch({ segmentWise: false, requireIdProof: true });
  });
});

describe("segment-wise berths", () => {
  it("is off by default, confirms waiting passengers when switched on, and sells each stretch once", async () => {
    const [a, m, z] = [codes[0]!, codes[2]!, codes[codes.length - 1]!];
    const first = await book("s-1", a, m, 2); // both berths, first part of the route
    const wait = await book("s-2", m, z); // nobody holds this stretch, but the switch is off
    expect((await get(wait)).passengers[0].allocation.status).not.toBe("CNF");

    // Records kept before the switch existed are missing: the trial run reports them and changes nothing.
    await db().collection("trainInventory").doc(invId).update({ sold: [] });
    const trial = await call(adminOps, boss, "checkBerthRecords", {});
    expect(trial).toMatchObject({ applied: false, conflicts: [] });
    expect(trial.outOfDate).toBeGreaterThanOrEqual(1);
    expect((await db().collection("trainInventory").doc(invId).get()).data()!.sold).toEqual([]);

    const on = await setSwitch({ segmentWise: true, requireIdProof: true });
    expect(on.confirmedFromWaitlist).toBeGreaterThanOrEqual(1);
    expect((await get(wait)).passengers[0].allocation.status).toBe("CNF");
    expect((await syncBerthRecords({ apply: true })).outOfDate).toBe(0); // running it again changes nothing

    expect(await shown(m, z)).toMatchObject({ status: "AVAILABLE", count: 1 });
    expect((await shown(a, m)).status).not.toBe("AVAILABLE");

    // Ten customers want the one berth left on the second part: exactly one is confirmed.
    const got = await Promise.all(Array.from({ length: 10 }, (_, i) => call(customerOps, ctx(`s-r${i}`), "createBooking", input(m, z, 1, { berthRule: "CONFIRMED" })).then((r) => r.bookingId as string, () => null)));
    const won = got.filter(Boolean) as string[];
    expect(won).toHaveLength(1);
    const f = await get(first);
    expect(new Set([seat(f, 0), seat(f, 1)])).toEqual(new Set([seat(await get(wait)), seat(await get(won[0]!))]));
    const inv = (await db().collection("trainInventory").doc(invId).get()).data()!;
    expect(inv.booked).toBe(2);
    expect(inv.sold).toHaveLength(4);

    // Staff can't move someone onto a berth two others share, and can swap two passengers on the same stretch.
    const [w, x] = [await get(wait), await get(won[0]!)];
    const other = x.passengers[0].allocation;
    await call(adminOps, boss, "updateTrainPassenger", { bookingId: wait, index: 0, berth: { coach: other.coach, berth: other.berth }, reason: "swap test" });
    expect([seat(await get(wait)), seat(await get(won[0]!))]).toEqual([seat(x), seat(w)]);
    expect((await syncBerthRecords({ apply: false })).outOfDate).toBe(0);

    await call(customerOps, ctx("s-2"), "cancelBooking", { bookingId: wait, reason: "test over" });
    expect(await shown(m, z)).toMatchObject({ status: "AVAILABLE", count: 1 });
    expect((await syncBerthRecords({ apply: false })).outOfDate).toBe(0);
    for (const [id, uid] of [[first, "s-1"], [won[0]!, x.uid]] as const) await call(customerOps, ctx(uid), "cancelBooking", { bookingId: id, reason: "test over" });
    expect((await db().collection("trainInventory").doc(invId).get()).data()).toMatchObject({ booked: 0, sold: [], rac: 0, wl: 0 });
  });

  it("refuses to switch on while two passengers hold the same berth", async () => {
    await setSwitch({ segmentWise: false, requireIdProof: true });
    const [a, z] = [codes[0]!, codes[codes.length - 1]!];
    const id = await book("s-c", a, z, 2);
    const b = await get(id);
    const broken = [b.passengers[0], { ...b.passengers[1], allocation: b.passengers[0].allocation }];
    await db().collection("bookings").doc(id).update({ passengers: broken });
    await expect(setSwitch({ segmentWise: true, requireIdProof: true })).rejects.toMatchObject({ code: "failed-precondition" });
    expect((await call(adminOps, boss, "getOperationsSettings", {})).booking.segmentWise).toBe(false);
    await db().collection("bookings").doc(id).update({ passengers: b.passengers });
    await syncBerthRecords({ apply: true });
    await call(customerOps, ctx("s-c"), "cancelBooking", { bookingId: id, reason: "test over" });
  });
});

describe("cancelling some passengers", () => {
  it("refunds their share, moves the queue up and keeps the others booked", async () => {
    const [a, z] = [codes[0]!, codes[codes.length - 1]!];
    const id = await book("s-p", a, z, 2);
    const waiting = await book("s-w", a, z);
    const q = (passengers?: number[]) => call(customerOps, ctx("s-p"), "quoteCancellation", { bookingId: id, passengers });
    const [one, all] = [await q([0]), await q()];
    expect(one).toMatchObject({ allowed: true, whole: false, nonRefundablePaise: 0 });
    expect(all.whole).toBe(true);
    await expect(call(customerOps, ctx("someone-else"), "cancelBooking", { bookingId: id, reason: "not mine", passengers: [0] })).rejects.toBeTruthy();
    await expect(q([5])).rejects.toMatchObject({ code: "invalid-argument" });

    // Two identical requests at once: the passenger is cancelled and refunded once.
    const twice = await Promise.allSettled([1, 2].map(() => call(customerOps, ctx("s-p"), "cancelBooking", { bookingId: id, reason: "one can't come", passengers: [0] })));
    expect(twice.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    let b = await get(id);
    expect(b).toMatchObject({ status: "CONFIRMED", paymentStatus: "REFUND_PENDING", idProof: null, refund: { amountPaise: one.refundPaise, status: "PENDING" } });
    expect(b.passengers.map((p: any) => p.allocation.status)).toEqual(["CAN", "CNF"]);
    expect(b.partialCancellations).toHaveLength(1);
    expect((await get(waiting)).passengers[0].allocation.status).toBe("CNF");
    expect((await call(publicOps, ctx(null), "pnrStatus", { pnr: b.pnr })).passengers.map((p: any) => p.currentStatus)[0]).toBe("CAN");
    const chart = await call(adminOps, boss, "getTrainChart", { trainId: t.trainId, startDate: DATE });
    expect(chart.passengers.filter((p: any) => p.bookingId === id)).toHaveLength(1);
    await expect(q([0])).rejects.toMatchObject({ code: "failed-precondition" });

    // The rest is cancelled later: a second refund, never more than was paid in total.
    const rest = await call(customerOps, ctx("s-p"), "cancelBooking", { bookingId: id, reason: "nobody can come" });
    const refunds = (await db().collection("refunds").where("bookingId", "==", id).get()).docs;
    expect(refunds).toHaveLength(2);
    expect(Math.abs(one.refundPaise + rest.refundPaise - all.refundPaise)).toBeLessThanOrEqual(2);
    const [r1, r2] = refunds;
    await expect(call(adminOps, boss, "updateRefund", { refundId: r1!.id, action: "set_amount", amountPaise: b.fare.totalPaise, note: "too much" })).rejects.toMatchObject({ code: "invalid-argument" });
    const send = async (rid: string) => { for (const action of ["initiate", "mark_processing", "mark_successful"]) await call(adminOps, boss, "updateRefund", { refundId: rid, action, note: "test" }).catch(() => undefined); };
    await send(r1!.id);
    expect((await get(id)).paymentStatus).toBe("REFUND_PENDING");
    await send(r2!.id);
    b = await get(id);
    expect(b).toMatchObject({ status: "CANCELLED", paymentStatus: "PARTIALLY_REFUNDED" });
    await call(customerOps, ctx("s-w"), "cancelBooking", { bookingId: waiting, reason: "test over" });
    expect((await db().collection("trainInventory").doc(invId).get()).data()).toMatchObject({ booked: 0, sold: [], rac: 0, wl: 0 });
  });

  it("keeps someone aged 12 or over on the ticket", async () => {
    const [a, z] = [codes[0]!, codes[codes.length - 1]!];
    const id = await book("s-k", a, z, 2, { passengers: [{ name: "Asha Rao", age: 34, gender: "F" }, { name: "Kiran Rao", age: 8, gender: "M" }] });
    await expect(call(customerOps, ctx("s-k"), "cancelBooking", { bookingId: id, reason: "only the adult", passengers: [0] })).rejects.toMatchObject({ code: "failed-precondition" });
    await call(customerOps, ctx("s-k"), "cancelBooking", { bookingId: id, reason: "child stays home", passengers: [1] });
    expect((await get(id)).idProof).toMatchObject({ passenger: 0 });
    await call(customerOps, ctx("s-k"), "cancelBooking", { bookingId: id, reason: "test over" });
  });
});
