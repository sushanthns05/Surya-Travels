/** Ladies, Senior Citizen, Disability, staff and Premium Tatkal quotas, end to end against the emulators. */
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
import { expireBooking } from "../bookings/service";
import { releaseDueTatkal } from "../trains/tatkal";
import { syncBerthRecords } from "../trains/berthRecords";
import { addDays, DEFAULT_QUOTA_SETTINGS, tatkalClosesAt, tatkalOpensAt, todayIST, type AdminRole, type HeldQuota, type QuotaSettings, type Train, type TrainSearchResult } from "../shared";
import { runDepartureEpoch } from "../trains/service";

let seq = 0;
const key = () => `quo-key-${Date.now()}-${seq++}`;
const ctx = (uid: string | null, role: AdminRole | null = null, now = Date.now()): CallContext => ({ uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown) => dispatch(ops, c, { op, data }) as Promise<T>;
const contact = { phone: "9876543210", email: "quotas@example.com" };
const boss = ctx("boss", "super_admin");
const DATE = addDays(todayIST(), 24);

let t: TrainSearchResult;
let train: Train;
let ends: [string, string];
let original: { capacity: number; tatkal: unknown };
const inv = async (date = DATE) => (await db().collection("trainInventory").doc(`${t.trainId}_${date}_SL`).get()).data()!;
const get = async (id: string) => (await db().collection("bookings").doc(id).get()).data()!;

const settings = (on: Partial<Record<HeldQuota, number>>): QuotaSettings => {
  const s = structuredClone(DEFAULT_QUOTA_SETTINGS);
  for (const [q, n] of Object.entries(on) as [HeldQuota, number][]) s.quotas[q] = { ...s.quotas[q], enabled: true, berths: { SL: n } };
  return s;
};
const save = (on: Partial<Record<HeldQuota, number>>) => call(adminOps, boss, "updateQuotaSettings", settings(on));
const input = (quota: string, passengers: object[], extra: object = {}) => ({
  mode: "train", trainId: t.trainId, date: DATE, from: ends[0], to: ends[1], classCode: "SL", quota, contact, idempotencyKey: key(), idProof: { type: "PAN", last4: "234F" },
  passengers: passengers.map((p, i) => ({ name: `Rider ${String.fromCharCode(65 + i)}`, age: 30, gender: "F", ...p })), ...extra,
});
const hold = (uid: string, quota: string, passengers: object[] = [{}], extra: object = {}, now?: number) => call(customerOps, ctx(uid, null, now), "createBooking", input(quota, passengers, extra));
async function book(uid: string, quota: string, passengers: object[] = [{}], extra: object = {}) {
  const b = await hold(uid, quota, passengers, extra);
  await call(paymentOps, ctx(uid), "completeDemoPayment", { bookingId: b.bookingId, outcome: "success" });
  return b.bookingId as string;
}
const cancel = (uid: string, bookingId: string, extra: object = {}) => call(customerOps, ctx(uid), "cancelBooking", { bookingId, reason: "test over", ...extra });
const shown = async (now?: number, date = DATE) => {
  const s = await call(publicOps, ctx(null, null, now), "getTrainDetails", { trainId: t.trainId, from: ends[0], to: ends[1], date });
  return s.journey.classes.find((c: { classCode: string }) => c.classCode === "SL");
};

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set");
  if ((await db().collection("trains").limit(1).get()).empty) await seedDemoCatalog(db());
  const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: DATE });
  for (const r of s.results) {
    const d = (await db().collection("trains").doc(r.trainId).get()).data() as Train;
    const c = d.stops.map((x) => x.code);
    if (r.from === "SBC" && d.classes.SL && c[0] === "SBC" && r.startDate === DATE && d.runningDays.length === 7) { t = r; train = { ...d, id: r.trainId }; ends = [c[0]!, c[c.length - 1]!]; break; }
  }
  if (!t) throw new Error("No suitable train for the test");
  original = { capacity: train.classes.SL!.capacity, tatkal: train.tatkal ?? null };
  await db().collection("trains").doc(t.trainId).update({ "classes.SL.capacity": 12, tatkal: { enabled: true, quotaPercent: 0 } });
  train = { ...train, classes: { ...train.classes, SL: { ...train.classes.SL!, capacity: 12 } }, tatkal: { enabled: true, quotaPercent: 0 } } as Train;
  catalogChanged();
});
afterAll(async () => {
  await db().collection("trains").doc(t.trainId).update({ "classes.SL.capacity": original.capacity, tatkal: original.tatkal });
  await db().collection("appSettings").doc("quotas").delete();
  catalogChanged();
  clearSettingsCache();
});

describe("quotas customers can book", () => {
  it("are hidden and refused until an admin switches them on", async () => {
    expect((await call(publicOps, ctx(null), "getConfig", {})).quotas).toEqual([]);
    expect((await shown()).quotas).toBeUndefined();
    await expect(hold("q-0", "LD")).rejects.toMatchObject({ code: "invalid-argument" });
    await expect(call(adminOps, ctx("ops", "ops_admin"), "updateQuotaSettings", settings({ LD: 2 }))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(call(adminOps, boss, "updateQuotaSettings", { ...settings({}), premium: { startPct: 90, maxPct: 10 } })).rejects.toMatchObject({ code: "invalid-argument" });
  });

  it("keep their berths out of General, check who books, and return cancelled berths to the quota", async () => {
    await save({ LD: 2, SS: 2, HP: 2 });
    expect((await call(publicOps, ctx(null), "getConfig", {})).quotas.map((q: { code: string }) => q.code).sort()).toEqual(["HP", "LD", "SS"]);
    expect(await shown()).toMatchObject({ status: "AVAILABLE", count: 6, quotas: { LD: { status: "AVAILABLE", count: 2 }, SS: { count: 2 }, HP: { count: 2 } } });
    await expect(hold("q-1", "LD", [{ gender: "M" }])).rejects.toThrow(/only for women/);
    await expect(hold("q-1", "SS", [{ age: 59 }])).rejects.toThrow(/60 or over/);
    await expect(hold("q-1", "HP", [{}, {}, {}])).rejects.toThrow(/At most 2/);

    const ss = await book("q-1", "SS", [{ age: 66 }]);
    expect((await get(ss)).passengers[0].allocation.berthType).toMatch(/^(LB|SL)$/);
    expect((await get(ss)).journey).toMatchObject({ quota: "SS", quotaName: "Senior Citizen" });
    const hp = await book("q-1", "HP", [{ gender: "M" }, {}]);
    await expect(cancel("q-1", hp, { passengers: [0] })).rejects.toThrow(/companion/);
    await cancel("q-1", hp, { passengers: [1] });
    expect(await inv()).toMatchObject({ booked: 2, quotaHeld: { HP: 1, SS: 1, LD: 2 }, quotaSold: { HP: 1, SS: 1 } });
    await cancel("q-1", hp);
    await cancel("q-1", ss);

    // An unpaid booking gives its berth back to the quota too.
    const unpaid = await hold("q-1", "LD");
    expect((await inv()).quotaHeld.LD).toBe(1);
    await expireBooking(unpaid.bookingId, Date.now() + 3 * 3_600_000);
    expect(await inv()).toMatchObject({ booked: 0, quotaHeld: { HP: 2, SS: 2, LD: 2 }, quotaSold: { HP: 0, SS: 0, LD: 0 } });
    expect((await syncBerthRecords({ apply: false })).conflicts).toEqual([]);
  });

  it("sell the last berths once when many customers want them at the same moment", async () => {
    const got = await Promise.all(Array.from({ length: 8 }, (_, i) => hold(`q-r${i}`, i % 2 ? "LD" : "SS", [{ age: 65 }]).then((r) => ({ id: r.bookingId as string, uid: `q-r${i}` }), () => null)));
    const won = got.filter((x) => x !== null);
    expect(won).toHaveLength(4);
    const seats = await Promise.all(won.map(async (w) => { const a = (await get(w.id)).passengers[0].allocation; return `${a.coach}/${a.berth}`; }));
    expect(new Set(seats).size).toBe(4);
    for (const w of won) await cancel(w.uid, w.id);
    expect(await inv()).toMatchObject({ booked: 0, quotaHeld: { LD: 2, SS: 2 } });
  });
});

describe("staff quotas", () => {
  it("can be issued at the counter only", async () => {
    await save({ EQ: 1, DP: 1 });
    expect((await call(publicOps, ctx(null), "getConfig", {})).quotas).toEqual([]);
    expect((await shown()).quotas).toBeUndefined();
    await expect(hold("q-2", "EQ")).rejects.toMatchObject({ code: "permission-denied" });
    await expect(call(customerOps, ctx("q-2"), "quoteBooking", { ...input("DP", [{}]) })).rejects.toMatchObject({ code: "permission-denied" });
    const r = await call(adminOps, boss, "createCounterBooking", { booking: input("EQ", [{ gender: "M" }]), method: "CASH" });
    expect((await get(r.bookingId)).journey.quotaName).toBe("Emergency");
    await expect(call(adminOps, boss, "createCounterBooking", { booking: input("EQ", [{}]), method: "CASH" })).rejects.toThrow(/full/);
    await call(adminOps, boss, "adminCancelBooking", { bookingId: r.bookingId, reason: "test over" });
  });
});

describe("Premium Tatkal", () => {
  it("opens with Tatkal, costs more as berths sell, never charges more than was shown, and gives no refund", async () => {
    await save({ PT: 4 });
    const open = tatkalOpensAt(DATE, "SL") + 60_000;
    expect((await shown()).quotas.PT).toMatchObject({ status: "NOT_OPEN_YET", premiumPct: 30 });
    await expect(hold("q-3", "PT", [{}], { quotedTotalPaise: 9_999_999 })).rejects.toThrow(/opens on/);
    const quote = async () => (await call(customerOps, ctx("q-3", null, open), "quoteBooking", input("PT", [{}]))).fare;
    const first = await quote();
    expect(first.lines[0].label).toContain("Premium Tatkal +30%");
    await expect(hold("q-3", "PT", [{}], {}, open)).rejects.toThrow(/current Premium Tatkal fare/);

    const a = await hold("q-3", "PT", [{}, {}], { quotedTotalPaise: 9_999_999 }, open);
    expect((await get(a.bookingId)).journey.premiumPct).toBe(30);
    // Another customer still has the earlier fare on screen: nothing is booked at the higher one.
    await expect(hold("q-4", "PT", [{}], { quotedTotalPaise: first.totalPaise }, open)).rejects.toThrow(/gone up/);
    const second = await quote();
    expect(second.totalPaise).toBeGreaterThan(first.totalPaise);
    const b = await hold("q-4", "PT", [{}], { quotedTotalPaise: second.totalPaise }, open);
    expect(b.fare.totalPaise).toBe(second.totalPaise);

    const pay = { ...ctx("q-4", null, open) };
    await call(paymentOps, pay, "completeDemoPayment", { bookingId: b.bookingId, outcome: "success" });
    expect(await call(customerOps, pay, "quoteCancellation", { bookingId: b.bookingId })).toMatchObject({ allowed: true, refundPaise: 0 });
    await call(customerOps, pay, "cancelBooking", { bookingId: b.bookingId, reason: "test over" });
    expect((await get(b.bookingId)).refund).toBeNull();
    await call(customerOps, ctx("q-3", null, open), "cancelBooking", { bookingId: a.bookingId, reason: "test over" });
    expect(await inv()).toMatchObject({ booked: 0, quotaHeld: { PT: 4 }, quotaSold: { PT: 0 } });
  });
});

describe("unsold quota berths", () => {
  it("go to waiting General passengers first, when the quota shrinks and when Tatkal closes", async () => {
    await save({ LD: 6 });
    const crowd = [await book("q-5", "GN", [{}, {}, {}]), await book("q-5", "GN", [{}, {}, {}])];
    const wait = await book("q-6", "GN", [{ gender: "M" }]);
    expect((await get(wait)).passengers[0].allocation.status).not.toBe("CNF");
    const saved = await save({ LD: 5 });
    expect(saved).toMatchObject({ confirmed: 1, failed: 0 });
    expect((await get(wait)).passengers[0].allocation.status).toBe("CNF");

    const wait2 = await book("q-7", "GN", [{ gender: "M" }]);
    expect((await get(wait2)).passengers[0].allocation.status).not.toBe("CNF");
    const closed = tatkalClosesAt(runDepartureEpoch(train, DATE)) + 60_000;
    await expect(hold("q-8", "LD", [{}], {}, closed)).rejects.toThrow(/closed/);
    await releaseDueTatkal(closed);
    expect((await get(wait2)).passengers[0].allocation.status).toBe("CNF");
    expect(await inv()).toMatchObject({ tatkalReleased: true, booked: 8, quotaHeld: { LD: 0 } });
    expect((await shown(closed)).count).toBe(4);
    expect((await save({ LD: 6 })).runs).toBe(0); // a closed run is left alone
    for (const [uid, id] of [["q-5", crowd[0]!], ["q-5", crowd[1]!], ["q-6", wait], ["q-7", wait2]] as const) await cancel(uid, id);
    expect(await inv()).toMatchObject({ booked: 0, rac: 0, wl: 0 });
  });
});
