/**
 * Loading the Surya timetable switches to the train list of 26 December 2026: the new trains start, the others get
 * their last day, tickets on those move to the nearest new train and can be cancelled for everything paid, and a
 * ticket no new train can take is cancelled with a full refund. Runs against the emulators.
 */
process.env.GCLOUD_PROJECT ||= "demo-surya-travels";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.SEARCH_CACHE_MS = "0";
process.env.PAYMENT_MODE = "demo";
Object.assign(process.env, { TRAIN_TRACKING_PROVIDER: "timetable", ALLOW_TIMETABLE_ESTIMATES: "true" });
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../lib/firebase";
import { dispatch } from "../lib/dispatcher";
import type { CallContext } from "../lib/context";
import { adminOps, customerOps, publicOps } from "../api";
import { seedDemoCatalog } from "../admin/seed";
import { removeTestTrains } from "./cleanUp";
import { buildDemoTrains } from "../catalog/demoCatalog";
import { catalogChanged } from "../lib/catalogCache";
import { findTrains } from "../trains/tracking";
import { getTrainTrackingProvider } from "../tracking/train.provider";
import { buildTrainList } from "../catalog/trainList";
import { addDays, CHART_LEAD_MS, istToEpoch, todayIST, trainOn, type Train, type TrainSearchResult } from "../shared";

const ctx = (role: "super_admin" | "ops_admin" | null, uid: string | null = role ? `list-${role}` : null): CallContext => ({ uid, email: null, emailVerified: true, role, ip: "127.0.0.1", now: Date.now() });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown) => dispatch(ops, c, { op, data }) as Promise<T>;
const load = () => call(adminOps, ctx("super_admin"), "seedDemoCatalog", { confirm: "LOAD_TIMETABLE" });
const settings = () => db().collection("appSettings").doc("timetable");
const bookings = db().collection("bookings");
const get = async (id: string) => (await bookings.doc(id).get()).data()!;

const day = addDays(todayIST(), 20);
const OLD = ["592006", "92611", "96001"];
const UID = "list-passenger";
const TICKETS = ["list-retimed", "list-left", "list-karwar", "list-tatkal", "list-unpaid", "list-none", "list-gone"];
const ticket = (trainNumber: string, from: string, to: string, startDate: string, departure: string, arrival: string, over: Record<string, unknown> = {}, journey: Record<string, unknown> = {}) => ({
  mode: "train", status: "CONFIRMED", paymentStatus: "PAID", isDemo: false, provider: "surya", inventoryReserved: true, uid: UID, reference: `LIST-${from}-${to}-${departure}`, pnr: "4512345678",
  chartAt: istToEpoch(startDate, departure) - CHART_LEAD_MS, waitKey: null, contact: { email: "", phone: "9000000000" }, couponCode: null, couponReserved: false, createdAt: new Date(),
  passengers: [
    { name: "Asha", age: 40, gender: "F", berthPreference: "LB", allocation: { status: "CNF", coach: "S1", berth: 1, berthType: "LB", label: "CNF / S1 / 1 / LB" } },
    { name: "Ravi", age: 42, gender: "M", allocation: { status: "RAC", queueSeq: 1, label: "RAC 1" } },
  ],
  fare: { basePaise: 100_000, discountPaise: 0, convenienceFeePaise: 2_000, taxPaise: 360, totalPaise: 102_460, lines: [{ label: "Base fare", amountPaise: 100_000 }, { label: "Fee and GST", amountPaise: 2_360 }, { label: "Travel insurance", amountPaise: 100 }] },
  // Surya changed the train, so the insurance is given back too.
  insurance: { companyId: "list-cover", company: "Test Insurance", premiumPaise: 50, passengers: [0, 1], trips: 1, totalPaise: 100, policyNo: "T-1", deathRupees: 1, disabilityRupees: 1, hospitalRupees: 1, claimPhone: "1800000000", claimEmail: "", termsUrl: "" },
  payment: { provider: "upi_direct", orderId: null, paymentId: "list-pay", paidAt: Date.now() },
  journey: { trainId: `st-${trainNumber}`, trainNumber, trainName: "Old train", from, fromName: from, to, toName: to, startDate, journeyDate: startDate, departure, arrival, departureEpoch: istToEpoch(startDate, departure), arrivalEpoch: istToEpoch(startDate, arrival, arrival < departure ? 1 : 0), classCode: "SL", className: "Sleeper", quota: "GN", quotaName: "General", distanceKm: 600, ...journey },
  ...over,
});

beforeAll(async () => {
  if ((await db().collection("trains").limit(1).get()).empty) await seedDemoCatalog(db());
  // As it was before the switch: some old trains running, tickets on them, and no switch recorded.
  await settings().set({ trainListFrom: null }, { merge: true });
  for (const t of buildDemoTrains("2026-12-20").filter((x) => OLD.includes(x.number))) {
    const { id, ...data } = JSON.parse(JSON.stringify(t));
    await db().collection("trains").doc(id).set({ ...data, serviceEndDate: null, ...(t.number === "96001" ? { updatedBy: "someone" } : {}) });
  }
  await Promise.all([
    bookings.doc("list-karwar").set(ticket("592006", "KGI", "KAWR", day, "18:40", "04:02")),
    bookings.doc("list-tatkal").set(ticket("92611", "SBC", "KAWR", day, "18:50", "04:30", {}, { quota: "TQ", quotaName: "Tatkal", tatkalChargePaise: 7500 })),
    bookings.doc("list-unpaid").set(ticket("96001", "SBC", "MYS", day, "05:00", "07:30", { status: "PENDING_PAYMENT", paymentStatus: "PENDING", payment: null, expiresAt: Date.now() + 9e8 }, { classCode: "CC" })),
    // Executive Chair to Karwar: no new train has it.
    bookings.doc("list-none").set(ticket("592006", "KGI", "KAWR", day, "18:40", "04:02", {}, { classCode: "EC" })),
    // Last night's train: already on its way.
    bookings.doc("list-gone").set(ticket("592006", "KGI", "KAWR", addDays(todayIST(), -1), "18:40", "04:02")),
  ]);
  await catalogChanged("trains");
});
// The other test files share this database.
afterAll(async () => {
  await Promise.all(TICKETS.map((id) => bookings.doc(id).delete()));
  await removeTestTrains(OLD.map((n) => `st-${n}`));
  await catalogChanged("trains");
});

describe("Switching to the new train list", () => {
  it("tells the admin what will happen to booked tickets, and changes nothing by asking", async () => {
    const r = await call(adminOps, ctx("super_admin"), "getTrainListPlan", undefined);
    expect(r).toMatchObject({ done: false, move: 3, cancel: 1, refundPaise: 102_460 });
    expect((await get("list-karwar")).journey.trainNumber).toBe("592006");
    await expect(call(adminOps, ctx("ops_admin"), "seedDemoCatalog", { confirm: "LOAD_TIMETABLE" })).rejects.toMatchObject({ code: "permission-denied" });
  });

  it("moves each ticket to the nearest new train with confirmed berths, and refunds the one that has none", async () => {
    const r = await load();
    expect(r.switched).toMatchObject({ moved: 3, failed: [] });
    expect(r.withdrawn).toMatchObject({ cancelled: 1, refundedPaise: 102_460, failed: [] });

    const karwar = await get("list-karwar");
    expect(karwar).toMatchObject({ status: "CONFIRMED", pnr: "4512345678", freeCancel: true, waitKey: null, fare: { totalPaise: 102_460 }, movedFrom: { trainNumber: "592006", reason: "TIMETABLE", departure: "18:40" } });
    expect(karwar.journey).toMatchObject({ trainNumber: "14132", trainName: "Surya Jaladhi Express", from: "KGI", to: "KAWR", journeyDate: day, departure: "19:46", classCode: "SL" });
    expect(karwar.chartAt).toBe(istToEpoch(day, "19:46") - CHART_LEAD_MS);
    expect(karwar.passengers.map((p: any) => p.allocation.status)).toEqual(["CNF", "CNF"]);
    // The old train's berth is not shown as booked: Asha had S1 / 1 there. Ravi was RAC 1, which stays.
    expect(karwar.passengers.map((p: any) => p.allocation.bookingLabel)).toEqual([karwar.passengers[0].allocation.label, "RAC 1"]);
    // Tickets moved before this was put right still have it stored.
    const stale = [{ ...karwar.passengers[0], allocation: { ...karwar.passengers[0].allocation, bookingLabel: "CNF / S5 / 42 / MB" } }, karwar.passengers[1]];
    await bookings.doc("list-karwar").update({ passengers: stale });
    const chart = await call(adminOps, ctx("ops_admin"), "getTrainChart", { trainId: karwar.journey.trainId, startDate: karwar.journey.startDate });
    expect(chart.passengers.find((p: any) => p.bookingId === "list-karwar" && p.index === 0).allocation.bookingLabel).toBe(karwar.passengers[0].allocation.label);

    const tatkal = await get("list-tatkal");
    expect(tatkal.journey).toMatchObject({ trainNumber: "14109", departure: "18:50", quota: "GN", tatkalChargePaise: 7500 });
    const inv = await db().collection("trainInventory").where("trainId", "==", "st-14109").where("startDate", "==", day).get();
    expect(inv.docs.reduce((n, d) => n + Number(d.data().booked ?? 0), 0)).toBe(2);

    const unpaid = await get("list-unpaid");
    expect(unpaid.status).toBe("PENDING_PAYMENT");
    expect(["15101", "14118"]).toContain(unpaid.journey.trainNumber);
    expect(await get("list-none")).toMatchObject({ status: "CANCELLED", refund: { amountPaise: 102_460 } });
    // A train already on its way finishes with its passengers.
    expect((await get("list-gone")).journey.trainNumber).toBe("592006");
  });

  it("ends every other train the day before, also one an admin has edited", async () => {
    const from = (await settings().get()).data()!.trainListFrom as string;
    for (const n of OLD) expect((await db().collection("trains").doc(`st-${n}`).get()).data()!.serviceEndDate, n).toBe(addDays(from, -1));
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "KGI", to: "KAWR", date: day });
    expect(s.results.some((x) => x.number === "592006")).toBe(false);
    expect(s.results.find((x) => x.number === "14127")!.departure).toBe("20:30");
    expect(await findTrains("592006", istToEpoch(addDays(from, 3), "12:00"))).toEqual([]);
    expect((await findTrains("592006", istToEpoch(from, "01:00"))).map((t) => t.number)).toEqual(["592006"]);
  });

  it("changes nothing when loaded again, and leaves trains an admin adds later alone", async () => {
    const added = db().collection("trains").doc("list-added");
    await added.set({ ...(await db().collection("trains").doc("st-14109").get()).data(), number: "99999", routeId: null });
    const before = await get("list-karwar");
    const r = await load();
    expect(r.switched).toMatchObject({ moved: 0, failed: [] });
    expect(r.inserted.trains).toBe(0);
    expect((await get("list-karwar")).journey).toEqual(before.journey);
    expect((await added.get()).data()!.serviceEndDate ?? null).toBeNull();
    await added.delete();
  });

  it("moves tickets to a listed train's new times, while a run that has left keeps the times it started with", async () => {
    const ref = db().collection("trains").doc("st-14109");
    const stored = (await ref.get()).data() as Train & { serviceStartDate: string };
    // As it was loaded first: in service since last week, and into Karwar two hours sooner.
    const quick = stored.stops.map((s) => (s.code === "BYNR" ? { ...s, arrival: "01:44", departure: "01:46" } : s.code === "KAWR" ? { ...s, arrival: "04:09" } : s));
    const yesterday = addDays(todayIST(), -1);
    await ref.update({ stops: quick, serviceStartDate: addDays(todayIST(), -7) });
    await catalogChanged("trains");
    const booked = { trainName: "Surya Eshwar Express", arrivalEpoch: istToEpoch(day, "04:09", 1) };
    await bookings.doc("list-retimed").set(ticket("14109", "SBC", "KAWR", day, "18:50", "04:09", {}, booked));
    await bookings.doc("list-left").set(ticket("14109", "SBC", "KAWR", yesterday, "18:50", "04:09", {}, { ...booked, arrivalEpoch: istToEpoch(yesterday, "04:09", 1) }));
    expect((await call(adminOps, ctx("super_admin"), "getRealTimetable", undefined)).tickets).toBe(1);

    const r = await load();
    expect(r.retimed.moved).toBe(1);
    const t = await get("list-retimed");
    expect(t).toMatchObject({ status: "CONFIRMED", pnr: "4512345678", fare: { totalPaise: 102_460 }, journey: { trainNumber: "14109", journeyDate: day, departure: "18:50", arrival: "06:06", arrivalEpoch: istToEpoch(day, "06:06", 1), durationMin: 676 } });
    expect(t.passengers[0].allocation.label).toBe("CNF / S1 / 1 / LB");
    expect((await get("list-left")).journey.arrival).toBe("04:09");

    const now = (await ref.get()).data() as Train;
    expect(trainOn(now, yesterday, null).stops.at(-1)!.arrival).toBe("04:09");
    expect(trainOn(now, day, null).stops).toEqual(buildTrainList().find((x) => x.number === "14109")!.stops);
    expect((await load()).retimed.moved).toBe(0);
    await ref.update({ serviceStartDate: stored.serviceStartDate, earlier: null });
    await catalogChanged("trains");
  });

  it("gives back everything paid when the passenger cancels the moved ticket", async () => {
    const me = ctx(null, UID);
    const taken = async () => (await db().collection("trainInventory").where("trainId", "==", "st-14132").where("startDate", "==", day).get()).docs.reduce((n, d) => n + Number(d.data().booked ?? 0), 0);
    expect(await taken()).toBe(2);
    const q = await call(customerOps, me, "quoteCancellation", { bookingId: "list-karwar" });
    expect(q).toMatchObject({ allowed: true, refundPaise: 102_460, refundPercent: 100, nonRefundablePaise: 0, cancellationChargePaise: 0 });
    const some = await call(customerOps, me, "quoteCancellation", { bookingId: "list-tatkal", passengers: [1] });
    expect(some).toMatchObject({ allowed: true, refundPaise: 50_050, nonRefundablePaise: 0 });
    const r = await call(customerOps, me, "cancelBooking", { bookingId: "list-karwar", reason: "Too late for me" });
    expect(r).toMatchObject({ status: "CANCELLED", refundPaise: 102_460 });
    expect(await taken()).toBe(0);
  });

  it("tracks the new trains with their substations", async () => {
    const st = await getTrainTrackingProvider().getLiveStatus("14127", day, Date.now());
    expect(st.totalDistanceKm).toBe(622);
    expect(st.stops.find((x) => x.code === "SKLR")!.passThrough!.map((h) => h.code)).toEqual(["DNGL", "YDK", "SVGL"]);
    const sirsi = await getTrainTrackingProvider().getLiveStatus("14128", day, Date.now());
    expect(sirsi.stops.map((x) => x.code)).toEqual(["SMET", "SAGR", "SDPR", "SRSI", "KT", "GOK", "ANKL", "KAWR"]);
    expect(sirsi.trackAnchors!.length).toBeGreaterThanOrEqual(6);
  });
});
