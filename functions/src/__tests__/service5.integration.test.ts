/** Coach position, meals, push alerts and disruption notices, against the emulators. */
process.env.GCLOUD_PROJECT ||= "demo-surya-travels";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.SEARCH_CACHE_MS = "0";
process.env.PAYMENT_MODE = "demo";

import type { TokenMessage } from "firebase-admin/messaging";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
import { setPushSender } from "../notifications/push";
import { addDays, DEFAULT_BOOKING_SETTINGS, istToEpoch, todayIST, type AdminRole, type CoachPosition, type MealOptions, type Train } from "../shared";

const HOUR = 3_600_000;
let seq = 0;
const ctx = (uid: string | null, role: AdminRole | null = null, now = Date.now()): CallContext => ({ uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown) => dispatch(ops, c, { op, data }) as Promise<T>;
const boss = ctx("boss", "super_admin");
const admin = <T = any>(op: string, data: unknown) => call<T>(adminOps, boss, op, data);
const cust = <T = any>(uid: string, op: string, data: unknown, now?: number) => call<T>(customerOps, ctx(uid, null, now), op, data);
const day = (() => { let n = 20; return () => addDays(todayIST(), (n += 3)); })();
const T1 = "s5-main";
const [A, M, B, C] = ["SBC", "MYS", "TVC", "ERS"]; // boards, meal stop, second stop, last stop
const stop = (code: string, arrival: string | null, departure: string | null, distanceKm: number) => ({ code, arrival, departure, distanceKm, dayOffset: 0 });
let sent: TokenMessage[] = [];

const get = async (id: string) => (await db().collection("bookings").doc(id).get()).data()!;
const order = async (id: string) => (await db().collection("mealOrders").doc(id).get()).data();
const notes = async (uid: string) => (await db().collection("users").doc(uid).collection("notifications").get()).docs.map((d) => d.data());
const settings = (booking: object = {}) => db().collection("appSettings").doc("operations").set({ booking: { ...DEFAULT_BOOKING_SETTINGS, meals: true, ...booking } }).then(clearSettingsCache);
async function book(uid: string, date: string, n = 1, extra: object = {}) {
  const { bookingId } = await cust(uid, "createBooking", {
    mode: "train", trainId: T1, date, from: A, to: C, classCode: "EC", quota: "GN", contact: { phone: "9876543210", email: "s5@example.com" }, idempotencyKey: `s5-key-${Date.now()}-${seq++}`, idProof: { type: "PAN", last4: "234F" },
    passengers: Array.from({ length: n }, (_, i) => ({ name: `Rider ${String.fromCharCode(65 + i)}`, age: 30, gender: "M" })), ...extra,
  });
  await finalizeBooking(bookingId, { provider: "demo", orderId: null, paymentId: `DEMO-${bookingId}`, amountPaise: (await get(bookingId)).fare.totalPaise, method: "demo" } as never);
  return bookingId as string;
}
const token = (name: string) => `token-${name}-${"x".repeat(30)}`;
const device = (uid: string, name = uid, lang = "en", platform = "web") => cust(uid, "savePushToken", { token: token(name), platform, lang });

let thali = "";
beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set");
  if ((await db().collection("trains").limit(1).get()).empty) await seedDemoCatalog(db());
  const { featured: _f, ...base } = (await db().collection("trains").where("stationCodes", "array-contains", A).limit(1).get()).docs[0]!.data() as Train;
  const stops = [stop(A, null, "10:00", 0), stop(M, "13:00", "13:10", 140), stop(B, "18:00", "18:10", 500), stop(C, "21:00", null, 700)];
  await db().collection("trains").doc(T1).set({ ...base, id: T1, number: "99871", name: "Test Service", stops, stationCodes: stops.map((s) => s.code), classes: { EC: { capacity: 4, fareRupees: 1000 } }, runningDays: [0, 1, 2, 3, 4, 5, 6], serviceStartDate: null, serviceEndDate: null, active: true, isDemo: false, tatkal: { enabled: false } });
  await catalogChanged("trains");
  await settings();
  thali = (await admin("upsertMealItem", { name: "Veg thali", description: "Rice, roti, dal", veg: true, pricePaise: 15000, active: true, stations: [M, B], trainIds: [] })).id;
}, 120_000);
beforeEach(() => {
  sent = [];
  setPushSender(async (m) => (sent.push(...m), m.map((x) => (x.token.includes("gone") ? { ok: false, code: "messaging/registration-token-not-registered" } : { ok: true }))));
});
afterEach(() => settings());
afterAll(async () => {
  setPushSender(null);
  await db().collection("appSettings").doc("operations").delete();
  await removeTestTrains([T1]);
  for (const d of (await db().collection("mealItems").get()).docs) await d.ref.delete();
  await catalogChanged("trains");
  clearSettingsCache();
});

describe("coach position", () => {
  const at = (station?: string) => call<CoachPosition>(publicOps, ctx(null), "getCoachPosition", { trainId: T1, ...(station ? { station } : {}) });
  it("shows the usual order until the admins set one, and turns round after a reversal", async () => {
    expect(await at()).toMatchObject({ station: A, coaches: ["ENG", "E1"], confirmed: false });
    await expect(admin("setCoachOrder", { trainId: T1, order: ["ENG", "GS"], reversesAt: [] })).rejects.toThrow(/Missing/);
    await expect(admin("setCoachOrder", { trainId: T1, order: [], reversesAt: [C] })).rejects.toThrow(/not a stop between/);
    await admin("setCoachOrder", { trainId: T1, order: ["eng", "slr", "e1", "gs"], reversesAt: [M] });
    expect(await at(M)).toMatchObject({ coaches: ["ENG", "SLR", "E1", "GS"], confirmed: true });
    expect((await at(B)).coaches).toEqual(["ENG", "GS", "E1", "SLR"]);
    await expect(at("BIDR")).rejects.toThrow(/does not stop/);
    await expect(call(adminOps, ctx("helper", "support"), "setCoachOrder", { trainId: T1, order: [], reversesAt: [] })).rejects.toThrow();
  });
  it("keeps the coach order, dates and Tatkal settings when the train is edited", async () => {
    await db().collection("trains").doc(T1).update({ serviceEndDate: "2030-01-01" });
    const t = (await db().collection("trains").doc(T1).get()).data() as Train;
    await admin("upsertTrain", { id: T1, number: t.number, name: "Test Service", type: t.type, stops: t.stops, runningDays: t.runningDays, classes: t.classes, active: true, routeId: null });
    expect((await db().collection("trains").doc(T1).get()).data()).toMatchObject({ serviceEndDate: "2030-01-01", tatkal: { enabled: false }, coachOrder: ["ENG", "SLR", "E1", "GS"], reversesAt: [M] });
    await db().collection("trains").doc(T1).update({ serviceEndDate: null });
  });
});

describe("meals", () => {
  it("records an order with the menu's price, to pay on delivery, and changes it until it closes", async () => {
    const date = day();
    const id = await book("m-1", date, 2);
    const o = await cust<MealOptions>("m-1", "getMealOptions", { bookingId: id });
    expect(o).toMatchObject({ allowed: true, maxItems: 6 });
    expect(o.stops.map((s) => s.code)).toEqual([M, B]);
    expect(o.stops[0]).toMatchObject({ dueEpoch: istToEpoch(date, "13:00"), closesAt: istToEpoch(date, "11:00") });
    const paid = (await get(id)).fare;
    const place = (qty: number, now?: number, uid = "m-1", station = M) => cust(uid, "placeMealOrder", { bookingId: id, station, items: [{ id: thali, qty, pricePaise: 1 }] }, now);
    // The same tap sent several times is still one order.
    await Promise.all([place(2), place(2), place(2)]);
    expect((await db().collection("mealOrders").where("bookingId", "==", id).get()).size).toBe(1);
    expect(await order(`${id}_${M}`)).toMatchObject({ status: "ORDERED", totalPaise: 30000, payment: "PAY_ON_DELIVERY", deliveryDate: date });
    await place(3);
    expect(await order(`${id}_${M}`)).toMatchObject({ totalPaise: 45000 });
    await expect(place(7)).rejects.toThrow(/up to 6/);
    await expect(place(1, istToEpoch(date, "11:00"))).rejects.toThrow(/closed/);
    await expect(place(1, undefined, "someone-else")).rejects.toThrow(/not found/);
    await expect(place(1, undefined, "m-1", C)).rejects.toThrow(/can't be ordered/);
    await expect(cust("m-1", "cancelMealOrder", { bookingId: id, station: M }, istToEpoch(date, "11:30"))).rejects.toThrow(/too late/);
    await cust("m-1", "cancelMealOrder", { bookingId: id, station: M });
    expect((await order(`${id}_${M}`))!.status).toBe("CANCELLED");
    const after = await get(id);
    expect(after.fare).toEqual(paid); // no money moved
    expect(after.paymentStatus).toBe("PAID");
  });
  it("is off by default and needs a berth", async () => {
    expect(DEFAULT_BOOKING_SETTINGS.meals).toBe(false);
    const date = day();
    await book("m-2", date, 4);
    const waiting = await book("m-3", date);
    expect(await cust("m-3", "getMealOptions", { bookingId: waiting })).toMatchObject({ allowed: false, reason: expect.stringMatching(/confirmed or RAC/) });
    await settings({ meals: false });
    await expect(cust("m-3", "placeMealOrder", { bookingId: waiting, station: M, items: [{ id: thali, qty: 1 }] })).rejects.toThrow(/not available/);
  });
  it("follows the journey: a later boarding station or a cancelled ticket cancels the order", async () => {
    const date = day();
    const id = await book("m-4", date);
    for (const s of [M, B]) await cust("m-4", "placeMealOrder", { bookingId: id, station: s, items: [{ id: thali, qty: 1 }] });
    await cust("m-4", "changeBoarding", { bookingId: id, station: B });
    expect([(await order(`${id}_${M}`))!.status, (await order(`${id}_${B}`))!.status]).toEqual(["CANCELLED", "ORDERED"]);
    await cust("m-4", "cancelBooking", { bookingId: id, reason: "Change of plans" });
    expect((await order(`${id}_${B}`))!.status).toBe("CANCELLED");
  });
  it("moves an open order with the train when its times change, and leaves a delivered one alone", async () => {
    const date = day();
    const id = await book("m-6", date);
    for (const s of [M, B]) await cust("m-6", "placeMealOrder", { bookingId: id, station: s, items: [{ id: thali, qty: 1 }] });
    await admin("updateMealOrder", { orderId: `${id}_${B}`, status: "DELIVERED" });
    const ref = db().collection("trains").doc(T1);
    const { stops } = (await ref.get()).data() as Train;
    const due = async () => Object.fromEntries((await cust<MealOptions>("m-6", "getMealOptions", { bookingId: id })).orders.map((o) => [o.station, o.dueEpoch]));
    const was = await due();
    const listed = async (d: string) => (await admin("listMealOrders", { date: d })).orders.filter((o: { bookingId: string }) => o.bookingId === id).map((o: { station: string }) => o.station);
    try {
      // Everything from the meal station on now runs past midnight.
      const at = stops.findIndex((s) => s.code === M);
      await ref.update({ stops: stops.map((s, i) => (i < at ? s : { ...s, dayOffset: s.dayOffset + 1, ...(i === at ? { arrival: "00:30", departure: "00:40" } : {}) })) });
      await catalogChanged("trains");
      expect(await due()).toEqual({ [M]: istToEpoch(date, "00:30", 1), [B]: was[B] });
      expect(await listed(date)).toEqual([B]);
      expect(await listed(addDays(date, 1))).toEqual([M]);
      // It can be cancelled until two hours before the new time, not the old one.
      await cust("m-6", "cancelMealOrder", { bookingId: id, station: M }, istToEpoch(date, "20:00"));
    } finally {
      await ref.update({ stops });
      await catalogChanged("trains");
    }
  });
  it("lets staff see seats, mark deliveries and tell customers about a cancelled order", async () => {
    const date = day();
    const id = await book("m-5", date);
    await device("m-5");
    for (const s of [M, B]) await cust("m-5", "placeMealOrder", { bookingId: id, station: s, items: [{ id: thali, qty: 1 }] });
    const list = await admin("listMealOrders", { date, station: M });
    expect(list.orders).toMatchObject([{ id: `${id}_${M}`, trainNumber: "99871", phone: expect.any(String), seats: [{ name: "Rider A", label: expect.stringMatching(/^CNF/) }] }]);
    await admin("updateMealOrder", { orderId: `${id}_${M}`, status: "DELIVERED" });
    await expect(cust("m-5", "placeMealOrder", { bookingId: id, station: M, items: [{ id: thali, qty: 1 }] })).rejects.toThrow(/already been handled/);
    sent = [];
    await admin("updateMealOrder", { orderId: `${id}_${B}`, status: "CANCELLED", note: "Kitchen closed." });
    expect(sent[0]!.data).toMatchObject({ title: expect.stringMatching(/^Meal order cancelled/) });
    await expect(admin("updateMealOrder", { orderId: `${id}_${B}`, status: "DELIVERED" })).rejects.toThrow(/was cancelled/);
    await expect(call(adminOps, ctx("helper", "support"), "updateMealOrder", { orderId: `${id}_${B}`, status: "DELIVERED" })).rejects.toThrow();
  });
});

describe("push alerts", () => {
  it("tells each device in its own language when a waitlisted ticket moves up", async () => {
    const date = day();
    const full = await book("p-0", date, 4);
    const waiting = await book("p-1", date);
    await device("p-1", "phone", "kn", "android");
    await device("p-1", "laptop", "hi");
    await device("p-1", "gone-1");
    await device("p-0");
    sent = [];
    await cust("p-0", "cancelBooking", { bookingId: full, reason: "Change of plans" });
    const mine = sent.filter((m) => m.token !== token("p-0"));
    expect(mine).toHaveLength(3);
    expect(mine.find((m) => m.token === token("phone"))!.notification!.title).toContain("ಟಿಕೆಟ್");
    expect(mine.find((m) => m.token === token("laptop"))!.data).toMatchObject({ body: expect.stringMatching(/^यात्री 1: कन्फ़र्म, E1 बर्थ \d/), url: `/booking/confirmation/${waiting}` });
    expect(sent.find((m) => m.token === token("p-0"))!.data!.title).toMatch(/cancelled$/);
    // The device that no longer exists is forgotten; the in-app notification is there as before.
    expect((await db().collection("pushTokens").where("uid", "==", "p-1").get()).size).toBe(2);
    expect((await notes("p-1")).some((n) => /Status update/.test(n.title) && !("push" in n))).toBe(true);
  });
  it("belongs to whoever signed in last, and only they can switch it off", async () => {
    await device("p-2", "shared");
    await device("p-3", "shared");
    expect((await db().collection("pushTokens").where("uid", "==", "p-2").get()).size).toBe(0);
    await cust("p-2", "removePushToken", { token: token("shared") });
    expect((await db().collection("pushTokens").where("uid", "==", "p-3").get()).size).toBe(1);
    await cust("p-3", "removePushToken", { token: token("shared") });
    expect((await db().collection("pushTokens").where("uid", "==", "p-3").get()).size).toBe(0);
    for (let i = 0; i < 12; i++) await cust("p-4", "savePushToken", { token: token(`many-${i}`), platform: "web", lang: "en" }, Date.now() + i);
    const left = (await db().collection("pushTokens").where("uid", "==", "p-4").get()).docs.map((d) => d.data().token);
    expect(left).toHaveLength(10);
    expect(left).not.toContain(token("many-0"));
  });
  it("sends the chart result, and nothing when switched off or when sending fails", async () => {
    const date = day();
    const id = await book("p-5", date);
    await device("p-5");
    await prepareDueCharts(istToEpoch(date, "10:00") - 4 * HOUR);
    const chart = sent.filter((m) => m.data?.tag === `chart-${(m.data.title ?? "").split(": ")[1]}` && m.token === token("p-5"));
    expect(chart).toHaveLength(1);
    expect((await get(id)).chartPrepared).toBe(true);
    const next = await book("p-5", day());
    sent = [];
    await settings({ pushAlerts: false });
    await cust("p-5", "cancelBooking", { bookingId: next, reason: "Change of plans" });
    expect(sent).toHaveLength(0);
    await settings();
    setPushSender(async () => { throw new Error("offline"); });
    const last = await book("p-5", day());
    await expect(cust("p-5", "cancelBooking", { bookingId: last, reason: "Change of plans" })).resolves.toMatchObject({ status: "CANCELLED" });
  });
});

describe("delays and cancelled trains", () => {
  it("alerts passengers a delay still affects, and only when it changes enough", async () => {
    const date = day();
    await book("d-1", date);
    await book("d-2", date, 1, { to: M });
    await device("d-1");
    await device("d-2");
    sent = [];
    const report = (delayMinutes: number, fromStation = A) => admin("reportTrainDelay", { trainId: T1, startDate: date, delayMinutes, fromStation, reason: delayMinutes ? "SIGNAL" : null }).catch(async () => admin("reportTrainDelay", { trainId: T1, startDate: date, delayMinutes, fromStation, reason: Object.keys((await import("../shared")).TRAIN_DELAY_REASONS)[0] }));
    expect(await report(10)).toMatchObject({ notified: 0 });
    expect(await report(40)).toMatchObject({ notified: 2 });
    expect(sent.map((m) => m.data!.body).sort()[0]).toMatch(/at 10:40/);
    expect(await report(45)).toMatchObject({ notified: 0 });
    // Only from the second stop on: the passenger who got off there arrives late, both still hear.
    expect(await report(90, B)).toMatchObject({ notified: 1 });
    expect(sent.at(-1)!.data!.body).toMatch(/at 22:30/); // d-1 has not lost time at their station, but arrives late
    expect(await report(0)).toMatchObject({ notified: 2 });
    expect((await notes("d-1")).filter((n) => n.type === "DELAY")).toHaveLength(3);
  });
  it("tells everyone once that their train is cancelled, and cancels their meals", async () => {
    const date = day();
    const id = await book("d-3", date);
    await cust("d-3", "placeMealOrder", { bookingId: id, station: M, items: [{ id: thali, qty: 1 }] });
    await device("d-3");
    sent = [];
    const cancel = (cancelled: boolean) => admin("manageSchedule", { mode: "train", entityId: T1, date, bookingOpen: !cancelled, cancelled });
    expect(await cancel(true)).toMatchObject({ notified: 1 });
    expect(await cancel(true)).toMatchObject({ notified: 0 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.data!.body).toMatch(/claim a refund/);
    expect((await order(`${id}_${M}`))!.status).toBe("CANCELLED");
    expect((await get(id)).status).toBe("CONFIRMED"); // the refund claim is still theirs to make
  });
});
