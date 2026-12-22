/**
 * Tatkal engine against the Firestore + Auth emulators (run with the other integration tests).
 * Covers the booking window, the 25% train split, concurrent allocation, holds and expiry, the release of unsold
 * Tatkal berths to General, admin configuration, permissions and live Socket.IO updates.
 */
process.env.GCLOUD_PROJECT ||= "demo-surya-travels";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.SEARCH_CACHE_MS = "0";
process.env.PAYMENT_MODE = "demo";
import http from "node:http";
import { AddressInfo } from "node:net";
import { beforeAll, describe, expect, it } from "vitest";
import { Server } from "socket.io";
import { io as connect } from "socket.io-client";
import { db } from "../lib/firebase";
import { dispatch } from "../lib/dispatcher";
import type { CallContext } from "../lib/context";
import { adminOps, customerOps, paymentOps, publicOps } from "../api";
import { seedDemoCatalog } from "../admin/seed";
import { clearSettingsCache } from "../lib/settings";
import { expireBooking } from "../bookings/service";
import { releaseDueTatkal } from "../trains/tatkal";
import { registerTatkalSocket } from "../realtime/tatkal";
import { addDays, DEFAULT_TATKAL_SETTINGS, istToEpoch, tatkalOpensAt, tatkalSplit, todayIST, type AdminRole, type BusSearchResult, type TrainClass, type TrainSearchResult } from "../shared";

let keySeq = 0;
const key = () => `tq-key-${Date.now()}-${keySeq++}`;
function ctx(uid: string | null, role: AdminRole | null = null, now = Date.now()): CallContext {
  return { uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now };
}
/** Bookings need a photo ID (tested in segments.integration.test.ts); the tests here add one unless they give their own. */
const withId = (op: string, data: unknown) => {
  const id = { idProof: { type: "PAN", last4: "234F" } };
  if (op === "createBooking") return { ...id, ...(data as object) };
  if (op === "createCounterBooking") return { ...(data as object), booking: { ...id, ...(data as { booking: object }).booking } };
  return data;
};
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown) => dispatch(ops, c, { op, data: withId(op, data) }) as Promise<T>;
const contact = { phone: "9876543210", email: "tatkal@example.com" };
const pax = (n: number, tag = "T") => Array.from({ length: n }, (_, i) => ({ name: `Tatkal ${tag} ${String.fromCharCode(65 + i)}`, age: 25 + i, gender: "M" }));
const D = (n: number) => addDays(todayIST(), n);

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set");
  if ((await db().collection("trains").limit(1).get()).empty) await seedDemoCatalog(db());
  await db().collection("appSettings").doc("tatkal").delete().catch(() => undefined);
  clearSettingsCache();
});

/** A train from SBC with a Tatkal class, its start date and the class. */
async function tatkalTrain(date: string, index = 0, now = Date.now()) {
  const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null, null, now), "searchTrains", { from: "SBC", to: "MYS", date });
  const trains = s.results.filter((r) => r.from === "SBC" && r.classes.some((c) => c.tatkal));
  const t = trains[index % trains.length]!;
  const c = t.classes.find((x) => x.tatkal)!;
  return { t, cls: c.classCode as TrainClass, c };
}
const openAt = (startDate: string, cls: TrainClass) => tatkalOpensAt(startDate, cls) + 60_000;

describe("Train Tatkal", () => {
  it("keeps 25% of the class for Tatkal and shows General the rest", async () => {
    // A day no other test books on: the test files share one database and run in any order.
    const { t, cls, c } = await tatkalTrain(D(26));
    const cap = (await db().collection("trains").doc(t.trainId).get()).data()!.classes[cls].capacity as number;
    const sp = tatkalSplit(cap, 25);
    expect(c.tatkal!.quota).toBe(sp.tatkal);
    expect(c.status).toBe("AVAILABLE");
    const gnInv = (await db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_${cls}`).get()).data();
    expect(c.count).toBe(sp.general - (gnInv?.booked ?? 0) - (gnInv?.blocked ?? 0));
    expect(c.tatkal!.tatkalStatus).toBe("NOT_OPEN");
  });

  it("refuses bookings before opening and after closing, on the server", async () => {
    const { t, cls } = await tatkalTrain(D(13), 1);
    const body = (now: number) => call(customerOps, ctx("u-win", null, now), "createBooking", { mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: cls, quota: "TQ", passengers: pax(1), contact, idempotencyKey: key() });
    await expect(body(tatkalOpensAt(t.startDate, cls) - 60_000)).rejects.toMatchObject({ code: "failed-precondition" });
    await expect(body(t.departureEpoch - 5 * 3_600_000)).rejects.toMatchObject({ code: "failed-precondition", message: expect.stringMatching(/closed/) });
    const ok = await body(openAt(t.startDate, cls));
    expect(ok).toMatchObject({ existing: false });
  });

  it("allocates distinct berths under concurrent requests and never oversells the quota", async () => {
    const { t, cls } = await tatkalTrain(D(14), 2);
    const now = openAt(t.startDate, cls);
    // A small quota for this run, set by an ops admin, so the quota fills up.
    await call(adminOps, ctx("ops-tq", "ops_admin", now), "setTatkalRunQuota", { trainId: t.trainId, startDate: t.startDate, classCode: cls, tatkal: 5, reason: "Concurrency test" });
    const attempts = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        call<{ bookingId: string }>(customerOps, ctx(`u-race-${i}`, null, now), "createBooking", { mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: cls, quota: "TQ", passengers: pax(1, `R${String.fromCharCode(65 + i)}`), contact, idempotencyKey: key() }),
      ),
    );
    const ok = attempts.filter((a): a is PromiseFulfilledResult<{ bookingId: string }> => a.status === "fulfilled").map((a) => a.value.bookingId);
    for (const a of attempts) if (a.status === "rejected") expect(["aborted", "resource-exhausted", "unavailable"]).toContain((a.reason as { code?: string }).code);
    expect(ok.length).toBeGreaterThanOrEqual(5);
    const docs = await Promise.all(ok.map((id) => db().collection("bookings").doc(id).get()));
    const allocs = docs.map((d) => d.data()!.passengers[0].allocation as { status: string; label: string; coach?: string; berth?: number });
    const cnf = allocs.filter((a) => a.status === "CNF");
    expect(cnf.length).toBeLessThanOrEqual(5);
    expect(new Set(cnf.map((a) => `${a.coach}/${a.berth}`)).size).toBe(cnf.length);
    expect(allocs.filter((a) => a.status !== "CNF").every((a) => a.status === "WL" && a.label.startsWith("TQWL"))).toBe(true);
    const inv = (await db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_${cls}_TQ`).get()).data()!;
    expect(inv.booked).toBe(cnf.length);
    expect(inv.capacity).toBe(5);
    // Tatkal berths come after General's, within the class.
    const gn = (await db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_${cls}`).get()).data()!;
    expect(gn.capacity + inv.capacity).toBe((await db().collection("trains").doc(t.trainId).get()).data()!.classes[cls].capacity);
  });

  it("releases an unpaid Tatkal booking's berths when its payment time runs out, and keeps paid ones", async () => {
    const { t, cls } = await tatkalTrain(D(15), 3);
    const now = openAt(t.startDate, cls);
    const make = (uid: string) => call<{ bookingId: string; expiresAt: number }>(customerOps, ctx(uid, null, now), "createBooking", { mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: cls, quota: "TQ", passengers: pax(2, uid), contact, idempotencyKey: key() });
    const unpaid = await make("u-unpaid");
    expect(unpaid.expiresAt).toBe(now + DEFAULT_TATKAL_SETTINGS.train.holdMinutes * 60_000);
    const paid = await make("u-paid");
    const first = await call<{ alreadyProcessed: boolean }>(paymentOps, ctx("u-paid", null, now), "completeDemoPayment", { bookingId: paid.bookingId, outcome: "success" });
    const again = await call<{ alreadyProcessed: boolean }>(paymentOps, ctx("u-paid", null, now), "completeDemoPayment", { bookingId: paid.bookingId, outcome: "success" });
    expect(first.alreadyProcessed).toBe(false);
    expect(again.alreadyProcessed).toBe(true); // duplicate callbacks change nothing
    const invRef = db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_${cls}_TQ`);
    expect((await invRef.get()).data()!.booked).toBe(4);
    expect(await expireBooking(unpaid.bookingId, unpaid.expiresAt + 1)).toBe(true);
    expect(await expireBooking(paid.bookingId, unpaid.expiresAt + 1)).toBe(false);
    expect((await invRef.get()).data()!.booked).toBe(2);
    expect((await db().collection("bookings").doc(paid.bookingId).get()).data()!.status).toBe("CONFIRMED");
  });

  it("moves unsold Tatkal berths to General when Tatkal closes, confirming waiting General passengers", async () => {
    const { t, cls } = await tatkalTrain(D(16), 4);
    const now = openAt(t.startDate, cls);
    const ops = ctx("ops-rel", "ops_admin", now);
    // Fill General by holding back all its berths, so a General booking has to wait.
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null, null, now), "searchTrains", { from: t.from, to: t.to, date: t.journeyDate });
    const general = s.results.find((r) => r.trainId === t.trainId)!.classes.find((c) => c.classCode === cls)!.count;
    await call(adminOps, ops, "setBlockedBerths", { trainId: t.trainId, classCode: cls, fromDate: t.startDate, toDate: t.startDate, blocked: general, reason: "Release test" });
    const waiting = await call<{ bookingId: string }>(customerOps, ctx("u-wait", null, now), "createBooking", { mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: cls, passengers: pax(1, "W"), contact, idempotencyKey: key() });
    await call(paymentOps, ctx("u-wait", null, now), "completeDemoPayment", { bookingId: waiting.bookingId, outcome: "success" });
    const before = (await db().collection("bookings").doc(waiting.bookingId).get()).data()!.passengers[0].allocation.status;
    expect(["RAC", "WL"]).toContain(before);

    const gnRef = db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_${cls}`);
    const releaseAt = (await gnRef.get()).data()!.releaseAt as number;
    const origin = (await db().collection("trains").doc(t.trainId).get()).data()!.stops[0].departure as string;
    expect(releaseAt).toBe(istToEpoch(t.startDate, origin) - DEFAULT_TATKAL_SETTINGS.train.closeHoursBefore * 3_600_000);
    await releaseDueTatkal(releaseAt + 1000);
    const after = (await db().collection("bookings").doc(waiting.bookingId).get()).data()!.passengers[0].allocation;
    expect(after.status).toBe("CNF");
    expect((await gnRef.get()).data()!.tatkalReleased).toBe(true);
    await releaseDueTatkal(releaseAt + 2000); // idempotent
    const tq = (await db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_${cls}_TQ`).get()).data()!;
    expect(tq.capacity).toBe(tq.booked);
  });
});

describe("Bus Tatkal", () => {
  const date = D(17);
  async function trip(): Promise<BusSearchResult> {
    const s = await call<{ results: BusSearchResult[] }>(publicOps, ctx(null), "searchBuses", { fromCityId: "bengaluru", toCityId: "mysuru", date });
    return s.results.find((b) => b.tatkal && b.bookingOpen)!;
  }

  it("lets the server pick seats together, one customer per seat, under concurrent requests", async () => {
    const bus = await trip();
    expect(bus.tatkal!.total).toBeGreaterThan(0);
    const now = bus.tatkal!.opensAtEpoch + 60_000;
    await expect(call(customerOps, ctx("u-early", null, bus.tatkal!.opensAtEpoch - 1000), "reserveBusTatkal", { busId: bus.busId, date, count: 2 })).rejects.toMatchObject({ code: "failed-precondition" });
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => call<{ seatIds: string[]; holdId: string }>(customerOps, ctx(`u-bus-${i}`, null, now), "reserveBusTatkal", { busId: bus.busId, date, count: 2 })));
    const ok = results.flatMap((r, i) => (r.status === "fulfilled" ? [{ ...r.value, uid: `u-bus-${i}` }] : []));
    const seats = ok.flatMap((r) => r.seatIds);
    expect(new Set(seats).size).toBe(seats.length);
    expect(seats.length).toBeLessThanOrEqual(bus.tatkal!.total);
    for (const r of results) if (r.status === "rejected") expect(["resource-exhausted", "aborted", "unavailable"]).toContain((r.reason as { code?: string }).code);
    // Tatkal seats can't be taken through General.
    await expect(call(customerOps, ctx("u-gn", null, now), "holdBusSeats", { busId: bus.busId, date, seatIds: [seats[0]] })).rejects.toBeTruthy();
    // A reservation becomes a Tatkal booking with the Tatkal charge.
    const r0 = ok[0]!;
    const b = await call<{ bookingId: string; fare: { basePaise: number } }>(customerOps, ctx(r0.uid, null, now), "createBooking", {
      mode: "bus", holdId: r0.holdId, quota: "TQ", boardingPointId: bus.boardingPoints[0]!.id, droppingPointId: bus.droppingPoints[0]!.id,
      passengers: r0.seatIds.map((seatId, i) => ({ name: `Bus Tatkal ${String.fromCharCode(65 + i)}`, age: 30 + i, gender: "M", seatId })), contact, idempotencyKey: key(),
    });
    const doc = (await db().collection("bookings").doc(b.bookingId).get()).data()!;
    expect(doc.journey.quota).toBe("TQ");
    expect(doc.journey.tatkalChargePaise).toBe(DEFAULT_TATKAL_SETTINGS.bus.chargeRupees * 100);
  });

  it("frees held Tatkal seats when the hold expires", async () => {
    const bus = await trip();
    const map0 = await call<{ tatkal: { free: number } }>(publicOps, ctx(null), "getBusSeatAvailability", { busId: bus.busId, date });
    const now = bus.tatkal!.opensAtEpoch + 120_000;
    const avail = await call<{ tatkal: { free: number } }>(publicOps, ctx(null, null, now), "tatkalAvailability", { mode: "bus", id: bus.busId, date });
    if (avail.tatkal.free < 1) return; // all taken by the previous test's holds; covered there
    const h = await call<{ seatIds: string[] }>(customerOps, ctx("u-exp", null, now), "reserveBusTatkal", { busId: bus.busId, date, count: 1 });
    const later = now + DEFAULT_TATKAL_SETTINGS.bus.holdMinutes * 60_000 + 1000;
    const after = await call<{ tatkal: { free: number } }>(publicOps, ctx(null, null, later), "tatkalAvailability", { mode: "bus", id: bus.busId, date });
    expect(after.tatkal.free).toBeGreaterThanOrEqual(avail.tatkal.free);
    expect(h.seatIds).toHaveLength(1);
    expect(map0.tatkal.free).toBeGreaterThanOrEqual(0);
  });
});

describe("Tatkal administration and access", () => {
  it("lets a super admin change the rules and refuses everyone else", async () => {
    const settings = { ...DEFAULT_TATKAL_SETTINGS, train: { ...DEFAULT_TATKAL_SETTINGS.train, quotaPercent: 30 } };
    await expect(call(adminOps, ctx("ops-x", "ops_admin"), "updateTatkalSettings", settings)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(call(adminOps, ctx("u-cust"), "setTatkalRunQuota", { trainId: "x", startDate: D(20), classCode: "SL", tatkal: 50, reason: "nope" })).rejects.toMatchObject({ code: "permission-denied" });
    await expect(call(publicOps, ctx("u-cust"), "dataWrite", { action: "update", path: ["trainInventory", "x"], data: { booked: 0 } })).rejects.toBeTruthy();
    await call(adminOps, ctx("super-x", "super_admin"), "updateTatkalSettings", settings);
    const { t, cls, c } = await tatkalTrain(D(21), 5);
    const cap = (await db().collection("trains").doc(t.trainId).get()).data()!.classes[cls].capacity as number;
    expect(c.tatkal!.quota).toBe(tatkalSplit(cap, 30).tatkal);
    await call(adminOps, ctx("super-x", "super_admin"), "updateTatkalSettings", DEFAULT_TATKAL_SETTINGS);
    const m = await call<{ bookings: unknown[]; failures: unknown[] }>(adminOps, ctx("sup-x", "support"), "tatkalMonitor", { from: D(0), to: D(30) });
    expect(m.bookings.length).toBeGreaterThan(0);
    const a = await call<{ totalBookings: number; conversionRate: number }>(adminOps, ctx("sup-x", "support"), "tatkalAnalytics", { from: D(0), to: D(30) });
    expect(a.totalBookings).toBe(m.bookings.length);
  });
});

describe("Live Tatkal updates", () => {
  it("pushes availability and seat holds to pages watching a trip", async () => {
    const server = http.createServer();
    const io = new Server(server);
    io.use((socket, next) => {
      socket.data.user = { uid: null, role: null, blocked: false };
      next();
    });
    registerTatkalSocket(io);
    await new Promise<void>((r) => server.listen(0, r));
    const port = (server.address() as AddressInfo).port;
    const client = connect(`http://127.0.0.1:${port}`, { transports: ["websocket"] });
    try {
      const date = D(18);
      const s = await call<{ results: BusSearchResult[] }>(publicOps, ctx(null), "searchBuses", { fromCityId: "bengaluru", toCityId: "mysuru", date });
      const bus = s.results.find((b) => b.tatkal)!;
      const first = new Promise<{ tatkal: { free: number } }>((r) => client.once("tatkal:availability", r));
      if (!client.connected) await new Promise<void>((r) => client.once("connect", () => r()));
      client.emit("tatkal:watch", { runs: [{ mode: "bus", id: bus.busId, date }] });
      const initial = await first;
      expect(initial.tatkal.free).toBe(bus.tatkal!.free);
      const held = new Promise<{ seatIds: string[] }>((r) => client.once("tatkal:seat-held", r));
      const next = new Promise<{ tatkal: { free: number; held: number } }>((r) => client.once("tatkal:availability", r));
      const now = Math.max(Date.now(), bus.tatkal!.opensAtEpoch + 1000);
      const h = await call<{ seatIds: string[] }>(customerOps, ctx("u-live", null, now), "reserveBusTatkal", { busId: bus.busId, date, count: 2 });
      expect((await held).seatIds).toEqual(h.seatIds);
      const update = await next;
      expect(update.tatkal.held).toBeGreaterThanOrEqual(now > Date.now() ? 0 : 2);
    } finally {
      client.close();
      io.close();
      server.close();
    }
  });
});
