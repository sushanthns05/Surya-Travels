/** After booking: boarding change, transfer, current booking, vacant berths and refund claims, against the emulators. */
process.env.GCLOUD_PROJECT ||= "demo-surya-travels";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.SEARCH_CACHE_MS = "0";
process.env.PAYMENT_MODE = "demo";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { db } from "../lib/firebase";
import { dispatch } from "../lib/dispatcher";
import type { CallContext } from "../lib/context";
import { adminOps, customerOps, publicOps } from "../api";
import { seedDemoCatalog } from "../admin/seed";
import { catalogChanged } from "../lib/catalogCache";
import { clearSettingsCache } from "../lib/settings";
import { finalizeBooking } from "../bookings/service";
import { prepareDueCharts } from "../trains/waitlist";
import { addDays, DEFAULT_BOOKING_SETTINGS, DEFAULT_QUOTA_SETTINGS, todayIST, TRAIN_DELAY_REASONS, type AdminRole, type Train, type TrainSearchResult } from "../shared";

const REASON = Object.keys(TRAIN_DELAY_REASONS)[0];
let seq = 0;
const key = () => `aft-key-${Date.now()}-${seq++}`;
const ctx = (uid: string | null, role: AdminRole | null = null, now = Date.now()): CallContext => ({ uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown) => dispatch(ops, c, { op, data }) as Promise<T>;
const boss = ctx("boss", "super_admin");
const HOUR = 3_600_000;
const day = (() => { let n = 20; return () => addDays(todayIST(), n++); })(); // every test has a run of its own

let t: TrainSearchResult;
let train: Train;
let codes: string[];
let original: { capacity: number; tatkal: unknown };
const get = async (id: string) => (await db().collection("bookings").doc(id).get()).data()!;
const inv = async (date: string) => (await db().collection("trainInventory").doc(`${t.trainId}_${date}_SL`).get()).data()!;
const input = (date: string, passengers: object[] = [{}], extra: object = {}) => ({
  mode: "train", trainId: t.trainId, date, from: codes[0], to: codes[codes.length - 1], classCode: "SL", quota: "GN", contact: { phone: "9876543210", email: "after@example.com" },
  idempotencyKey: key(), idProof: { type: "PAN", last4: "234F" }, passengers: passengers.map((p, i) => ({ name: `Rider ${String.fromCharCode(65 + i)}`, age: 30, gender: "F", ...p })), ...extra,
});
const hold = (uid: string, date: string, passengers?: object[], extra: object = {}, now?: number) => call(customerOps, ctx(uid, null, now), "createBooking", input(date, passengers, extra));
const pay = async (id: string, now?: number) => finalizeBooking(id, { provider: "demo", orderId: null, paymentId: `DEMO-${id}`, amountPaise: (await get(id)).fare.totalPaise, method: "demo" } as never, now);
async function book(uid: string, date: string, passengers?: object[], extra: object = {}, now?: number) {
  const b = await hold(uid, date, passengers, extra, now);
  await pay(b.bookingId, now);
  return b.bookingId as string;
}
const mine = (uid: string, op: string, data: object, now?: number) => call(customerOps, ctx(uid, null, now), op, data);
const rules = (booking: object) => db().collection("appSettings").doc("operations").set({ booking: { ...DEFAULT_BOOKING_SETTINGS, ...booking } }, { merge: true }).then(clearSettingsCache);
const vacant = (startDate: string, now: number) => call(publicOps, ctx(null, null, now), "vacantBerths", { trainId: t.trainId, startDate, classCode: "SL" });
const refundsOf = async (bookingId: string) => (await db().collection("refunds").where("bookingId", "==", bookingId).get()).docs.map((d) => d.data());

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set");
  if ((await db().collection("trains").limit(1).get()).empty) await seedDemoCatalog(db());
  const date = addDays(todayIST(), 20);
  const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "ERS", date });
  for (const r of s.results) {
    const d = (await db().collection("trains").doc(r.trainId).get()).data() as Train;
    const c = d.stops.map((x) => x.code);
    if (d.classes.SL && c[0] === "SBC" && c.length >= 4 && r.startDate === date && d.runningDays.length === 7) { t = r; train = d; codes = c; break; }
  }
  if (!t) throw new Error("No suitable train for the test");
  original = { capacity: train.classes.SL!.capacity, tatkal: train.tatkal ?? null };
  await db().collection("trains").doc(t.trainId).update({ "classes.SL.capacity": 4, tatkal: { enabled: false } });
  catalogChanged();
});
afterEach(() => rules({}));
afterAll(async () => {
  await db().collection("trains").doc(t.trainId).update({ "classes.SL.capacity": original.capacity, tatkal: original.tatkal });
  await db().collection("appSettings").doc("quotas").delete();
  catalogChanged();
  clearSettingsCache();
});

describe("boarding station", () => {
  it("can be changed until the chart, without changing the fare, berth or what is sold", async () => {
    const date = day();
    const id = await book("a-1", date);
    const before = await get(id);
    const options = await mine("a-1", "getBoardingOptions", { bookingId: id });
    expect(options).toMatchObject({ allowed: true, current: codes[0] });
    expect(options.stations.map((s: { code: string }) => s.code)).not.toContain(codes[codes.length - 1]);
    const later = options.stations[1].code;
    await expect(mine("a-2", "changeBoarding", { bookingId: id, station: later })).rejects.toMatchObject({ code: "not-found" });
    await expect(mine("a-1", "changeBoarding", { bookingId: id, station: codes[codes.length - 1] })).rejects.toThrow(/does not pick up/);
    await mine("a-1", "changeBoarding", { bookingId: id, station: later });
    const after = await get(id);
    expect(after.journey.boardAt.code).toBe(later);
    expect(after.journey.from).toBe(codes[0]);
    expect(after.fare).toEqual(before.fare);
    expect(after.passengers).toEqual(before.passengers);
    expect((await inv(date)).sold).toEqual([expect.objectContaining({ f: codes[0], t: codes[codes.length - 1] })]);
    const chart = await call(adminOps, boss, "getTrainChart", { trainId: t.trainId, startDate: date });
    expect(chart.passengers.find((p: any) => p.bookingId === id).boardAt).toBe(later);
    expect((await call(publicOps, ctx(null), "pnrStatus", { pnr: before.pnr })).boardAt.code).toBe(later);
    // Back to the original station.
    await mine("a-1", "changeBoarding", { bookingId: id, station: codes[0] });
    expect((await get(id)).journey.boardAt).toBeNull();
    const chartTime = before.journey.departureEpoch - 4 * HOUR;
    await expect(mine("a-1", "changeBoarding", { bookingId: id, station: later }, chartTime)).rejects.toThrow(/chart/);
    await rules({ boardingChange: false });
    await expect(mine("a-1", "changeBoarding", { bookingId: id, station: later })).rejects.toThrow(/switched off/);
    const audit = await db().collection("adminAuditLogs").where("entityId", "==", id).get();
    expect(audit.docs.map((d) => d.data().action)).toContain("booking.boarding.change");
  });
});

describe("transfer to family", () => {
  const to = (index: number, extra: object = {}) => ({ index, name: "New Person", age: 40, gender: "M", relation: "SPOUSE", ...extra });
  const send = (uid: string, bookingId: string, passengers: object[], extra: object = {}, now?: number) => mine(uid, "transferTicket", { bookingId, passengers, declaration: true, ...extra }, now);
  const idProof = { type: "PASSPORT", last4: "9912" };

  it("works once, keeps the berth, needs a new photo ID, and is audited", async () => {
    const id = await book("b-1", day(), [{}, {}]);
    const before = await get(id);
    await expect(send("b-1", id, [to(0)], { idProof, declaration: false })).rejects.toThrow(/family members/);
    await expect(send("b-2", id, [to(0)], { idProof })).rejects.toMatchObject({ code: "not-found" });
    await expect(send("b-1", id, [to(0)])).rejects.toThrow(/photo ID/);
    await expect(send("b-1", id, [to(0, { age: 3 })], { idProof })).rejects.toThrow(/5 or over/);
    await expect(send("b-1", id, [to(5)], { idProof })).rejects.toThrow(/passenger on this ticket/);
    await expect(send("b-1", id, [to(0)], { idProof }, before.journey.departureEpoch - 24 * HOUR + 1)).rejects.toThrow(/24 hours/);
    // Two requests at the same moment: only one goes through.
    const both = await Promise.allSettled([send("b-1", id, [to(0)], { idProof }), send("b-1", id, [to(1)])]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const after = await get(id);
    expect(after.passengers.map((p: any) => p.allocation)).toEqual(before.passengers.map((p: any) => p.allocation));
    expect(after.fare).toEqual(before.fare);
    expect(after.passengers.filter((p: any) => p.name === "New Person")).toHaveLength(1);
    await expect(send("b-1", id, [to(1)], { idProof })).rejects.toThrow(/already been transferred/);
    const audit = await db().collection("adminAuditLogs").where("entityId", "==", id).get();
    expect(audit.docs.filter((d) => d.data().action === "booking.transfer")).toHaveLength(1);
  });

  it("still follows the rules of the Ladies quota and refuses waiting passengers", async () => {
    const q = structuredClone(DEFAULT_QUOTA_SETTINGS);
    q.quotas.LD = { ...q.quotas.LD, enabled: true, berths: { SL: 2 } };
    await call(adminOps, boss, "updateQuotaSettings", q);
    const date = day();
    const id = await book("b-3", date, [{}], { quota: "LD" });
    await expect(send("b-3", id, [to(0)], { idProof })).rejects.toThrow(/only for women/);
    await send("b-3", id, [to(0, { gender: "F" })], { idProof });
    await db().collection("appSettings").doc("quotas").delete();
    clearSettingsCache();
    const full = day();
    await book("b-4", full, [{}, {}, {}, {}]);
    const rac = await book("b-5", full);
    expect((await get(rac)).passengers[0].allocation.status).toBe("RAC");
    await expect(send("b-5", rac, [to(0)], { idProof })).rejects.toThrow(/confirmed berth/);
  });
});

describe("current booking and vacant berths", () => {
  it("sells vacant berths once after the chart, keeps RAC's share, and closes before departure", async () => {
    const date = day();
    const early = await book("c-1", date, [{}]);
    const dep = (await get(early)).journey.departureEpoch as number;
    expect(await vacant(date, dep - 5 * HOUR)).toMatchObject({ state: "NOT_PREPARED", coaches: [] });
    const now = dep - 2 * HOUR;
    await prepareDueCharts(now);
    const chart = await vacant(date, now);
    expect(chart).toMatchObject({ state: "PREPARED", classCode: "SL", book: { from: codes[0] } });
    expect(chart.classes.find((c: any) => c.classCode === "SL").vacant).toBe(3);
    // Nothing about anyone who booked.
    expect(JSON.stringify(chart)).not.toMatch(/Rider|after@example|9876543210|SRY|pnr|uid/i);

    const shown = async (at: number) => (await call(publicOps, ctx(null, null, at), "getTrainDetails", { trainId: t.trainId, from: codes[0], to: codes[codes.length - 1], date })).journey.classes.find((c: any) => c.classCode === "SL");
    expect(await shown(now)).toMatchObject({ status: "AVAILABLE", count: 3, currentBooking: { closesAtEpoch: dep - 30 * 60_000 } });
    await expect(hold("c-2", date, [{}, {}, {}, {}], {}, now)).rejects.toThrow(/Only 3 vacant/);

    const got = await Promise.all(Array.from({ length: 7 }, (_, i) => hold(`c-r${i}`, date, [{}], {}, now).then((r) => r.bookingId as string, () => null)));
    const won = got.filter((x) => x !== null);
    expect(won).toHaveLength(3);
    const seats = await Promise.all([early, ...won].map(async (id) => { const a = (await get(id)).passengers[0].allocation; return `${a.status} ${a.coach}/${a.berth}`; }));
    expect(new Set(seats).size).toBe(4);
    expect(seats.every((s) => s.startsWith("CNF"))).toBe(true);
    await pay(won[0]!, now);
    expect(await get(won[0]!)).toMatchObject({ status: "CONFIRMED", chartPrepared: true, chartAt: null, journey: { currentBooking: true } });
    expect(await shown(now)).toMatchObject({ status: "NOT_AVAILABLE" });
    await expect(hold("c-3", date, [{}], {}, now)).rejects.toThrow(/No vacant berth/);

    // A cancelled berth is on sale again, but not in the last 30 minutes.
    await call(customerOps, ctx(`c-r${got.indexOf(won[1]!)}`, null, now), "cancelBooking", { bookingId: won[1], reason: "changed plans" });
    expect(await shown(now)).toMatchObject({ status: "AVAILABLE", count: 1 });
    await expect(hold("c-3", date, [{}], {}, dep - 29 * 60_000)).rejects.toThrow(/closes 30 minutes/);
    expect(await shown(dep - 29 * 60_000)).toMatchObject({ status: "BOOKING_CLOSED" });
    const last = await hold("c-3", date, [{}], {}, dep - 31 * 60_000);
    expect((await get(last.bookingId)).expiresAt).toBeLessThanOrEqual(dep);
    await rules({ currentBooking: false });
    expect(await shown(now)).toMatchObject({ status: "BOOKING_CLOSED" });
  });

  it("leaves freed berths to RAC passengers first", async () => {
    const date = day();
    const full = await book("c-5", date, [{}, {}, {}, {}]);
    const rac = await book("c-6", date);
    const now = (await get(rac)).journey.departureEpoch - 3 * HOUR;
    await prepareDueCharts(now);
    await call(adminOps, { ...boss, now }, "adminCancelBooking", { bookingId: full, reason: "test over", passengers: [3] });
    await expect(hold("c-7", date, [{}], {}, now)).rejects.toThrow(/No vacant berth/);
    expect((await vacant(date, now)).kept).toBe(1);
  });

  it("refunds a payment that arrives after the train has left", async () => {
    const date = day();
    const b = await hold("c-8", date);
    const dep = (await get(b.bookingId)).journey.departureEpoch;
    const { expireBooking } = await import("../bookings/service");
    await expireBooking(b.bookingId, Date.now() + 3 * HOUR);
    await pay(b.bookingId, dep + 1);
    const after = await get(b.bookingId);
    expect(after.status).not.toBe("CONFIRMED");
    expect((await refundsOf(b.bookingId))[0]).toMatchObject({ amountPaise: after.fare.totalPaise });
  });
});

describe("refund claims", () => {
  const file = (uid: string, bookingId: string, reason: string, extra: object = {}, now?: number) => mine(uid, "fileRefundClaim", { bookingId, reason, details: "We waited at the station.", ...extra }, now);
  const decide = (claimId: string, decision: string, extra: object = {}, now?: number) => call(adminOps, ctx("boss", "super_admin", now), "decideRefundClaim", { claimId, decision, ...extra });

  it("refund everything for a cancelled train, once", async () => {
    const date = day();
    const id = await book("d-1", date, [{}, {}]);
    await expect(file("d-1", id, "TRAIN_CANCELLED")).rejects.toThrow(/don't show/);
    await db().collection("schedules").doc(`train_${t.trainId}_${date}`).set({ mode: "train", entityId: t.trainId, date, cancelled: true, bookingOpen: false });
    await expect(file("d-x", id, "TRAIN_CANCELLED")).rejects.toMatchObject({ code: "not-found" });
    const { claimId } = await file("d-1", id, "TRAIN_CANCELLED");
    await expect(file("d-1", id, "TRAIN_CANCELLED")).rejects.toThrow(/already open/);
    await expect(call(customerOps, ctx("d-1"), "decideRefundClaim", { claimId, decision: "approve" })).rejects.toBeTruthy();
    await expect(call(adminOps, ctx("d-1"), "decideRefundClaim", { claimId, decision: "approve" })).rejects.toMatchObject({ code: "permission-denied" });
    const total = (await get(id)).fare.totalPaise;
    const { claims } = await call(adminOps, boss, "listRefundClaims", { status: "PENDING" });
    expect(claims.find((c: any) => c.id === claimId)).toMatchObject({ suggestedPaise: total, evidence: { trainCancelled: true } });
    await expect(decide(claimId, "approve", { amountPaise: total + 1 })).rejects.toThrow(/at most/);
    const both = await Promise.allSettled([decide(claimId, "approve"), decide(claimId, "approve")]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await get(id)).toMatchObject({ status: "CANCELLED", claim: { status: "APPROVED", refundPaise: total }, cancellation: { claimId } });
    expect(await refundsOf(id)).toEqual([expect.objectContaining({ amountPaise: total, status: "PENDING", reason: "CLAIM_TRAIN_CANCELLED" })]);
    expect((await inv(date)).booked).toBe(0);
  });

  it("need a long enough delay at the boarding station, and can cover some passengers", async () => {
    const date = day();
    const id = await book("d-2", date, [{}, {}]);
    const b = await get(id);
    await call(adminOps, boss, "reportTrainDelay", { trainId: t.trainId, startDate: date, delayMinutes: 60, fromStation: codes[0], reason: REASON });
    await expect(file("d-2", id, "LONG_DELAY")).rejects.toThrow(/60 minutes/);
    await call(adminOps, boss, "reportTrainDelay", { trainId: t.trainId, startDate: date, delayMinutes: 240, fromStation: codes[1], reason: REASON });
    await expect(file("d-2", id, "LONG_DELAY")).rejects.toThrow(/60 minutes/); // further along the line
    await call(adminOps, boss, "reportTrainDelay", { trainId: t.trainId, startDate: date, delayMinutes: 200, fromStation: codes[0], reason: REASON });
    const now = b.journey.departureEpoch + HOUR;
    const { claimId } = await file("d-2", id, "LONG_DELAY", { passengers: [0] }, now);
    // The lead passenger may leave the ticket through a claim, unlike in a normal cancellation.
    const { refundPaise } = await decide(claimId, "approve", {}, now);
    expect(refundPaise).toBe(Math.round(b.fare.basePaise / 2));
    const after = await get(id);
    expect(after).toMatchObject({ status: "CONFIRMED", claim: { status: "APPROVED" } });
    expect(after.passengers.map((p: any) => p.allocation.status)).toEqual(["CAN", "CNF"]);
    // What is left can still be claimed, but never more than was paid in all.
    const second = await file("d-2", id, "LONG_DELAY", {}, now);
    await decide(second.claimId, "approve", {}, now);
    const refunds = await refundsOf(id);
    expect(refunds.reduce((n, r) => n + r.amountPaise, 0)).toBeLessThanOrEqual(b.fare.totalPaise);
    expect((await get(id)).status).toBe("CANCELLED");
  });

  it("can be rejected with a reason, withdrawn, and close when the ticket is cancelled", async () => {
    const id = await book("d-3", day());
    const b = await get(id);
    const now = b.journey.departureEpoch + HOUR;
    await expect(file("d-3", id, "NOT_TRAVELLED")).rejects.toThrow(/cancel the booking/);
    await expect(file("d-3", id, "NOT_TRAVELLED", {}, b.journey.arrivalEpoch + 73 * HOUR)).rejects.toThrow(/3 days/);
    const first = await file("d-3", id, "NOT_TRAVELLED", {}, now);
    await expect(decide(first.claimId, "approve")).rejects.toThrow(/amount/); // nothing is suggested
    await expect(decide(first.claimId, "reject")).rejects.toThrow(/why/);
    await decide(first.claimId, "reject", { note: "The train ran on time." });
    expect(await get(id)).toMatchObject({ status: "CONFIRMED", claim: { status: "REJECTED", note: "The train ran on time." } });
    expect(await refundsOf(id)).toHaveLength(0);
    const second = await file("d-3", id, "NOT_TRAVELLED", {}, now);
    await mine("d-3", "withdrawRefundClaim", { bookingId: id });
    await expect(decide(second.claimId, "approve", { amountPaise: 100 })).rejects.toThrow(/already been decided/);
    const third = await file("d-3", id, "NOT_TRAVELLED", {}, now);
    await call(adminOps, boss, "adminCancelBooking", { bookingId: id, reason: "test over" });
    expect((await get(id)).claim.status).toBe("CLOSED");
    expect((await db().collection("refundClaims").doc(third.claimId).get()).data()!.status).toBe("CLOSED");
    await expect(decide(third.claimId, "approve", { amountPaise: 100 })).rejects.toThrow(/already been decided/);
  });

  it("block changes to the ticket while they are open", async () => {
    const date = day();
    const id = await book("d-4", date);
    await call(adminOps, boss, "reportTrainDelay", { trainId: t.trainId, startDate: date, delayMinutes: 300, fromStation: codes[0], reason: REASON });
    await file("d-4", id, "LONG_DELAY");
    await expect(mine("d-4", "changeBoarding", { bookingId: id, station: codes[1] })).rejects.toThrow(/claim is open/);
    await expect(mine("d-4", "transferTicket", { bookingId: id, declaration: true, passengers: [{ index: 0, name: "New Person", age: 40, gender: "F", relation: "CHILD" }], idProof: { type: "PAN", last4: "111A" } })).rejects.toThrow(/claim is open/);
  });
});
