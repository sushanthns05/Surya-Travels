/** Finding a seat: calendar, other trains and buses, one change, moving at chart time, waitlist chance and concessions, against the emulators. */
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
import { removeTestTrains } from "./cleanUp";
import { catalogChanged } from "../lib/catalogCache";
import { clearSettingsCache } from "../lib/settings";
import { finalizeBooking } from "../bookings/service";
import { prepareDueCharts } from "../trains/waitlist";
import { rebuildOutcomes } from "../trains/waitlistChance";
import { addDays, DEFAULT_BOOKING_SETTINGS, DEFAULT_CANCELLATION_RULES, DEFAULT_FEE_SETTINGS, todayIST, type AdminRole, type Alternatives, type AvailabilityCalendar, type Connection, type Train } from "../shared";

const HOUR = 3_600_000;
let seq = 0;
const ctx = (uid: string | null, role: AdminRole | null = null, now = Date.now()): CallContext => ({ uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown) => dispatch(ops, c, { op, data }) as Promise<T>;
const pub = <T = any>(op: string, data: unknown, now?: number) => call<T>(publicOps, ctx(null, null, now), op, data);
const boss = ctx("boss", "super_admin");
const day = (() => { let n = 15; return () => addDays(todayIST(), (n += 3)); })(); // runs of its own for every test

// Trains made for this test. No timetable train runs GOK → CSMT → … in First Class chairs, so nothing else can match.
const stop = (code: string, at: string | null, leaves: string | null, km: number, dayOffset = 0) => ({ code, arrival: at, departure: leaves, distanceKm: km, dayOffset });
const [A, B] = ["SBC", "MYS"];
const ids = { main: "fs-main", later: "fs-later", early: "fs-early", tooLate: "fs-toolate", feeder: "fs-feeder", tight: "fs-tight", onward: "fs-onward" };
const cap = (n: number) => ({ EC: { capacity: n, fareRupees: 1000 } });
let base: Train;
/** Timetable trains switched off while these tests run. */
let off: string[] = [];
async function train(id: string, stops: ReturnType<typeof stop>[], classes: object, extra: object = {}) {
  const { featured: _f, ...rest } = base as Train & { featured?: boolean };
  await db().collection("trains").doc(id).set({ ...rest, id, number: String(70000 + Object.values(ids).indexOf(id)), name: `Test ${id}`, stops, stationCodes: stops.map((s) => s.code), classes, runningDays: [0, 1, 2, 3, 4, 5, 6], serviceStartDate: null, serviceEndDate: null, active: true, isDemo: false, tatkal: { enabled: false }, ...extra });
}
const get = async (id: string) => (await db().collection("bookings").doc(id).get()).data()!;
const inv = async (trainId: string, date: string, cls = "EC") => (await db().collection("trainInventory").doc(`${trainId}_${date}_${cls}`).get()).data();
const refunds = async (id: string) => (await db().collection("refunds").where("bookingId", "==", id).get()).docs.map((d) => d.data());
const input = (trainId: string, date: string, people: object[] = [{}], extra: object = {}) => ({
  mode: "train", trainId, date, from: A, to: B, classCode: "EC", quota: "GN", contact: { phone: "9876543210", email: "seat@example.com" }, idempotencyKey: `fs-key-${Date.now()}-${seq++}`,
  idProof: { type: "PAN", last4: "234F" }, passengers: people.map((p, i) => ({ name: `Rider ${String.fromCharCode(65 + i)}`, age: 30, gender: "M", ...p })), ...extra,
});
async function book(uid: string, trainId: string, date: string, people?: object[], extra: object = {}, now?: number) {
  const { bookingId } = await call(customerOps, ctx(uid, null, now), "createBooking", input(trainId, date, people, extra));
  await finalizeBooking(bookingId, { provider: "demo", orderId: null, paymentId: `DEMO-${bookingId}`, amountPaise: (await get(bookingId)).fare.totalPaise, method: "demo" } as never, now);
  return bookingId as string;
}
const settings = (booking: object = {}, concessions: object = {}) => db().collection("appSettings").doc("operations").set({ booking: { ...DEFAULT_BOOKING_SETTINGS, ...booking }, concessions }).then(clearSettingsCache);
const status = async (id: string) => (await get(id)).passengers.map((p: any) => p.allocation.status);

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set");
  if ((await db().collection("trains").limit(1).get()).empty) await seedDemoCatalog(db());
  // Nothing else may offer this class between these stations.
  const all = await db().collection("trains").where("stationCodes", "array-contains", A).get();
  base = all.docs[0]!.data() as Train;
  const ec = all.docs.filter((d) => (d.data() as Train).classes.EC && !d.id.startsWith("fs-") && d.data().active);
  off = ec.map((d) => d.id);
  for (const d of ec) await d.ref.update({ active: false });
  await train(ids.main, [stop(A, null, "14:00", 0), stop(B, "16:30", null, 140)], cap(2));
  await train(ids.early, [stop(A, null, "13:30", 0), stop(B, "16:00", null, 140)], cap(50));
  await train(ids.later, [stop(A, null, "17:00", 0), stop(B, "19:30", null, 140)], cap(1));
  await train(ids.tooLate, [stop(A, null, "03:00", 0), stop(B, "05:30", null, 140)], cap(50)); // 13 h after the train booked
  // One change: A → "ZQA" → "ZQB", where the only stations in common are the test's own.
  await train(ids.feeder, [stop("ZQA", null, "08:00", 0), stop("ZQC", "10:00", null, 100)], cap(20));
  await train(ids.tight, [stop("ZQC", null, "10:40", 0), stop("ZQB", "12:00", null, 80)], cap(20));
  await train(ids.onward, [stop("ZQC", null, "11:30", 0), stop("ZQB", "13:00", null, 80)], cap(20));
  await catalogChanged("trains");
  await settings();
}, 120_000);
afterEach(() => settings());
afterAll(async () => {
  await db().collection("appSettings").doc("operations").delete();
  await removeTestTrains(Object.values(ids));
  for (const id of off) await db().collection("trains").doc(id).update({ active: true });
  await catalogChanged("trains");
  clearSettingsCache();
});

describe("availability calendar", () => {
  it("shows 30 days with the same availability and fare as the booking page", async () => {
    const date = day();
    await book("c-1", ids.main, date, [{}, {}]);
    await book("c-2", ids.main, date);
    const cal = await pub<AvailabilityCalendar>("availabilityCalendar", { trainId: ids.main, from: A, to: B, classCode: "EC" });
    expect(cal.days).toHaveLength(30);
    expect(cal.start).toBe(todayIST());
    const shown = cal.days.find((d) => d.date === date)!;
    const page = (await pub("getTrainDetails", { trainId: ids.main, from: A, to: B, date })).journey.classes[0];
    expect(shown).toMatchObject({ status: "WAITLIST", count: 2, farePaise: page.farePaise });
    expect(page).toMatchObject({ status: "WAITLIST", count: 2 });
    expect(cal.days.find((d) => d.date === addDays(date, 1))).toMatchObject({ status: "AVAILABLE", count: 2 });
  });
  it("shows days without the train, days it is closed, and days not open yet", async () => {
    const date = day();
    await db().collection("trains").doc(ids.main).update({ serviceEndDate: addDays(date, 1) });
    await db().collection("schedules").doc(`train_${ids.main}_${date}`).set({ bookingOpen: false });
    const cal = await pub<AvailabilityCalendar>("availabilityCalendar", { trainId: ids.main, from: A, to: B, classCode: "EC", start: date });
    expect(cal.days.slice(0, 3).map((d) => d.status)).toEqual(["BOOKING_CLOSED", "AVAILABLE", "NOT_RUNNING"]);
    await db().collection("trains").doc(ids.main).update({ serviceEndDate: null });
    await db().collection("schedules").doc(`train_${ids.main}_${date}`).delete();
    const far = await pub<AvailabilityCalendar>("availabilityCalendar", { trainId: ids.main, from: A, to: B, classCode: "EC", start: addDays(todayIST(), 110) });
    expect(far.days.map((d) => d.status)).toEqual([...Array(11).fill("AVAILABLE"), ...Array(19).fill("NOT_OPEN_YET")]);
    await expect(pub("availabilityCalendar", { trainId: ids.main, from: A, to: B, classCode: "SL" })).rejects.toThrow(/not available/);
    await expect(pub("availabilityCalendar", { trainId: ids.main, from: B, to: A, classCode: "EC" })).rejects.toThrow(/Invalid journey/);
  });
});

it("suggests only trains and buses with confirmed room for the whole party", async () => {
  const date = day();
  await book("o-1", ids.main, date, [{}, {}]);
  const two = await pub<Alternatives>("findAlternatives", { from: A, to: B, date, trainId: ids.main, classCode: "EC", passengers: 2 });
  const same = two.trains.filter((t) => t.journeyDate === date);
  expect(same.map((t) => t.trainId)).toEqual(expect.arrayContaining([ids.early]));
  expect(two.trains.map((t) => t.trainId)).not.toContain(ids.later); // one berth is not enough for two
  expect(two.trains.every((t) => t.classes.every((c) => c.status === "AVAILABLE" && c.count >= 2))).toBe(true);
  expect(two.trains.find((t) => t.trainId === ids.main)?.journeyDate ?? addDays(date, 1)).toBe(addDays(date, 1));
  expect(two.buses.length).toBeGreaterThan(0);
  expect(two.buses.every((b) => b.seatsAvailable >= 2)).toBe(true);
});

describe("one change", () => {
  const search = async (from: string, to: string, date: string) => (await import("../trains/findSeat")).findConnections({ from, to, date }, Date.now());
  it("offers a second train only when there is a safe time to change", async () => {
    const date = day();
    const found: Connection[] = await search("ZQA", "ZQB", date);
    expect(found.map((c) => c.legs.map((l) => l.trainId))).toEqual([[ids.feeder, ids.onward]]); // 40 minutes is too short
    expect(found[0]).toMatchObject({ via: "ZQC", changeMin: 90, durationMin: 300 });
    await settings({ connectionMinMinutes: 30 });
    expect((await search("ZQA", "ZQB", date))[0]).toMatchObject({ changeMin: 40 });
    await settings({ connections: false });
    expect(await search("ZQA", "ZQB", date)).toEqual([]);
  });
  it("is not offered when a train is closed, and only searched when there is no direct train", async () => {
    const date = day();
    await db().collection("schedules").doc(`train_${ids.onward}_${date}`).set({ cancelled: true });
    expect(await search("ZQA", "ZQB", date)).toEqual([]);
    const direct = await pub("searchTrains", { from: A, to: B, date });
    expect(direct.results.length).toBeGreaterThan(0);
    expect(direct.connections).toEqual([]);
  });
});

describe("moving to another train when the chart is prepared", () => {
  /** Chart time of a ticket, with every earlier chart (from other tests) already prepared. */
  const chartOf = async (id: string) => {
    const at = (await get(id)).journey.departureEpoch - 4 * HOUR;
    await prepareDueCharts(at - 1000);
    expect(await status(id)).toContain("WL");
    return at;
  };

  it("moves whoever joined the queue first, keeps the PNR and fare, and refunds the one without room", async () => {
    const date = day();
    await book("m-0", ids.main, date, [{}, {}]);
    const first = await book("m-1", ids.main, date, [{}], { alternateOk: true });
    const second = await book("m-2", ids.main, date, [{}], { alternateOk: true });
    const before = await get(first);
    const now = await chartOf(first);
    expect(await prepareDueCharts(now)).toMatchObject({ moved: 1, dropped: 1 });
    const a = await get(first);
    // The earlier train still has berths, but it leaves before the one booked.
    expect(a.journey).toMatchObject({ trainId: ids.later, from: A, to: B, journeyDate: date, departure: "17:00", classCode: "EC" });
    expect(a).toMatchObject({ status: "CONFIRMED", pnr: before.pnr, reference: before.reference, waitKey: null, chartAt: a.journey.departureEpoch - 4 * HOUR, movedFrom: { trainId: ids.main } });
    expect(a.fare).toEqual(before.fare);
    expect(a.passengers[0].allocation).toMatchObject({ status: "CNF", bookingLabel: "WL 1" });
    expect(await refunds(first)).toHaveLength(0);
    expect(await inv(ids.later, date)).toMatchObject({ booked: 1, wl: 0 });
    expect(await inv(ids.main, date)).toMatchObject({ booked: 2, wl: 0 });
    const b = await get(second);
    expect(b.status).toBe("CANCELLED");
    expect((await refunds(second))[0]).toMatchObject({ amountPaise: b.fare.basePaise - 6000, reason: "WAITLIST_NOT_CONFIRMED" });
    // Running again changes nothing.
    expect(await prepareDueCharts(now)).toEqual({ charted: 0, dropped: 0, moved: 0 });
    const audit = await db().collection("adminAuditLogs").where("entityId", "==", first).get();
    expect(audit.docs.map((d) => d.data().action)).toContain("booking.alternate.move");
    const chart = await call(adminOps, boss, "getTrainChart", { trainId: ids.later, startDate: date });
    expect(chart.passengers.filter((p: any) => p.bookingId === first)).toHaveLength(1);
    expect((await pub("pnrStatus", { pnr: before.pnr })).trainNumber ?? a.journey.trainNumber).toBe(a.journey.trainNumber);
    // The new train's chart confirms the ticket like any other, and cancelling follows the new departure.
    const quote = await call(customerOps, ctx("m-1", null, a.journey.departureEpoch - 5 * HOUR), "quoteCancellation", { bookingId: first });
    expect(quote).toMatchObject({ allowed: true, refundPercent: 50 });
    expect(await prepareDueCharts(a.chartAt)).toMatchObject({ charted: 1 });
    expect((await get(first)).chartPrepared).toBe(true);
  });

  it("needs consent, which can be given or withdrawn until the chart, and keeps families together", async () => {
    const date = day();
    await book("n-0", ids.main, date, [{}, {}]);
    const no = await book("n-1", ids.main, date);
    const family = await book("n-2", ids.main, date, [{}, {}], { alternateOk: true }); // the later train has one berth
    const changed = await book("n-3", ids.main, date, [{}], { alternateOk: true });
    const consent = (uid: string, bookingId: string, agree: boolean, now?: number) => call(customerOps, ctx(uid, null, now), "setAlternateConsent", { bookingId, agree });
    await expect(consent("someone", changed, false)).rejects.toMatchObject({ code: "not-found" });
    await consent("n-3", changed, false);
    await consent("n-1", no, true);
    await consent("n-1", no, false);
    const now = await chartOf(no);
    await expect(consent("n-1", no, true, now)).rejects.toThrow(/chart/);
    expect(await prepareDueCharts(now)).toMatchObject({ moved: 0, dropped: 3 });
    expect((await get(family)).status).toBe("CANCELLED");
    expect((await inv(ids.later, date))?.booked ?? 0).toBe(0);
    const confirmed = await book("n-4", ids.early, day(), [{}], { alternateOk: true });
    expect((await get(confirmed)).alternateOk).toBeUndefined(); // confirmed tickets have nothing to agree to
    await expect(consent("n-4", confirmed, true)).rejects.toThrow(/waitlisted/);
  });

  it("does nothing when switched off, and never uses a closed train", async () => {
    const date = day();
    await book("p-0", ids.main, date, [{}, {}]);
    const id = await book("p-1", ids.main, date, [{}], { alternateOk: true });
    await db().collection("schedules").doc(`train_${ids.later}_${date}`).set({ cancelled: true });
    expect(await prepareDueCharts(await chartOf(id))).toMatchObject({ moved: 0, dropped: 1 });
    const next = day();
    await book("p-2", ids.main, next, [{}, {}]);
    const other = await book("p-3", ids.main, next, [{}], { alternateOk: true });
    await settings({ alternateTrain: false });
    expect(await prepareDueCharts(await chartOf(other))).toMatchObject({ moved: 0, dropped: 1 });
  });

  it("never sells the last berth twice when a customer books it at the same moment", async () => {
    for (let round = 0; round < 3; round++) {
      const date = day();
      await book("q-0", ids.main, date, [{}, {}]);
      const id = await book("q-1", ids.main, date, [{}], { alternateOk: true });
      const now = await chartOf(id);
      const [, sale] = await Promise.allSettled([prepareDueCharts(now), call(customerOps, ctx("q-2", null, now), "createBooking", input(ids.later, date, [{}], { berthRule: "CONFIRMED" }))]);
      const moved = (await get(id)).status === "CONFIRMED";
      expect(moved).toBe(sale.status === "rejected"); // exactly one of them has the berth
      expect((await inv(ids.later, date))!.booked).toBe(1);
      expect((await inv(ids.main, date))!.wl).toBe(0);
    }
  });
});

describe("waitlist chance", () => {
  it("is learnt from charts, shown only with enough passengers, and counted once", async () => {
    await db().collection("waitlistStats").doc("all_EC").delete();
    await db().collection("waitlistStats").doc(`${ids.main}_EC`).delete();
    const date = day();
    await book("w-0", ids.main, date, [{}, {}]);
    const up = await book("w-1", ids.main, date);
    await book("w-2", ids.main, date);
    const full = await book("w-x", ids.main, date);
    await call(customerOps, ctx("w-x"), "cancelBooking", { bookingId: full, reason: "Changed my mind" });
    const first = (await db().collection("bookings").where("uid", "==", "w-0").get()).docs[0]!;
    await call(customerOps, ctx("w-0"), "cancelBooking", { bookingId: first.id, reason: "One of us can't go", passengers: [0] });
    expect(await status(up)).toEqual(["CNF"]);
    const chance = async (d: string) => (await pub("getTrainDetails", { trainId: ids.main, from: A, to: B, date: d })).journey.classes[0].chance;
    const now = await get(up).then((b) => b.journey.departureEpoch - 4 * HOUR);
    // Tickets of other tests are counted first and forgotten.
    await prepareDueCharts(now - 1000);
    await db().collection("waitlistStats").doc(`${ids.main}_EC`).delete();
    await prepareDueCharts(now);
    await prepareDueCharts(now);
    const stats = () => db().collection("waitlistStats").doc(`${ids.main}_EC`).get().then((s) => s.data()!.wl);
    expect(await stats()).toEqual({ "1": [1, 0, 1], "2": [0, 0, 1] }); // the cancelled ticket is not counted
    // Counting past charts from the bookings gives the same answer, however often it runs.
    await db().collection("waitlistStats").doc(`${ids.main}_EC`).delete();
    await rebuildOutcomes();
    const counted = await stats();
    expect(counted["1"][2]).toBeGreaterThanOrEqual(1);
    await rebuildOutcomes();
    expect(await stats()).toEqual(counted);
    const next = day();
    await book("w-3", ids.main, next, [{}, {}]);
    expect(await chance(next)).toBeUndefined();
    await db().collection("waitlistStats").doc(`${ids.main}_EC`).set({ wl: { "1": [18, 2, 24] } });
    expect(await chance(next)).toEqual({ pct: 75, sample: 24, basis: "TRAIN" });
    await settings({ waitlistChance: false });
    expect(await chance(next)).toBeUndefined();
  });
});

describe("concessions", () => {
  it("are the same in the quote and the booking, and a refund follows what that passenger paid", async () => {
    await settings({}, { SENIOR: 40, WOMAN: 10 });
    const date = day();
    const people = [{ age: 66 }, { age: 30, gender: "F" }, { age: 30 }];
    const quote = await call(customerOps, ctx("k-1"), "quoteBooking", { mode: "train", trainId: ids.early, classCode: "EC", date, from: A, to: B, passengers: people.map((p) => ({ gender: "M", ...p })) });
    const id = await book("k-1", ids.early, date, people);
    const b = await get(id);
    expect(b.fare).toEqual(quote.fare);
    const each = b.fare.basePaise / 3;
    expect(b.fare.concessions.map((c: any) => c.amountPaise)).toEqual([Math.floor((each * 0.4) / 100) * 100, Math.floor((each * 0.1) / 100) * 100]);
    expect(b.fare.lines.map((l: any) => l.label).join()).toMatch(/Senior citizen concession 40%.*Women's concession 10%/);
    const part = async (i: number) => (await call(customerOps, ctx("k-1"), "quoteCancellation", { bookingId: id, passengers: [i] })).refundPaise;
    const [senior, , full] = [await part(0), await part(1), await part(2)];
    expect(senior).toBeLessThan(full);
    await expect(call(customerOps, ctx("k-1"), "transferTicket", { bookingId: id, declaration: true, passengers: [{ index: 0, name: "Young Person", age: 25, gender: "M", relation: "CHILD" }], idProof: { type: "PAN", last4: "111A" } })).rejects.toThrow(/concession/);
    await call(customerOps, ctx("k-1"), "transferTicket", { bookingId: id, declaration: true, passengers: [{ index: 2, name: "Other Person", age: 25, gender: "M", relation: "SIBLING" }] });
    const done = await call(customerOps, ctx("k-1"), "cancelBooking", { bookingId: id, reason: "Not going any more" });
    expect(done.refundPaise).toBeLessThanOrEqual(b.fare.basePaise - b.fare.discountPaise);
  });

  it("are set by a super admin only, capped, audited, and kept when an older page saves without them", async () => {
    const save = (c: CallContext, extra: object) => call(adminOps, c, "updateOperationsSettings", { fees: DEFAULT_FEE_SETTINGS, cancellation: DEFAULT_CANCELLATION_RULES, ...extra });
    await expect(save(ctx("ops", "ops_admin"), { concessions: { SENIOR: 10 } })).rejects.toMatchObject({ code: "permission-denied" });
    await expect(save(boss, { concessions: { SENIOR: 90 } })).rejects.toThrow(/75/);
    await save(boss, { concessions: { SENIOR: 25 } });
    await save(boss, {});
    expect((await pub("getConfig", {})).concessions).toEqual({ DISABILITY: 0, SENIOR: 25, CHILD: 0, WOMAN: 0 });
  });
});
