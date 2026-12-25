/**
 * Integration tests against the Firestore + Auth emulators. Run with:  npm run test:emulators  (from repo root)
 * They exercise the real dispatcher (auth, roles, validation), transactions and inventory logic.
 */
process.env.GCLOUD_PROJECT ||= "demo-surya-travels";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.SEARCH_CACHE_MS = "0"; // tests check availability right after changing it
process.env.PAYMENT_MODE = "demo";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { db } from "../lib/firebase";
import { isValidPnr, suryaPnr } from "../lib/ids";
import { catalogChanged } from "../lib/catalogCache";
import { dispatch } from "../lib/dispatcher";
import type { CallContext } from "../lib/context";
import { adminOps, customerOps, paymentOps, publicOps } from "../api";
import { seedDemoCatalog } from "../admin/seed";
import { removeTestTrains } from "./cleanUp";
import { buildDemoTrains } from "../catalog/demoCatalog";
import { setDeliveryFetch } from "../notifications/delivery";
import { retryFailedEmails } from "../notifications/messages";
import { prepareDueCharts } from "../trains/waitlist";
import { cancelBookingsOnEndedTrains, expireBooking, finalizeBooking } from "../bookings/service";
import { addDays, CHART_LEAD_MS, tatkalOpensAt, todayIST, type AdminRole, type BusSearchResult, type TrainSearchResult } from "../shared";

const PROJECT = process.env.GCLOUD_PROJECT;
const DATE = addDays(todayIST(), 10);
let keySeq = 0;
const key = () => `test-key-${Date.now()}-${keySeq++}`;

function ctx(uid: string | null, role: AdminRole | null = null, extra: Partial<CallContext> = {}): CallContext {
  return { uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now: Date.now(), ...extra };
}
/** Bookings need a photo ID (tested in segments.integration.test.ts); the tests here add one unless they give their own. */
const withId = (op: string, data: unknown) => {
  const id = { idProof: { type: "PAN", last4: "234F" } };
  if (op === "createBooking") return { ...id, ...(data as object) };
  if (op === "createCounterBooking") return { ...(data as object), booking: { ...id, ...(data as { booking: object }).booking } };
  return data;
};
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown) => dispatch(ops, c, { op, data: withId(op, data) }) as Promise<T>;
const contact = { phone: "9876543210", email: "traveller@example.com" };

async function expectCode(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ code });
}

async function freshBusTrip(from = "bengaluru", to = "mysuru") {
  const s = await call<{ results: BusSearchResult[] }>(publicOps, ctx(null), "searchBuses", { fromCityId: from, toCityId: to, date: DATE });
  const bus = s.results.find((b) => b.bookingOpen)!;
  return bus;
}

async function availableSeats(busId: string, n: number, uid: string | null = null, avoidLadies = true): Promise<string[]> {
  const map = await call<{ seats: { id: string; state: string; ladies: boolean }[] }>(publicOps, ctx(uid), "getBusSeatAvailability", { busId, date: DATE });
  return map.seats.filter((s) => s.state === "AVAILABLE" && (!avoidLadies || !s.ladies)).slice(0, n).map((s) => s.id);
}

async function bookBus(uid: string, seats?: string[]) {
  const bus = await freshBusTrip();
  const seatIds = seats ?? (await availableSeats(bus.busId, 2));
  const hold = await call<{ holdId: string }>(customerOps, ctx(uid), "holdBusSeats", { busId: bus.busId, date: DATE, seatIds });
  const booking = await call<{ bookingId: string; reference: string }>(customerOps, ctx(uid), "createBooking", {
    mode: "bus",
    holdId: hold.holdId,
    boardingPointId: bus.boardingPoints[0].id,
    droppingPointId: bus.droppingPoints[0].id,
    passengers: seatIds.map((seatId, i) => ({ name: `Passenger ${String.fromCharCode(65 + i)}`, age: 30 + i, gender: "M", seatId })),
    contact,
    idempotencyKey: key(),
  });
  return { bus, seatIds, hold, booking };
}

beforeAll(async () => {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  if (!host) throw new Error("FIRESTORE_EMULATOR_HOST not set — run via `npm run test:emulators`.");
  await fetch(`http://${host}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: "DELETE" });
  await seedDemoCatalog(db());
});

describe("Scenario 2 — train search and demo booking", () => {
  it("searches demo trains, books, pays (demo) and confirms idempotently", async () => {
    const s = await call<{ results: TrainSearchResult[]; simulated: boolean }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: DATE });
    expect(s.simulated).toBe(false);
    expect(s.results.length).toBeGreaterThan(0);
    const train = s.results[0];
    expect(train.isDemo).toBe(false);
    const cls = train.classes.find((c) => c.status === "AVAILABLE" || c.status === "RAC" || c.status === "WAITLIST")!;

    const input = {
      mode: "train",
      trainId: train.trainId,
      date: DATE,
      from: train.from,
      to: train.to,
      classCode: cls.classCode,
      passengers: [{ name: "Asha Rao", age: 34, gender: "F" }, { name: "Kiran Rao", age: 4, gender: "M" }],
      contact,
      idempotencyKey: key(),
    };
    const quote = await call<{ fare: { totalPaise: number; basePaise: number } }>(customerOps, ctx("u-train"), "quoteBooking", { mode: "train", trainId: train.trainId, classCode: cls.classCode, from: train.from, to: train.to, date: DATE, passengers: input.passengers });
    const created = await call<{ bookingId: string; reference: string; fare: { totalPaise: number; basePaise: number } }>(customerOps, ctx("u-train"), "createBooking", input);
    expect(created.reference).toMatch(/^STT-/);
    expect(created.fare.totalPaise).toBe(quote.fare.totalPaise);
    expect(created.fare.basePaise).toBe(cls.farePaise); // child under 5 travels free

    const again = await call<{ bookingId: string; existing: boolean }>(customerOps, ctx("u-train"), "createBooking", input);
    expect(again).toMatchObject({ bookingId: created.bookingId, existing: true });

    const paid = await call<{ status: string }>(paymentOps, ctx("u-train"), "completeDemoPayment", { bookingId: created.bookingId, outcome: "success" });
    expect(paid.status).toBe("CONFIRMED");
    const b = (await db().collection("bookings").doc(created.bookingId).get()).data()!;
    expect(b.status).toBe("CONFIRMED");
    expect(b.paymentStatus).toBe("PAID");
    expect(b.isDemo).toBe(false);
    expect(b.payment.provider).toBe("demo"); // test payment
    expect(b.providerRef).toMatch(/^ST-/);
    expect(b.passengers[1].allocation.status).toBe("CHILD_NO_BERTH");

    const dup = await call<{ alreadyProcessed: boolean }>(paymentOps, ctx("u-train"), "completeDemoPayment", { bookingId: created.bookingId, outcome: "success" });
    expect(dup.alreadyProcessed).toBe(true);

    // Surya PNR: issued with the ticket, kept on the repeat request, and enquirable by anyone without names.
    expect(b.pnr).toMatch(/^[1-9]\d{9}$/);
    expect(isValidPnr(b.pnr)).toBe(true);
    const st = await call<Record<string, any>>(publicOps, ctx(null), "pnrStatus", { pnr: b.pnr });
    expect(st).toMatchObject({ pnr: b.pnr, trainNumber: b.journey.trainNumber, from: train.from, to: train.to, classCode: cls.classCode, status: "CONFIRMED", quota: "GN" });
    expect(st.passengers).toHaveLength(2);
    expect(st.passengers[0].currentStatus).toBe(b.passengers[0].allocation.label);
    expect(st.passengers[1].currentStatus).toBe(b.passengers[1].allocation.label);
    expect(JSON.stringify(st)).not.toMatch(/Asha|Kiran|traveller@example\.com|9876543210/);
    const lookup = await call<{ pnr: string }>(publicOps, ctx(null), "lookupBooking", { reference: created.reference, contact: contact.email });
    expect(lookup.pnr).toBe(b.pnr);
    // A mistyped PNR fails the check digit; a well-formed one nobody holds is not found.
    const typo = b.pnr.slice(0, 9) + String((Number(b.pnr[9]) + 1) % 10);
    await expectCode(call(publicOps, ctx(null), "pnrStatus", { pnr: typo }), "invalid-argument");
    let other = suryaPnr();
    while (other === b.pnr) other = suryaPnr();
    await expectCode(call(publicOps, ctx(null), "pnrStatus", { pnr: other }), "not-found");
  });

  it("rejects a booking with no passenger aged 12+", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MAS", date: DATE });
    const t = s.results[0];
    await expectCode(
      call(customerOps, ctx("u-kid"), "createBooking", { mode: "train", trainId: t.trainId, date: DATE, from: t.from, to: t.to, classCode: t.classes[0].classCode, passengers: [{ name: "Little One", age: 8, gender: "M" }], contact, idempotencyKey: key() }),
      "invalid-argument",
    );
  });
});

describe("Service start date", () => {
  it("rejects bookings before a service's first day", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: DATE });
    const t = s.results[0];
    await db().collection("trains").doc(t.trainId).update({ serviceStartDate: addDays(DATE, 1) });
    await catalogChanged("trains"); // direct write in the test; admin ops refresh the catalogue themselves
    const again = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: DATE });
    expect(again.results.some((x) => x.trainId === t.trainId)).toBe(false);
    await expectCode(
      call(customerOps, ctx("u-start"), "createBooking", { mode: "train", trainId: t.trainId, date: DATE, from: t.from, to: t.to, classCode: t.classes[0].classCode, passengers: [{ name: "Early Bird", age: 30, gender: "F" }], contact, idempotencyKey: key() }),
      "failed-precondition",
    );
    await db().collection("trains").doc(t.trainId).update({ serviceStartDate: null });
    await catalogChanged("trains");
  });

  it("starts Surya services with empty inventory (no simulated occupancy)", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "NDLS", to: "HWH", date: addDays(DATE, 3) });
    for (const t of s.results) for (const c of t.classes) expect(c.status).toBe("AVAILABLE");
  });
});

describe("Tatkal quota", () => {
  const pax = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Tatkal Rider ${String.fromCharCode(65 + i)}`, age: 30 + i, gender: "M" }));

  it("is not bookable before the Tatkal window opens", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: DATE });
    const t = s.results[0];
    const c = t.classes.find((x) => x.tatkal)!;
    expect(c.tatkal!.status).toBe("NOT_OPEN_YET");
    expect(c.tatkal!.opensAtEpoch).toBe(tatkalOpensAt(t.startDate, c.classCode));
    await expectCode(
      call(customerOps, ctx("u-tq"), "createBooking", { mode: "train", trainId: t.trainId, date: DATE, from: t.from, to: t.to, classCode: c.classCode, quota: "TQ", passengers: pax(1), contact, idempotencyKey: key() }),
      "failed-precondition",
    );
  });

  it("books Tatkal once open, charges the Tatkal fare and refuses refunds on confirmed tickets", async () => {
    const probe = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MAS", date: DATE });
    const t0 = probe.results.find((t) => t.classes.some((c) => c.tatkal))!;
    const cls0 = t0.classes.find((c) => c.tatkal)!.classCode;
    const now = tatkalOpensAt(t0.startDate, cls0) + 5 * 60000; // five minutes after opening
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null, null, { now }), "searchTrains", { from: "SBC", to: "MAS", date: DATE });
    const t = s.results.find((x) => x.trainId === t0.trainId)!;
    const c = t.classes.find((x) => x.classCode === cls0)!;
    expect(["AVAILABLE", "WAITLIST"]).toContain(c.tatkal!.status);
    expect(c.tatkal!.farePaise).toBe(c.farePaise + c.tatkal!.tatkalChargePaise);
    expect(c.tatkal!.tatkalChargePaise).toBeGreaterThan(0);

    const u = ctx("u-tq2", null, { now });
    await expectCode(call(customerOps, u, "createBooking", { mode: "train", trainId: t.trainId, date: DATE, from: t.from, to: t.to, classCode: cls0, quota: "TQ", passengers: pax(5), contact, idempotencyKey: key() }), "invalid-argument");

    const created = await call<{ bookingId: string; fare: { basePaise: number } }>(customerOps, u, "createBooking", { mode: "train", trainId: t.trainId, date: DATE, from: t.from, to: t.to, classCode: cls0, quota: "TQ", passengers: pax(2), contact, idempotencyKey: key() });
    expect(created.fare.basePaise).toBe(c.tatkal!.farePaise * 2);
    await call(paymentOps, u, "completeDemoPayment", { bookingId: created.bookingId, outcome: "success" });
    const b = (await db().collection("bookings").doc(created.bookingId).get()).data()!;
    expect(b.journey.quota).toBe("TQ");
    const inv = await db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_${cls0}_TQ`).get();
    expect(inv.exists).toBe(true);
    if (b.passengers.some((p: { allocation: { status: string } }) => p.allocation.status === "CNF")) {
      const q = await call<{ refundPaise: number; reason?: string }>(customerOps, u, "quoteCancellation", { bookingId: created.bookingId });
      expect(q.refundPaise).toBe(0);
      expect(q.reason).toMatch(/Tatkal/);
    }
  });

  it("rejects Tatkal in First AC", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MAS", date: DATE });
    const t = s.results.find((x) => x.classes.some((c) => c.classCode === "1A"))!;
    expect(t.classes.find((c) => c.classCode === "1A")!.tatkal).toBeUndefined();
    const now = tatkalOpensAt(t.startDate, "2A") + 60000;
    await expectCode(
      call(customerOps, ctx("u-tq3", null, { now }), "createBooking", { mode: "train", trainId: t.trainId, date: DATE, from: t.from, to: t.to, classCode: "1A", quota: "TQ", passengers: pax(1), contact, idempotencyKey: key() }),
      "invalid-argument",
    );
  });
});

describe("Scenario 1 — bus seat booking with demo payment", () => {
  it("holds seats, books, handles a failed then successful payment and confirms", async () => {
    const { booking, seatIds, bus } = await bookBus("u-bus");
    expect(booking.reference).toMatch(/^STB-/);
    const failed = await call<{ paymentStatus: string }>(paymentOps, ctx("u-bus"), "completeDemoPayment", { bookingId: booking.bookingId, outcome: "failure" });
    expect(failed.paymentStatus).toBe("FAILED");
    const ok = await call<{ status: string }>(paymentOps, ctx("u-bus"), "completeDemoPayment", { bookingId: booking.bookingId, outcome: "success" });
    expect(ok.status).toBe("CONFIRMED");
    const map = await call<{ seats: { id: string; state: string }[] }>(publicOps, ctx(null), "getBusSeatAvailability", { busId: bus.busId, date: DATE });
    for (const id of seatIds) expect(map.seats.find((s) => s.id === id)!.state).toBe("BOOKED");
  });

  it("enforces ladies-reserved seats server-side", async () => {
    const bus = await freshBusTrip();
    const map = await call<{ seats: { id: string; state: string; ladies: boolean }[] }>(publicOps, ctx(null), "getBusSeatAvailability", { busId: bus.busId, date: DATE });
    const ladies = map.seats.find((s) => s.ladies && s.state === "AVAILABLE")!;
    const hold = await call<{ holdId: string }>(customerOps, ctx("u-lady"), "holdBusSeats", { busId: bus.busId, date: DATE, seatIds: [ladies.id] });
    await expectCode(
      call(customerOps, ctx("u-lady"), "createBooking", { mode: "bus", holdId: hold.holdId, boardingPointId: bus.boardingPoints[0].id, droppingPointId: bus.droppingPoints[0].id, passengers: [{ name: "Ramesh K", age: 40, gender: "M", seatId: ladies.id }], contact, idempotencyKey: key() }),
      "invalid-argument",
    );
    await call(customerOps, ctx("u-lady"), "releaseSeatHold", { holdId: hold.holdId });
  });
});

describe("Scenario 5 — concurrent seat reservation", () => {
  it("only one of many simultaneous customers obtains the same seat", async () => {
    const bus = await freshBusTrip("bengaluru", "chennai");
    const [seat] = await availableSeats(bus.busId, 1);
    const users = Array.from({ length: 8 }, (_, i) => `racer-${i}`);
    const results = await Promise.allSettled(users.map((u) => call(customerOps, ctx(u), "holdBusSeats", { busId: bus.busId, date: DATE, seatIds: [seat] })));
    const wins = results.filter((r) => r.status === "fulfilled");
    expect(wins).toHaveLength(1);
    for (const r of results.filter((x) => x.status === "rejected")) expect((r as PromiseRejectedResult).reason.code).toBe("aborted");
  });

  it("releases a hold after expiry so another customer can take the seat", async () => {
    const bus = await freshBusTrip("bengaluru", "chennai");
    const [seat] = await availableSeats(bus.busId, 1);
    await call(customerOps, ctx("early"), "holdBusSeats", { busId: bus.busId, date: DATE, seatIds: [seat] });
    await expectCode(call(customerOps, ctx("late"), "holdBusSeats", { busId: bus.busId, date: DATE, seatIds: [seat] }), "aborted");
    const later = ctx("late", null, { now: Date.now() + 11 * 60000 });
    const res = await call<{ holdId: string }>(customerOps, later, "holdBusSeats", { busId: bus.busId, date: DATE, seatIds: [seat] });
    expect(res.holdId).toBeTruthy();
  });
});

describe("Expiry and coupons", () => {
  it("expires unpaid bookings, releases seats and the coupon reservation", async () => {
    const before = (await db().collection("coupons").doc("WELCOME10").get()).data()!.usedCount;
    const bus = await freshBusTrip("bengaluru", "hyderabad");
    const seatIds = await availableSeats(bus.busId, 2);
    const hold = await call<{ holdId: string }>(customerOps, ctx("u-exp"), "holdBusSeats", { busId: bus.busId, date: DATE, seatIds });
    const b = await call<{ bookingId: string; fare: { discountPaise: number } }>(customerOps, ctx("u-exp"), "createBooking", {
      mode: "bus", holdId: hold.holdId, boardingPointId: bus.boardingPoints[0].id, droppingPointId: bus.droppingPoints[0].id,
      passengers: seatIds.map((seatId) => ({ name: "Exp Tester", age: 30, gender: "M", seatId })), contact, couponCode: "WELCOME10", idempotencyKey: key(),
    });
    expect(b.fare.discountPaise).toBeGreaterThan(0);
    expect((await db().collection("coupons").doc("WELCOME10").get()).data()!.usedCount).toBe(before + 1);
    // Per-user limit is enforced while the reservation is live.
    const q = await call<{ coupon: { ok: boolean } }>(customerOps, ctx("u-exp"), "quoteBooking", { mode: "bus", busId: bus.busId, seatIds, couponCode: "WELCOME10" });
    expect(q.coupon.ok).toBe(false);

    expect(await expireBooking(b.bookingId, Date.now() + 60 * 60000)).toBe(true);
    const doc = (await db().collection("bookings").doc(b.bookingId).get()).data()!;
    expect(doc.status).toBe("EXPIRED");
    expect((await db().collection("coupons").doc("WELCOME10").get()).data()!.usedCount).toBe(before);
    await expectCode(call(paymentOps, ctx("u-exp"), "completeDemoPayment", { bookingId: b.bookingId, outcome: "success" }), "failed-precondition");
    const free = await availableSeats(bus.busId, 50);
    for (const s of seatIds) expect(free).toContain(s);
  });

  it("finalising the same payment twice is a no-op", async () => {
    const { booking } = await bookBus("u-idem");
    const b = (await db().collection("bookings").doc(booking.bookingId).get()).data()!;
    const pay = { provider: "demo" as const, orderId: null, paymentId: "DEMO-PAY-FIXED-1", amountPaise: b.fare.totalPaise };
    expect((await finalizeBooking(booking.bookingId, pay)).status).toBe("CONFIRMED");
    expect((await finalizeBooking(booking.bookingId, pay)).alreadyProcessed).toBe(true);
    const payments = await db().collection("payments").where("bookingId", "==", booking.bookingId).get();
    expect(payments.size).toBe(1);
  });

  it("rejects a payment whose amount does not match the server total", async () => {
    const { booking } = await bookBus("u-mismatch");
    const r = await finalizeBooking(booking.bookingId, { provider: "demo", orderId: null, paymentId: "DEMO-PAY-WRONG", amountPaise: 100 });
    expect(r.status).toBe("FAILED");
    const refunds = await db().collection("refunds").where("bookingId", "==", booking.bookingId).get();
    expect(refunds.docs[0].data().reason).toBe("AMOUNT_MISMATCH");
  });
});

describe("Security — authentication, authorization and IDOR", () => {
  it("requires sign-in for customer and payment operations", async () => {
    await expectCode(call(customerOps, ctx(null), "holdBusSeats", { busId: "x", date: DATE, seatIds: ["1"] }), "unauthenticated");
    await expectCode(call(paymentOps, ctx(null), "createPaymentOrder", { bookingId: "abc" }), "unauthenticated");
  });

  it("blocks customers and support agents from privileged admin operations", async () => {
    await expectCode(call(adminOps, ctx("cust"), "getAdminAnalytics", {}), "permission-denied");
    await expectCode(call(adminOps, ctx("agent", "support"), "upsertCoupon", { code: "HACK", description: "x".repeat(5), type: "FLAT", value: 999, modes: ["bus"], validFrom: DATE, validTo: DATE }), "permission-denied");
    await expectCode(call(adminOps, ctx("ops", "ops_admin"), "setUserRole", { uid: "cust", role: "super_admin" }), "permission-denied");
    await expectCode(call(adminOps, ctx("ops", "ops_admin"), "seedDemoCatalog", { confirm: "LOAD_TIMETABLE" }), "permission-denied");
  });

  it("blocked customers cannot transact", async () => {
    await expectCode(call(customerOps, ctx("bad", null, { blocked: true }), "holdBusSeats", { busId: "x", date: DATE, seatIds: ["1"] }), "permission-denied");
  });

  it("customers cannot read, pay for or cancel another customer's booking", async () => {
    const { booking } = await bookBus("owner-a");
    await expectCode(call(customerOps, ctx("intruder-b"), "quoteCancellation", { bookingId: booking.bookingId }), "not-found");
    await expectCode(call(customerOps, ctx("intruder-b"), "cancelBooking", { bookingId: booking.bookingId, reason: "not mine" }), "not-found");
    await expectCode(call(paymentOps, ctx("intruder-b"), "createPaymentOrder", { bookingId: booking.bookingId }), "not-found");
    await expectCode(call(paymentOps, ctx("intruder-b"), "completeDemoPayment", { bookingId: booking.bookingId, outcome: "success" }), "not-found");
  });

  it("customers cannot reuse another customer's seat hold", async () => {
    const bus = await freshBusTrip("bengaluru", "kochi");
    const seatIds = await availableSeats(bus.busId, 1);
    const hold = await call<{ holdId: string }>(customerOps, ctx("holder"), "holdBusSeats", { busId: bus.busId, date: DATE, seatIds });
    await expectCode(
      call(customerOps, ctx("thief"), "createBooking", { mode: "bus", holdId: hold.holdId, boardingPointId: bus.boardingPoints[0].id, droppingPointId: bus.droppingPoints[0].id, passengers: [{ name: "Thief", age: 30, gender: "M", seatId: seatIds[0] }], contact, idempotencyKey: key() }),
      "permission-denied",
    );
  });

  it("rejects unknown operations and malformed input", async () => {
    await expectCode(call(publicOps, ctx(null), "deleteEverything", {}), "not-found");
    await expect(call(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "SBC", date: DATE })).rejects.toBeTruthy();
    await expect(call(publicOps, ctx(null), "searchBuses", { fromCityId: "atlantis", toCityId: "mysuru", date: DATE })).rejects.toBeTruthy();
  });

  it("public booking lookup requires the matching contact and hides passenger names", async () => {
    const { booking } = await bookBus("u-lookup");
    await expectCode(call(publicOps, ctx(null), "lookupBooking", { reference: booking.reference, contact: "someone@else.com" }), "not-found");
    const r = await call<Record<string, unknown>>(publicOps, ctx(null), "lookupBooking", { reference: booking.reference, contact: contact.email });
    expect(JSON.stringify(r)).not.toContain("Passenger A");
    await expectCode(call(publicOps, ctx(null), "pnrStatus", { pnr: "0123456789" }), "invalid-argument");
  });
});

describe("Scenario 4 — cancellation and refund workflow", () => {
  it("customer cancels, seats are released, admin progresses the (simulated) refund", async () => {
    const { booking, seatIds, bus } = await bookBus("u-cancel");
    await call(paymentOps, ctx("u-cancel"), "completeDemoPayment", { bookingId: booking.bookingId, outcome: "success" });
    const q = await call<{ allowed: boolean; refundPaise: number }>(customerOps, ctx("u-cancel"), "quoteCancellation", { bookingId: booking.bookingId });
    expect(q.allowed).toBe(true);
    expect(q.refundPaise).toBeGreaterThan(0);
    const c = await call<{ refundId: string; refundPaise: number }>(customerOps, ctx("u-cancel"), "cancelBooking", { bookingId: booking.bookingId, reason: "Change of plans" });
    expect(c.refundPaise).toBe(q.refundPaise);
    const free = await availableSeats(bus.busId, 60);
    for (const s of seatIds) expect(free).toContain(s);

    await expectCode(call(adminOps, ctx("agent", "support"), "updateRefund", { refundId: c.refundId, action: "mark_successful" }), "permission-denied");
    await call(adminOps, ctx("ops", "ops_admin"), "updateRefund", { refundId: c.refundId, action: "initiate" });
    expect((await db().collection("refunds").doc(c.refundId).get()).data()!.status).toBe("PROCESSING");
    await call(adminOps, ctx("ops", "ops_admin"), "updateRefund", { refundId: c.refundId, action: "mark_successful", note: "Simulated" });
    const b = (await db().collection("bookings").doc(booking.bookingId).get()).data()!;
    expect(b.status).toBe("CANCELLED");
    expect(b.refund.status).toBe("SUCCESSFUL");
    expect(b.paymentStatus).toBe("PARTIALLY_REFUNDED");
    const audit = await db().collection("adminAuditLogs").where("entityId", "==", c.refundId).get();
    expect(audit.size).toBeGreaterThanOrEqual(2);
    const cancelAudit = await db().collection("cancellationAudit").where("bookingId", "==", booking.bookingId).get();
    expect(cancelAudit.size).toBe(1);
  });

  it("admin (ops) can cancel any booking; it is audit-logged", async () => {
    const { booking } = await bookBus("u-admin-cancel");
    await call(paymentOps, ctx("u-admin-cancel"), "completeDemoPayment", { bookingId: booking.bookingId, outcome: "success" });
    await call(adminOps, ctx("ops2", "ops_admin"), "adminCancelBooking", { bookingId: booking.bookingId, reason: "Operator cancelled trip" });
    const audit = await db().collection("adminAuditLogs").where("entityId", "==", booking.bookingId).get();
    expect(audit.docs[0].data().action).toBe("booking.cancel");
  });
});

describe("Scenario 3 — admin adds a bus and it appears in search", () => {
  it("operator → route → bus → schedule → customer search", async () => {
    const ops = ctx("ops-admin", "ops_admin");
    const { id: operatorId } = await call<{ id: string }>(adminOps, ops, "upsertOperator", { name: "Test Highway Lines" });
    await call(adminOps, ops, "upsertRoute", { mode: "bus", name: "Mysuru – Mangaluru", source: "mysuru", destination: "mangaluru", stops: ["mysuru", "mangaluru"], distanceKm: 250, durationMin: 330 });
    const { id: busId } = await call<{ id: string }>(adminOps, ops, "upsertBus", {
      operatorId, fleetNo: "KA-09-T-0001", name: "Test Highway AC Sleeper", acType: "AC", seatType: "SLEEPER", layoutKey: "2x1-sleeper-36",
      fromCityId: "mysuru", toCityId: "mangaluru", departureTime: "22:00", durationMin: 330,
      boardingPoints: [{ id: "B1", name: "Mysuru Bus Stand", time: "22:00", dayOffset: 0 }], droppingPoints: [{ id: "D1", name: "Pumpwell", time: "03:30", dayOffset: 1 }],
      amenities: ["Blanket"], runningDays: [0, 1, 2, 3, 4, 5, 6], fares: { sleeper: 900, upper: 850 }, ladiesSeats: ["L1"],
    });
    await call(adminOps, ops, "manageSchedule", { mode: "bus", entityId: busId, date: DATE, bookingOpen: true });
    const s = await call<{ results: BusSearchResult[] }>(publicOps, ctx(null), "searchBuses", { fromCityId: "mysuru", toCityId: "mangaluru", date: DATE });
    const found = s.results.find((b) => b.busId === busId)!;
    expect(found).toBeTruthy();
    expect(found.isDemo).toBe(false);
    expect(found.totalSeats).toBe(36);

    await call(adminOps, ops, "manageSchedule", { mode: "bus", entityId: busId, date: DATE, bookingOpen: false });
    const closed = await call<{ results: BusSearchResult[] }>(publicOps, ctx(null), "searchBuses", { fromCityId: "mysuru", toCityId: "mangaluru", date: DATE });
    expect(closed.results.find((b) => b.busId === busId)!.bookingOpen).toBe(false);
    await expectCode(call(customerOps, ctx("u-closed"), "holdBusSeats", { busId, date: DATE, seatIds: ["L2"] }), "failed-precondition");

    const logs = await db().collection("adminAuditLogs").where("entityId", "==", busId).get();
    expect(logs.size).toBeGreaterThanOrEqual(1);
  });

  it("admin can add a train and see it in search", async () => {
    const ops = ctx("ops-admin", "ops_admin");
    await call(adminOps, ops, "upsertTrain", {
      number: "12345", name: "Test Coastal Express", type: "Express", runningDays: [0, 1, 2, 3, 4, 5, 6],
      stops: [
        { code: "MAQ", arrival: null, departure: "06:00", dayOffset: 0, distanceKm: 0 },
        { code: "UBL", arrival: "14:00", departure: null, dayOffset: 0, distanceKm: 400 },
      ],
      classes: { CC: { fareRupees: 600, capacity: 50 } },
    });
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "MAQ", to: "UBL", date: DATE });
    expect(s.results.some((t) => t.number === "12345" && !t.isDemo)).toBe(true);
    await expectCode(call(adminOps, ops, "upsertTrain", { number: "12345", name: "Dup", type: "Express", runningDays: [1], stops: [{ code: "SBC", arrival: null, departure: "06:00", dayOffset: 0, distanceKm: 0 }, { code: "MYS", arrival: "08:00", departure: null, dayOffset: 0, distanceKm: 138 }], classes: { CC: { fareRupees: 300, capacity: 50 } }, id: "other-id" }), "already-exists");
  });
});

describe("Rate limiting", () => {
  it("throttles excessive requests", async () => {
    process.env.DISABLE_RATE_LIMIT = "false";
    const c = ctx(null, null, { ip: "10.9.8.7" });
    const attempts = Array.from({ length: 12 }, () => call(publicOps, c, "lookupBooking", { reference: "STB-NOPE1234", contact: "a@b.com" }).catch((e) => e.code));
    const codes = await Promise.all(attempts);
    process.env.DISABLE_RATE_LIMIT = "true";
    expect(codes.filter((x) => x === "resource-exhausted").length).toBeGreaterThan(0);
  });
});

describe("RAC and waiting list move up on cancellation", () => {
  it("gives a cancelled berth to RAC, moves WL to RAC, and renumbers", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "KAWR", date: addDays(DATE, 3) });
    const t = s.results.find((r) => r.classes.some((c) => c.classCode === "SL"))!;
    // A one-berth SL coach for this run: 1 berth, 2 RAC places, then the waiting list.
    await db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_SL`).set({ trainId: t.trainId, startDate: t.startDate, classCode: "SL", quota: "GN", capacity: 1, booked: 0, rac: 0, wl: 0, nextBerthSeq: 0 });
    const book = async (uid: string, n: number) => {
      const created = await call<{ bookingId: string }>(customerOps, ctx(uid), "createBooking", {
        mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: "SL",
        passengers: Array.from({ length: n }, (_, i) => ({ name: `Traveller ${"ABCD"[i]} ${uid.slice(2).toUpperCase()}`, age: 30 + i, gender: "M" })),
        contact, idempotencyKey: key(),
      });
      await call(paymentOps, ctx(uid), "completeDemoPayment", { bookingId: created.bookingId, outcome: "success" });
      return created.bookingId;
    };
    const labels = async (id: string) => ((await db().collection("bookings").doc(id).get()).data()!.passengers as { allocation: { label: string; bookingLabel?: string } }[]).map((p) => p.allocation);
    const a = await book("u-a", 1);
    const b = await book("u-b", 1);
    const c = await book("u-c", 1);
    const d = await book("u-d", 2);
    expect((await labels(a))[0].label).toMatch(/^CNF/);
    expect((await labels(b))[0].label).toBe("RAC 1");
    expect((await labels(c))[0].label).toBe("RAC 2");
    expect((await labels(d)).map((x) => x.label)).toEqual(["WL 1", "WL 2"]);
    const berth = (await labels(a))[0].label;

    await call(customerOps, ctx("u-a"), "cancelBooking", { bookingId: a, reason: "Plans changed" });
    expect((await labels(b))[0]).toMatchObject({ label: berth, bookingLabel: "RAC 1" });
    expect((await labels(c))[0].label).toBe("RAC 1");
    expect((await labels(d)).map((x) => x.label)).toEqual(["RAC 2", "WL 1"]);
    const inv = (await db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_SL`).get()).data()!;
    expect(inv).toMatchObject({ booked: 1, rac: 2, wl: 1 });
    expect((await db().collection("bookings").doc(b).get()).data()!.waitKey).toBeNull();
    const notes = await db().collection("users").doc("u-b").collection("notifications").where("type", "==", "BOOKING_STATUS").get();
    expect(notes.size).toBe(1);
  });
});

describe("Admin passenger chart", () => {
  it("lists CNF/RAC/WL passengers and lets ops admins rename, move and swap berths", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "KAWR", date: addDays(DATE, 5) });
    const t = s.results.find((r) => r.classes.some((c) => c.classCode === "SL"))!;
    await db().collection("trainInventory").doc(`${t.trainId}_${t.startDate}_SL`).set({ trainId: t.trainId, startDate: t.startDate, classCode: "SL", quota: "GN", capacity: 3, booked: 0, rac: 0, wl: 0, nextBerthSeq: 0 });
    const book = async (uid: string, n: number) => {
      const created = await call<{ bookingId: string }>(customerOps, ctx(uid), "createBooking", {
        mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: "SL",
        passengers: Array.from({ length: n }, (_, i) => ({ name: `Rider ${"ABCD"[i]} ${uid.slice(2).toUpperCase()}`, age: 30 + i, gender: "F" })),
        contact, idempotencyKey: key(),
      });
      await call(paymentOps, ctx(uid), "completeDemoPayment", { bookingId: created.bookingId, outcome: "success" });
      return created.bookingId;
    };
    const e = await book("u-e", 1);
    const f = await book("u-f", 2);
    const g = await book("u-g", 1); // RAC 1
    const ops = ctx("ops", "ops_admin");
    const chart = await call<{ passengers: { bookingId: string; allocation: { status: string; label: string } }[]; inventory: { booked: number; rac: number }[] }>(adminOps, ops, "getTrainChart", { trainNumber: t.number, startDate: t.startDate });
    expect(chart.passengers.map((p) => p.allocation.status).sort()).toEqual(["CNF", "CNF", "CNF", "RAC"]);
    expect(chart.inventory[0]).toMatchObject({ booked: 3, rac: 1 });

    // Support staff can view but not edit.
    await expectCode(call(adminOps, ctx("sup", "support"), "updateTrainPassenger", { bookingId: f, index: 0, name: "Someone Else", reason: "test" }), "permission-denied");

    const pax = async (id: string) => (await db().collection("bookings").doc(id).get()).data()!.passengers as { name: string; allocation: { coach: string; berth: number; label: string } }[];
    await call(adminOps, ops, "updateTrainPassenger", { bookingId: f, index: 0, name: "Rider Corrected", reason: "Spelling" });
    expect((await pax(f))[0].name).toBe("Rider Corrected");

    // Swap the two passengers of booking f.
    const [f0, f1] = (await pax(f)).map((p) => p.allocation);
    await call(adminOps, ops, "updateTrainPassenger", { bookingId: f, index: 0, berth: { coach: f1.coach, berth: f1.berth }, reason: "Family together" });
    const swapped = await pax(f);
    expect(swapped[0].allocation.berth).toBe(f1.berth);
    expect(swapped[1].allocation.berth).toBe(f0.berth);

    // Swap across bookings.
    const e0 = (await pax(e))[0].allocation;
    await call(adminOps, ops, "updateTrainPassenger", { bookingId: f, index: 0, berth: { coach: e0.coach, berth: e0.berth }, reason: "Lower berth for senior" });
    expect((await pax(e))[0].allocation.berth).toBe(f1.berth);

    // A berth nobody holds and nobody released cannot be taken.
    await expectCode(call(adminOps, ops, "updateTrainPassenger", { bookingId: f, index: 0, berth: { coach: "S1", berth: 70 }, reason: "test" }), "failed-precondition");
    expect((await pax(g))[0].allocation.label).toBe("RAC 1");
  });
});

describe("UPI payments awaiting admin approval", () => {
  it("holds the booking past the payment window until an admin approves it", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: addDays(DATE, 2) });
    const t = s.results[0];
    const cls = t.classes.find((c) => c.status === "AVAILABLE")!;
    const created = await call<{ bookingId: string; expiresAt: number }>(customerOps, ctx("u-upi"), "createBooking", {
      mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: cls.classCode,
      passengers: [{ name: "Upi Payer", age: 40, gender: "M" }], contact, idempotencyKey: key(),
    });
    const utr = String(Date.now()).slice(-12).padStart(12, "4");
    await call(paymentOps, ctx("u-upi"), "submitUpiPayment", { bookingId: created.bookingId, utr });
    // The 15-minute window passes: the booking must not be released.
    expect(await expireBooking(created.bookingId, created.expiresAt + 60_000)).toBe(false);
    const ops = ctx("ops", "ops_admin");
    await expectCode(call(adminOps, ctx("sup", "support"), "reviewUpiPayment", { bookingId: created.bookingId, decision: "approve" }), "permission-denied");
    const r = await call<{ status: string }>(adminOps, ops, "reviewUpiPayment", { bookingId: created.bookingId, decision: "approve" });
    expect(r.status).toBe("CONFIRMED");
    const b = (await db().collection("bookings").doc(created.bookingId).get()).data()!;
    expect(b).toMatchObject({ status: "CONFIRMED", paymentStatus: "PAID" });
    expect(b.passengers[0].allocation.status).toBe("CNF");
  });
});

describe("Blocked berths and counter bookings", () => {
  it("holds berths back from online sale, sells them at the counter, and releases them to RAC first", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "KAWR", date: addDays(DATE, 7) });
    const t = s.results.find((r) => r.classes.some((c) => c.classCode === "SL"))!;
    const invId = `${t.trainId}_${t.startDate}_SL`;
    await db().collection("trainInventory").doc(invId).set({ trainId: t.trainId, startDate: t.startDate, classCode: "SL", quota: "GN", capacity: 3, booked: 0, rac: 0, wl: 0, nextBerthSeq: 0 });
    const ops = ctx("ops-c", "ops_admin");

    const r = await call<{ results: { blocked: number }[] }>(adminOps, ops, "setBlockedBerths", { trainId: t.trainId, classCode: "SL", fromDate: t.startDate, toDate: t.startDate, blocked: 2, reason: "Counter quota" });
    expect(r.results[0].blocked).toBe(2);
    const after = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "KAWR", date: addDays(DATE, 7) });
    expect(after.results.find((x) => x.trainId === t.trainId)!.classes.find((c) => c.classCode === "SL")).toMatchObject({ status: "AVAILABLE", count: 1 });

    // Online: one berth left, then RAC.
    const online = async (uid: string) => {
      const c = await call<{ bookingId: string }>(customerOps, ctx(uid), "createBooking", {
        mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: "SL",
        passengers: [{ name: `Online ${uid.slice(2).toUpperCase()}`, age: 33, gender: "M" }], contact, idempotencyKey: key(),
      });
      await call(paymentOps, ctx(uid), "completeDemoPayment", { bookingId: c.bookingId, outcome: "success" });
      return c.bookingId;
    };
    await online("u-on");
    const racBooking = await online("u-rac");
    const label = async (id: string) => (await db().collection("bookings").doc(id).get()).data()!.passengers[0].allocation.label as string;
    expect(await label(racBooking)).toBe("RAC 1");

    // Counter sale from the blocked berths: confirmed, no convenience fee, paid.
    const quote = await call<{ fare: { convenienceFeePaise: number; totalPaise: number } }>(adminOps, ops, "counterQuote", { trainId: t.trainId, classCode: "SL", from: t.from, to: t.to, date: t.journeyDate, passengers: [{ age: 50 }] });
    expect(quote.fare.convenienceFeePaise).toBe(0);
    await expectCode(call(adminOps, ctx("sup", "support"), "createCounterBooking", { booking: { mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: "SL", passengers: [{ name: "Walk In", age: 50, gender: "F" }], contact, idempotencyKey: key() }, method: "CASH" }), "permission-denied");
    const counter = await call<{ bookingId: string; reference: string; fare: { totalPaise: number }; passengers: { allocation: { label: string } }[] }>(adminOps, ops, "createCounterBooking", {
      booking: { mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: "SL", passengers: [{ name: "Walk In", age: 50, gender: "F" }], contact: { phone: "9876501234", email: "walkin@example.com" }, idempotencyKey: key() },
      method: "CASH",
      useBlocked: true,
    });
    expect(counter.passengers[0].allocation.label).toMatch(/^CNF/);
    expect(counter.fare.totalPaise).toBe(quote.fare.totalPaise);
    const cb = (await db().collection("bookings").doc(counter.bookingId).get()).data()!;
    expect(cb).toMatchObject({ status: "CONFIRMED", paymentStatus: "PAID", channel: "COUNTER" });
    let inv = (await db().collection("trainInventory").doc(invId).get()).data()!;
    expect(inv).toMatchObject({ booked: 2, blocked: 1, rac: 1 });
    const lookup = await call<{ status: string }>(publicOps, ctx(null), "lookupBooking", { reference: counter.reference, contact: "9876501234" });
    expect(lookup.status).toBe("CONFIRMED");

    // Releasing the last blocked berth confirms the RAC passenger.
    await call(adminOps, ops, "setBlockedBerths", { trainId: t.trainId, classCode: "SL", fromDate: t.startDate, toDate: t.startDate, blocked: 0, reason: "Release counter quota" });
    expect(await label(racBooking)).toMatch(/^CNF/);
    inv = (await db().collection("trainInventory").doc(invId).get()).data()!;
    expect(inv).toMatchObject({ booked: 3, blocked: 0, rac: 0 });
  });
});

describe("Loading the timetable again", () => {
  // Loading it also starts the timetable on real distances (realTimetable.integration.test.ts); the tests below are
  // about the timetable before that.
  let edited: { restore: () => Promise<unknown> } | null = null;
  afterAll(async () => {
    await edited?.restore(); // the other test files use this train too
    const { setRealFromCache } = await import("../lib/timetable");
    const { invalidateCaches } = await import("../lib/catalogCache");
    await db().collection("appSettings").doc("timetable").delete();
    setRealFromCache(null);
    invalidateCaches();
  });
  it("refreshes untouched trains and replaces placeholder content without failing", async () => {
    const trains = await db().collection("trains").where("provider", "==", "surya").limit(3).get();
    const [a, b] = trains.docs;
    await a.ref.update({ stops: a.data().stops.slice(0, 2) }); // stale timetable
    edited = { restore: () => b.ref.set(b.data()) };
    await b.ref.update({ stops: b.data().stops.slice(0, 2), updatedBy: "admin-1" }); // edited by an admin: kept
    await db().collection("appSettings").doc("public").set({ contact: { email: "To be configured by admin", phone: "" }, policies: { terms: "These terms are a placeholder" } }, { merge: true });
    await db().collection("faqs").doc("default-6").set({ answer: "Payments are in test mode" }, { merge: true });
    const r = await call<{ inserted: Record<string, number> }>(adminOps, ctx("root", "super_admin"), "seedDemoCatalog", { confirm: "LOAD_TIMETABLE" });
    expect(r.inserted.trainsUpdated).toBeGreaterThanOrEqual(1);
    expect((await a.ref.get()).data()!.stops.length).toBeGreaterThan(2);
    expect((await b.ref.get()).data()!.stops.length).toBe(2);
    const pub = (await db().collection("appSettings").doc("public").get()).data()!;
    expect(pub.contact.email).toBe("suryatravels26@gmail.com");
  });
});

describe("Ticket and chart emails", () => {
  it("emails the e-ticket PDF on booking, then the final status and the operations chart when the chart is prepared", async () => {
    const sent: { to: string; subject: string; files: string[]; pdf: boolean }[] = [];
    setDeliveryFetch(async (_url, init) => {
      const m = JSON.parse(init.body) as { to: { email: string }[]; subject: string; attachment?: { name: string; content: string }[] };
      sent.push({ to: m.to[0]!.email, subject: m.subject, files: (m.attachment ?? []).map((a) => a.name), pdf: (m.attachment ?? []).some((a) => a.content.startsWith("JVBERi0")) });
      return { ok: true, status: 201, text: async () => "{}" };
    });
    Object.assign(process.env, { EMAIL_PROVIDER: "brevo", EMAIL_FROM: "Surya Travels <tickets@example.com>", BREVO_API_KEY: "k", CHART_EMAIL_TO: "ops@example.com" });
    try {
      const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: addDays(DATE, 9) });
      const t = s.results[0]!;
      const c = await call<{ bookingId: string; reference: string }>(customerOps, ctx("u-mail"), "createBooking", {
        mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: t.classes[0]!.classCode,
        passengers: [{ name: "Mail Rider", age: 40, gender: "F" }], contact: { phone: "9876512345", email: "rider@example.com" }, idempotencyKey: key(),
      });
      await call(paymentOps, ctx("u-mail"), "completeDemoPayment", { bookingId: c.bookingId, outcome: "success" });
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({ to: "rider@example.com", pdf: true, files: [`SuryaTravels-${c.reference}.pdf`] });
      const ref = db().collection("bookings").doc(c.bookingId);
      const b = (await ref.get()).data()!;
      expect(b.chartAt).toBe(b.journey.departureEpoch - 4 * 3600_000);
      expect(b.delivery.ticket).toMatchObject({ email: "SENT", attempts: 0 });

      await prepareDueCharts(b.chartAt + 1000);
      // Other tests' bookings are charted in the same sweep; look at this booking's messages only.
      const mine = () => sent.slice(1).filter((m) => m.subject.includes(c.reference) || (m.to === "ops@example.com" && m.subject.includes(`${t.number} `) && m.files.some((f) => f.includes(t.startDate))));
      const chart = mine();
      expect(chart.map((m) => m.to).sort()).toEqual(["ops@example.com", "rider@example.com"]);
      expect(chart.find((m) => m.to === "rider@example.com")).toMatchObject({ pdf: true });
      expect(chart.find((m) => m.to === "ops@example.com")!.files).toEqual([`Chart-${t.number}-${t.startDate}.pdf`, `Chart-${t.number}-${t.startDate}.csv`]);
      expect((await ref.get()).data()).toMatchObject({ chartPrepared: true, chartAt: null });
      await prepareDueCharts(b.chartAt + 2000); // nothing is sent twice
      expect(mine()).toHaveLength(2);
    } finally {
      setDeliveryFetch(null);
      for (const k of ["EMAIL_PROVIDER", "EMAIL_FROM", "BREVO_API_KEY", "CHART_EMAIL_TO"]) delete process.env[k];
    }
  });
});

describe("Automatic email retry", () => {
  it("retries a failed ticket email with back-off, and sends ones made before email was set up", async () => {
    let up = false;
    const sent: string[] = [];
    setDeliveryFetch(async (_url, init) => {
      if (!up) return { ok: false, status: 403, text: async () => '{"code":"permission_denied"}' };
      sent.push((JSON.parse(init.body) as { subject: string }).subject);
      return { ok: true, status: 201, text: async () => "{}" };
    });
    try {
      const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: addDays(DATE, 10) });
      const t = s.results[0]!;
      const book = async (uid: string) => {
        const c = await call<{ bookingId: string; reference: string }>(customerOps, ctx(uid), "createBooking", {
          mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: t.classes[0]!.classCode,
          passengers: [{ name: "Retry Rider", age: 30, gender: "M" }], contact: { phone: "9876512346", email: `${uid}@example.com` }, idempotencyKey: key(),
        });
        await call(paymentOps, ctx(uid), "completeDemoPayment", { bookingId: c.bookingId, outcome: "success" });
        return c;
      };
      const early = await book("u-retry-early"); // email not set up yet
      expect((await db().collection("bookings").doc(early.bookingId).get()).data()!.delivery.ticket.email).toBe("DISABLED");

      Object.assign(process.env, { EMAIL_PROVIDER: "brevo", EMAIL_FROM: "Surya Travels <tickets@example.com>", BREVO_API_KEY: "k" });
      const failed = await book("u-retry-failed"); // provider refuses the first try
      const ref = db().collection("bookings").doc(failed.bookingId);
      expect((await ref.get()).data()!.delivery.ticket).toMatchObject({ email: "FAILED", attempts: 1 });

      up = true;
      const at = (await ref.get()).data()!.delivery.ticket.at as number;
      await retryFailedEmails(at + 60_000); // too soon: waits 5 minutes after the first failure
      expect(sent.filter((x) => x.includes(failed.reference))).toHaveLength(0);
      expect(sent.filter((x) => x.includes(early.reference))).toHaveLength(1); // set up now: sent at once
      await retryFailedEmails(at + 6 * 60_000);
      expect(sent.filter((x) => x.includes(failed.reference))).toHaveLength(1);
      expect((await ref.get()).data()!.delivery.ticket).toMatchObject({ email: "SENT", attempts: 0 });
      await retryFailedEmails(at + 60 * 60_000); // nothing is sent twice
      expect(sent.filter((x) => x.includes(failed.reference) || x.includes(early.reference))).toHaveLength(2);
    } finally {
      setDeliveryFetch(null);
      for (const k of ["EMAIL_PROVIDER", "EMAIL_FROM", "BREVO_API_KEY"]) delete process.env[k];
    }
  });
});

describe("Live train GPS", () => {
  it("shows the train's real position, speed and delay from crew GPS, and falls back to the timetable when it stops", async () => {
    Object.assign(process.env, { TRAIN_TRACKING_PROVIDER: "timetable", ALLOW_TIMETABLE_ESTIMATES: "true" });
    const { assertCrewAuthorized, storeTrainFix } = await import("../tracking/train.gps");
    const { getTrainTrackingProvider, forgetTrainStatus } = await import("../tracking/train.provider");
    const { getStationCoords } = await import("../tracking/geo");
    const { trackPoint, trainTrack } = await import("../tracking/railTrack");
    const { buildRunStops, getStation } = await import("../shared");
    const startDate = addDays(DATE, 1);
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: startDate });
    const t = s.results.find((r) => r.from === "SBC")!;
    const train = (await db().collection("trains").doc(t.trainId).get()).data()!;
    const named = train.stops.map((x: { code: string }) => ({ ...x, name: getStation(x.code)?.name ?? x.code, city: "" }));
    const run = buildRunStops(t.startDate, named);
    // Pick a section with coordinates at both ends and put the train 40% along it, 12 minutes late.
    const i = run.findIndex((r, k) => k < run.length - 1 && getStationCoords(r.code) && getStationCoords(run[k + 1]!.code) && run[k + 1]!.distanceKm - r.distanceKm > 10);
    const a = run[i]!;
    const b = run[i + 1]!;
    const schedAt = a.schDep! + 0.4 * (b.schArr! - a.schDep!);
    const now = schedAt + 12 * 60_000;
    // On the railway line itself, as a real train is.
    const track = trainTrack(train.stops)!;
    const pos = trackPoint(track, a.distanceKm + 0.4 * (b.distanceKm - a.distanceKm));

    await expect(assertCrewAuthorized(ctx("u-not-crew", null, { now }))).rejects.toMatchObject({ code: "permission-denied" });
    await db().collection("users").doc("u-crew").set({ role: "driver", email: "crew@example.com" });
    const crew = ctx("u-crew", null, { now });
    await assertCrewAuthorized(crew);

    await storeTrainFix(crew, t.trainId, { trainNumber: t.number, startDate: t.startDate, latitude: pos.lat, longitude: pos.lng, speed: 96, accuracy: 8, timestamp: now });
    forgetTrainStatus(t.number);
    const live = await getTrainTrackingProvider().getLiveStatus(t.number, t.startDate, now);
    expect(live.positionType).toBe("GPS");
    expect(live.dataMode).toBe("LIVE");
    expect(live.estimatedLatitude).toBeCloseTo(pos.lat, 4);
    expect(live.speedKmh).toBe(96);
    expect(live.speedSource).toBe("GPS");
    expect(live.delayMinutes).toBeGreaterThanOrEqual(11);
    expect(live.delayMinutes).toBeLessThanOrEqual(13);
    expect(live.currentSection).toContain(`(${a.code}) →`);
    expect(live.nextStation?.code).toBe(b.code);
    expect(live.distanceCoveredKm!).toBeCloseTo(a.distanceKm + 0.4 * (b.distanceKm - a.distanceKm), 0);
    // Arrival times ahead move with the real delay.
    const nextStop = live.stops.find((x) => x.code === b.code)!;
    expect(Math.round(((nextStop.actualArrival ?? live.nextStation!.eta!) - b.schArr!) / 60_000)).toBeGreaterThanOrEqual(11);

    // A minute later, 1.5 km further on, no speed from the device: speed is worked out from the two fixes (~90 km/h).
    const later = now + 60_000;
    const pos2 = trackPoint(track, a.distanceKm + 0.4 * (b.distanceKm - a.distanceKm) + 1.5);
    await storeTrainFix(ctx("u-crew", null, { now: later }), t.trainId, { trainNumber: t.number, startDate: t.startDate, latitude: pos2.lat, longitude: pos2.lng, accuracy: 10, timestamp: later });
    forgetTrainStatus(t.number);
    const live2 = await getTrainTrackingProvider().getLiveStatus(t.number, t.startDate, later);
    expect(live2.speedKmh!).toBeGreaterThan(40);
    expect(live2.speedKmh!).toBeLessThan(200);

    // No GPS for 5 minutes: back to the timetable estimate, saying when GPS was last received.
    forgetTrainStatus(t.number);
    const quiet = await getTrainTrackingProvider().getLiveStatus(t.number, t.startDate, later + 5 * 60_000);
    expect(quiet.positionType).not.toBe("GPS");
    expect(quiet.speedSource === "TIMETABLE" || quiet.speedSource === null).toBe(true);
    expect(quiet.providerMessage).toMatch(/last received 5 min ago/);
  });
});

describe("Delay reasons", () => {
  it("needs a reason for a delay, shows it on tracking, and keeps a timeline of updates", async () => {
    Object.assign(process.env, { TRAIN_TRACKING_PROVIDER: "timetable", ALLOW_TIMETABLE_ESTIMATES: "true" });
    const { getTrainTrackingProvider, forgetTrainStatus } = await import("../tracking/train.provider");
    const startDate = addDays(DATE, 2);
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: startDate });
    const t = s.results.find((r) => r.from === "SBC")!;
    const ops = ctx("ops", "ops_admin");
    await expectCode(call(adminOps, ops, "reportTrainDelay", { trainId: t.trainId, startDate: t.startDate, delayMinutes: 20, fromStation: "SBC" }), "invalid-argument");
    await expectCode(call(adminOps, ctx("cust"), "reportTrainDelay", { trainId: t.trainId, startDate: t.startDate, delayMinutes: 20, fromStation: "SBC", reason: "SIGNAL" }), "permission-denied");
    await call(adminOps, { ...ops, now: Date.now() - 60_000 }, "reportTrainDelay", { trainId: t.trainId, startDate: t.startDate, delayMinutes: 20, fromStation: "SBC", reason: "SIGNAL" });
    await call(adminOps, ops, "reportTrainDelay", { trainId: t.trainId, startDate: t.startDate, delayMinutes: 35, fromStation: "SBC", reason: "TRACK_CHANGE", note: "Diverted via the loop line" });
    forgetTrainStatus(t.number);
    const live = await getTrainTrackingProvider().getLiveStatus(t.number, t.startDate, Date.now());
    expect(live.delayMinutes).toBe(35);
    expect(live.delayReason?.label).toBe("Track change / diverted route");
    expect(live.delayReason?.note).toBe("Diverted via the loop line");
    expect(live.delayUpdates.map((u) => [u.delayMinutes, u.reason])).toEqual([[35, "TRACK_CHANGE"], [20, "SIGNAL"]]);
    // The train leaves SBC 35 minutes late; running at line speed it wins time back, so it is never later
    // at the end than when it left (plus any planned wait for a crossing train, at most 30 minutes).
    const sbc = live.stops.find((x) => x.code === "SBC")!;
    const lateAtSbc = Math.round((sbc.expectedDeparture! - sbc.scheduledDeparture!) / 60_000);
    expect(lateAtSbc).toBeGreaterThanOrEqual(35);
    expect(lateAtSbc).toBeLessThanOrEqual(35 + 30);
    const last = live.stops[live.stops.length - 1]!;
    const lateAtEnd = Math.round((last.expectedArrival! - last.scheduledArrival!) / 60_000);
    expect(lateAtEnd).toBeLessThanOrEqual(35 + 30);
    // Clearing the delay needs no reason.
    await call(adminOps, { ...ops, now: Date.now() + 1000 }, "reportTrainDelay", { trainId: t.trainId, startDate: t.startDate, delayMinutes: 0, fromStation: "SBC" });
    forgetTrainStatus(t.number);
    const clear = await getTrainTrackingProvider().getLiveStatus(t.number, t.startDate, Date.now());
    expect(clear.delayReason).toBeNull();
    expect(clear.delayUpdates[0]!.delayMinutes).toBe(0);
  });
});

describe("Substations on tracking", () => {
  it("lists the halts an Express runs through, and none for a Local that stops at them", async () => {
    Object.assign(process.env, { TRAIN_TRACKING_PROVIDER: "timetable", ALLOW_TIMETABLE_ESTIMATES: "true" });
    const { getTrainTrackingProvider } = await import("../tracking/train.provider");
    const date = addDays(DATE, 4);
    // 14118 runs KSR Bengaluru – Kengeri – Channapatna – Mandya – Mysuru, through the halts and smaller stations in between.
    const live = await getTrainTrackingProvider().getLiveStatus("14118", date, Date.now());
    const kgi = live.stops.find((x) => x.code === "KGI")!;
    expect(kgi.passThrough!.map((h) => h.code)).toEqual(["HJL", "BID"]);
    expect(live.stops.find((x) => x.code === "CPT")!.passThrough!.map((h) => h.code)).toEqual(["MAD"]);
    const bid = kgi.passThrough![1]!;
    expect(bid.passed).toBe(false);
    expect(bid.expectedPass!).toBeGreaterThan(kgi.expectedDeparture!);
    expect(live.stops.some((x) => x.code === "BID")).toBe(false);
    const local = await getTrainTrackingProvider().getLiveStatus("14137", date, Date.now());
    expect(local.stops.some((x) => x.code === "BID")).toBe(true);
    expect(local.stops.every((x) => (x.passThrough ?? []).length === 0)).toBe(true);
  });
});

describe("Train search by station", () => {
  it("lists only trains that stop at the stations searched, and offers nearby stations when there are none", async () => {
    const date = addDays(DATE, 3);
    const kgi = await call<{ results: TrainSearchResult[]; nearby: unknown[] }>(publicOps, ctx(null), "searchTrains", { from: "KGI", to: "BYNR", date });
    expect(kgi.results.length).toBeGreaterThanOrEqual(4);
    expect(kgi.results.every((r) => r.from === "KGI" && r.to === "BYNR")).toBe(true);
    const sbc = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "BYNR", date });
    expect(sbc.results.every((r) => r.from === "SBC")).toBe(true);
    // No train stops at Krishnarajapuram for Byndoor: none listed, nearby Bengaluru stations offered instead.
    const bnc = await call<{ results: TrainSearchResult[]; nearby: { from: string; to: string; trains: number }[] }>(publicOps, ctx(null), "searchTrains", { from: "KJM", to: "BYNR", date });
    expect(bnc.results).toHaveLength(0);
    expect(bnc.nearby.length).toBeGreaterThan(0);
    expect(bnc.nearby.every((n) => n.to === "BYNR" && n.from !== "KJM" && n.trains > 0)).toBe(true);
  });
});

describe("Cancellation and refund emails", () => {
  it("emails the cancellation with the refund due, then the refund once it is sent, once each", async () => {
    const mails: { to: string; subject: string; text: string }[] = [];
    setDeliveryFetch(async (_url, init) => {
      const m = JSON.parse(init.body) as { to: { email: string }[]; subject: string; textContent: string };
      mails.push({ to: m.to[0]!.email, subject: m.subject, text: m.textContent });
      return { ok: true, status: 201, text: async () => "{}" };
    });
    Object.assign(process.env, { EMAIL_PROVIDER: "brevo", EMAIL_FROM: "Surya Travels <tickets@example.com>", BREVO_API_KEY: "k" });
    try {
      const uid = "u-refund-mail";
      const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: addDays(DATE, 12) });
      const t = s.results[0]!;
      const c = await call<{ bookingId: string; reference: string }>(customerOps, ctx(uid), "createBooking", {
        mode: "train", trainId: t.trainId, date: t.journeyDate, from: t.from, to: t.to, classCode: t.classes[0]!.classCode,
        passengers: [{ name: "Refund Rider", age: 34, gender: "F" }], contact: { phone: "9876512347", email: "refund.rider@example.com" }, idempotencyKey: key(),
      });
      await call(paymentOps, ctx(uid), "completeDemoPayment", { bookingId: c.bookingId, outcome: "success" });
      const cancelled = await call<{ refundPaise: number; refundId: string }>(customerOps, ctx(uid), "cancelBooking", { bookingId: c.bookingId, reason: "Plans changed" });
      expect(cancelled.refundPaise).toBeGreaterThan(0);

      const cancelMail = mails.filter((m) => m.subject.startsWith(`Cancelled: ${c.reference}`));
      expect(cancelMail).toHaveLength(1);
      expect(cancelMail[0]!.to).toBe("refund.rider@example.com");
      expect(cancelMail[0]!.text).toContain("Refund:");
      expect(cancelMail[0]!.text).toContain("has been started");
      const ref = db().collection("bookings").doc(c.bookingId);
      expect((await ref.get()).data()!.delivery.cancellation.email).toBe("SENT");

      // Nothing about the refund itself until it is sent.
      await call(adminOps, ctx("ops-refund", "ops_admin"), "updateRefund", { refundId: cancelled.refundId, action: "mark_processing" });
      expect(mails.filter((m) => m.subject.startsWith("Refund"))).toHaveLength(0);
      await call(adminOps, ctx("ops-refund", "ops_admin"), "updateRefund", { refundId: cancelled.refundId, action: "mark_successful" });
      const sentMail = mails.filter((m) => m.subject.startsWith("Refund sent:") && m.subject.includes(c.reference));
      expect(sentMail).toHaveLength(1);
      expect((await ref.get()).data()!.delivery.refund).toMatchObject({ email: "SENT", refundId: cancelled.refundId, refundStatus: "SUCCESSFUL" });

      // Retries and repeated updates never send it twice; an admin can still resend on purpose.
      await retryFailedEmails(Date.now() + 3_600_000);
      expect(mails.filter((m) => m.subject.includes(c.reference))).toHaveLength(3); // ticket, cancellation, refund
      const again = await call<{ email: string }>(adminOps, ctx("sup-refund", "support"), "resendBookingMessage", { bookingId: c.bookingId, kind: "refund" });
      expect(again.email).toBe("SENT");
      expect(mails.filter((m) => m.subject.startsWith("Refund sent:") && m.subject.includes(c.reference))).toHaveLength(2);
    } finally {
      setDeliveryFetch(null);
      for (const k of ["EMAIL_PROVIDER", "EMAIL_FROM", "BREVO_API_KEY"]) delete process.env[k];
    }
  });
});

describe("Website data through the API", () => {
  it("applies the old Firestore access rules per caller", async () => {
    const get = (c: CallContext, path: string[]) => call<{ exists: boolean; data: any }>(publicOps, c, "dataGet", { path });
    const list = (c: CallContext, path: string[], where: unknown[] = [], extra: object = {}) => call<{ docs: { id: string; data: any }[] }>(publicOps, c, "dataQuery", { path, where, ...extra });
    const write = (c: CallContext, action: string, path: string[], data?: object) => call<{ id: string }>(publicOps, c, "dataWrite", { action, path, data });
    await db().collection("bookings").doc("data-b1").set({ uid: "u-data", reference: "STT-DATA1", status: "CONFIRMED", createdAt: new Date(1_800_000_000_000) });
    await db().collection("users").doc("u-data").set({ email: "data@example.com", fullName: "Data User" });
    await db().collection("users").doc("u-data").collection("notifications").doc("n1").set({ title: "Hi", read: false, createdAt: new Date() });

    // Bookings: own only, timestamps come back as { __ts }.
    expect((await get(ctx("u-data"), ["bookings", "data-b1"])).data).toMatchObject({ reference: "STT-DATA1", createdAt: { __ts: 1_800_000_000_000 } });
    await expectCode(get(ctx("u-other"), ["bookings", "data-b1"]), "permission-denied");
    await expectCode(get(ctx(null), ["bookings", "data-b1"]), "unauthenticated");
    expect((await get(ctx("sup", "support"), ["bookings", "data-b1"])).exists).toBe(true);
    await expectCode(list(ctx("u-data"), ["bookings"]), "permission-denied"); // must ask for own bookings only
    expect((await list(ctx("u-data"), ["bookings"], [["uid", "==", "u-data"]])).docs.map((d) => d.id)).toEqual(["data-b1"]);
    await expectCode(list(ctx("u-other"), ["bookings"], [["uid", "==", "u-data"]]), "permission-denied");
    // Payments are for ops admins, not support; audit logs likewise.
    await expectCode(list(ctx("sup", "support"), ["adminAuditLogs"]), "permission-denied");
    expect((await list(ctx("ops-d", "ops_admin"), ["adminAuditLogs"], [], { limit: 5 })).docs.length).toBeLessThanOrEqual(5);
    // Public catalogue and content without signing in; server-only collections never.
    expect((await list(ctx(null), ["trains"], [], { limit: 3 })).docs).toHaveLength(3);
    expect((await get(ctx(null), ["appSettings", "public"])).exists).toBe(true);
    await expectCode(get(ctx(null), ["appSettings", "operations"]), "unauthenticated");
    await expectCode(list(ctx("ops-d", "super_admin"), ["rateLimits"]), "permission-denied");
    await expectCode(get(ctx("u-data"), ["users", "u-other"]), "permission-denied");

    // Writes: profile name/phone only, validated.
    await write(ctx("u-data"), "update", ["users", "u-data"], { fullName: "Data Person", phone: "9876500000" });
    expect((await get(ctx("u-data"), ["users", "u-data"])).data).toMatchObject({ fullName: "Data Person", phone: "9876500000", email: "data@example.com" });
    await expect(write(ctx("u-data"), "update", ["users", "u-data"], { fullName: "X Y", role: "super_admin" })).rejects.toThrow(); // rejected by validation (sent to the browser as invalid-argument)
    await expectCode(write(ctx("u-other"), "update", ["users", "u-data"], { fullName: "Hijack" }), "permission-denied");
    await expectCode(write(ctx("u-data", null, { blocked: true }), "update", ["users", "u-data"], { fullName: "Blocked User" }), "permission-denied");
    // Saved passengers and notifications.
    const sp = await write(ctx("u-data"), "add", ["users", "u-data", "savedPassengers"], { name: "Kid One", age: 9, gender: "M" });
    expect((await list(ctx("u-data"), ["users", "u-data", "savedPassengers"])).docs.map((d) => d.id)).toEqual([sp.id]);
    await expect(write(ctx("u-data"), "add", ["users", "u-data", "savedPassengers"], { name: "Old", age: 200, gender: "M" })).rejects.toThrow(); // rejected by validation (sent to the browser as invalid-argument)
    await expectCode(list(ctx("sup", "support"), ["users", "u-data", "savedPassengers"]), "permission-denied");
    // Master list: relationship, date of birth and the end of a photo ID, changed only by their owner, up to 20 people.
    const mine = ["users", "u-data", "savedPassengers"];
    await write(ctx("u-data"), "update", [...mine, sp.id], { name: "Kid One", age: 99, bornOn: "2017-01-01", gender: "M", relation: "CHILD", berthPreference: "UPPER", idProof: { type: "AADHAAR", last4: "1234" } });
    const kid = (await get(ctx("u-data"), [...mine, sp.id])).data as { age: number };
    expect(kid).toMatchObject({ relation: "CHILD", berthPreference: "UPPER", bornOn: "2017-01-01", idProof: { type: "AADHAAR", last4: "1234" } });
    expect(kid.age).toBeLessThan(20); // worked out by the server, not taken from the browser
    await expect(write(ctx("u-data"), "update", [...mine, sp.id], { name: "Kid One", age: 9, gender: "M", idProof: { type: "AADHAAR", last4: "123412341234" } })).rejects.toThrow();
    await expectCode(write(ctx("u-other"), "update", [...mine, sp.id], { name: "Hijack", age: 9, gender: "M" }), "permission-denied");
    for (let i = 0; i < 19; i++) await write(ctx("u-data"), "add", mine, { name: `Person ${i}`, age: 30, gender: "F" });
    await expectCode(write(ctx("u-data"), "add", mine, { name: "One Too Many", age: 30, gender: "F" }), "failed-precondition");
    await write(ctx("u-data"), "update", ["users", "u-data", "notifications", "n1"], { read: true });
    await expect(write(ctx("u-data"), "update", ["users", "u-data", "notifications", "n1"], { title: "Changed" })).rejects.toThrow(); // rejected by validation (sent to the browser as invalid-argument)
    expect((await get(ctx("u-data"), ["users", "u-data", "notifications", "n1"])).data).toMatchObject({ read: true, title: "Hi" });
    // Support tickets: created as the caller, OPEN; nothing else is writable.
    const t = await write(ctx("u-data", null, { email: "data@example.com" }), "add", ["supportTickets"], { subject: "Refund help", message: "Where is my refund please?", category: "refund", uid: "someone-else", status: "CLOSED" });
    expect((await db().collection("supportTickets").doc(t.id).get()).data()).toMatchObject({ uid: "u-data", email: "data@example.com", status: "OPEN" });
    await expectCode(write(ctx("u-data"), "update", ["bookings", "data-b1"], { status: "CANCELLED" }), "permission-denied");
    await expectCode(write(ctx("u-data"), "add", ["refunds"], { amountPaise: 1 }), "permission-denied");
  });
});

describe("Admin changes show on the website at once", () => {
  it("search reflects admin edits immediately even with the search cache on", async () => {
    process.env.SEARCH_CACHE_MS = "600000"; // as in production: results are normally shared for a while
    try {
      const date = addDays(DATE, 11);
      const search = async () => (await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date })).results;
      const first = await search();
      const t = first[0]!;
      const ops = ctx("ops-live", "ops_admin");

      // Switching a train off removes it from search straight away; switching it on brings it back.
      await call(adminOps, ops, "setEntityActive", { collection: "trains", id: t.trainId, active: false });
      expect((await search()).some((r) => r.trainId === t.trainId)).toBe(false);
      await call(adminOps, ops, "setEntityActive", { collection: "trains", id: t.trainId, active: true });
      expect((await search()).some((r) => r.trainId === t.trainId)).toBe(true);

      // Closing booking for a run, and blocking berths, show in availability at once.
      await call(adminOps, ops, "manageSchedule", { mode: "train", entityId: t.trainId, date: t.startDate, bookingOpen: false });
      expect((await search()).find((r) => r.trainId === t.trainId)!.classes.every((c) => c.status === "BOOKING_CLOSED")).toBe(true);
      await call(adminOps, ops, "manageSchedule", { mode: "train", entityId: t.trainId, date: t.startDate, bookingOpen: true });
      const cls = t.classes[0]!;
      const before = (await search()).find((r) => r.trainId === t.trainId)!.classes.find((c) => c.classCode === cls.classCode)!;
      await call(adminOps, ops, "setBlockedBerths", { trainId: t.trainId, classCode: cls.classCode, fromDate: t.startDate, toDate: t.startDate, blocked: 5, reason: "Live check" });
      const after = (await search()).find((r) => r.trainId === t.trainId)!.classes.find((c) => c.classCode === cls.classCode)!;
      expect(after.count).toBe((before.count ?? 0) - 5);
    } finally {
      process.env.SEARCH_CACHE_MS = "0";
    }
  });
});

describe("Faster Express timetable", () => {
  it("lists the booked journeys that move, moves them when switched on, and restores them when switched off", async () => {
    // Trains of the list of 26 December 2026 are never retimed, so this needs one from before it.
    const old = buildDemoTrains("2026-12-20").find((x) => ["Express", "Superfast"].includes(x.type) && x.stationCodes[0] === "SBC" && x.stationCodes.includes("UD") && !x.serviceEndDate)!;
    const ref = db().collection("trains").doc("retime-test");
    await ref.set({ ...JSON.parse(JSON.stringify(old)), id: "retime-test", number: "99872", updatedBy: "staff" }); // edited by staff: keeps its own times
    await catalogChanged("trains");
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "UD", date: DATE });
    const t = s.results.find((r) => r.trainId === "retime-test")!;
    expect(t).toBeTruthy();
    const c = await call<{ bookingId: string; reference: string }>(customerOps, ctx("u-retime"), "createBooking", {
      mode: "train", trainId: t.trainId, date: DATE, from: t.from, to: t.to, classCode: t.classes[0]!.classCode,
      passengers: [{ name: "Meera Shet", age: 41, gender: "F" }], contact, idempotencyKey: key(),
    });
    const before = await call<{ retimeFrom: string | null; affected: { bookingId: string; old: { arrival: string }; next: { departure: string; arrival: string } }[] }>(adminOps, ctx("ops", "ops_admin"), "getExpressRetime", {});
    expect(before.retimeFrom).toBeNull();
    const mine = before.affected.find((a) => a.bookingId === c.bookingId)!;
    expect(mine.old.arrival).toBe(t.arrival);
    expect(mine.next.arrival).not.toBe(t.arrival);

    await expectCode(call(adminOps, ctx("ops", "ops_admin"), "setExpressRetime", { enabled: true }), "permission-denied");
    const on = await call<{ moved: number }>(adminOps, ctx("root", "super_admin"), "setExpressRetime", { enabled: true, emailPassengers: false });
    expect(on.moved).toBeGreaterThanOrEqual(1);
    const booked = (await db().collection("bookings").doc(c.bookingId).get()).data()!;
    expect(booked.journey.arrival).toBe(mine.next.arrival);
    expect(booked.journey.departure).toBe(mine.next.departure);
    expect(booked.chartAt).toBe(booked.journey.departureEpoch - CHART_LEAD_MS);
    const s2 = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "UD", date: DATE });
    const t2 = s2.results.find((r) => r.trainId === t.trainId)!;
    expect(t2.arrival).toBe(mine.next.arrival);
    expect(t2.arrivalEpoch).toBeLessThan(t.arrivalEpoch);

    await call(adminOps, ctx("root", "super_admin"), "setExpressRetime", { enabled: false, emailPassengers: false });
    expect((await db().collection("bookings").doc(c.bookingId).get()).data()!.journey.arrival).toBe(t.arrival);
    const s3 = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "UD", date: DATE });
    expect(s3.results.find((r) => r.trainId === t.trainId)!.arrival).toBe(t.arrival);
    await removeTestTrains(["retime-test"]);
    await catalogChanged("trains");
  });
});

describe("Stops out on the line", () => {
  it("a train held because the line ahead is busy stops at a signal between stations, not in the station", async () => {
    Object.assign(process.env, { TRAIN_TRACKING_PROVIDER: "timetable", ALLOW_TIMETABLE_ESTIMATES: "true" });
    const { refreshLinePlan } = await import("../tracking/lineControl");
    const { getTrainTrackingProvider, forgetTrainStatus } = await import("../tracking/train.provider");
    const day = addDays(todayIST(), 1);
    const plan = await refreshLinePlan();
    const trains = (await db().collection("trains").get()).docs.map((d) => ({ id: d.id, ...(d.data() as { number: string; stops: { code: string; distanceKm: number }[] }) }));
    const byId = new Map(trains.map((t) => [t.id, t]));
    // A FOLLOWING wait on a stretch of 4 km or more, alone at its station.
    let found: { number: string; stopIndex: number; minutes: number } | null = null;
    for (const [key, run] of plan.runs) {
      if (!key.endsWith(`_${day}`)) continue;
      const t = byId.get(key.slice(0, -day.length - 1));
      for (const h of run.holds) {
        const a = t?.stops[h.stopIndex];
        const b = t?.stops[h.stopIndex + 1];
        if (h.kind === "FOLLOWING" && a && b && b.distanceKm - a.distanceKm >= 4 && run.holds.filter((x) => x.stopIndex === h.stopIndex).length === 1) {
          found = { number: t!.number, stopIndex: h.stopIndex, minutes: Math.min(30, h.minutes) };
          break;
        }
      }
      if (found) break;
    }
    expect(found).toBeTruthy();
    forgetTrainStatus(found!.number);
    // Ahead of time nobody is told of the wait: the expected times leave it out, the moving train still makes it.
    const before = await getTrainTrackingProvider().getLiveStatus(found!.number, day, Date.now());
    const sb = before.stops[found!.stopIndex]!;
    expect(sb.lineStop).toBeNull();
    expect(sb.motionStop).toMatchObject({ ms: found!.minutes * 60_000 });
    const nb = before.stops[found!.stopIndex + 1]!;
    expect(nb.expectedArrival!).toBeLessThan(nb.runArrival!);
    // Once the train has been there, it shows.
    forgetTrainStatus(found!.number);
    const live = await getTrainTrackingProvider().getLiveStatus(found!.number, day, nb.runArrival! + 60_000);
    const st = live.stops[found!.stopIndex]!;
    expect(st.hold).toBeNull();
    expect(st.lineStop).toMatchObject({ where: "SIGNAL", minutes: found!.minutes });
    const next = live.stops[found!.stopIndex + 1]!;
    expect(st.lineStop!.km).toBeGreaterThan(st.distanceKm);
    expect(st.lineStop!.km).toBeLessThan(next.distanceKm);
    // It leaves the station when it is due to, stands at the signal, and reaches the next station after the wait.
    expect(st.lineStop!.from).toBeGreaterThan(st.expectedDeparture!);
    expect(st.lineStop!.until - st.lineStop!.from).toBe(st.lineStop!.ms);
    expect(next.expectedArrival!).toBeGreaterThan(st.lineStop!.until);
  });
});

describe("Timetable change", () => {
  it("cancels tickets on a withdrawn train with a full refund, and leaves earlier journeys alone", async () => {
    const s = await call<{ results: TrainSearchResult[] }>(publicOps, ctx(null), "searchTrains", { from: "SBC", to: "MYS", date: DATE });
    const t = s.results[0]!;
    const cls = t.classes.find((c) => c.status === "AVAILABLE")!;
    const book = async (date: string) => {
      const b = await call<{ bookingId: string; fare: { totalPaise: number } }>(customerOps, ctx("u-withdrawn"), "createBooking", {
        mode: "train", trainId: t.trainId, date, from: t.from, to: t.to, classCode: cls.classCode,
        passengers: [{ name: "Meera Shetty", age: 41, gender: "F" }], contact, idempotencyKey: key(),
      });
      await call(paymentOps, ctx("u-withdrawn"), "completeDemoPayment", { bookingId: b.bookingId, outcome: "success" });
      return b;
    };
    const later = await book(DATE);
    const earlier = await book(addDays(DATE, -1));
    const train = db().collection("trains").doc(t.trainId);
    // The run the later ticket is on (a train from further away may have started the day before).
    const start = (await db().collection("bookings").doc(later.bookingId).get()).data()!.journey.startDate as string;
    await train.update({ serviceEndDate: addDays(start, -1) });
    try {
      const r = await cancelBookingsOnEndedTrains(ctx("root", "super_admin"));
      expect(r.cancelled).toBeGreaterThanOrEqual(1);
      expect(r.failed).toEqual([]);
      const gone = (await db().collection("bookings").doc(later.bookingId).get()).data()!;
      expect(gone.status).toBe("CANCELLED");
      expect(gone.refund.amountPaise).toBe(later.fare.totalPaise);
      const refund = (await db().collection("refunds").doc(gone.refund.refundId).get()).data()!;
      expect(refund.reason).toBe("TRAIN_WITHDRAWN");
      expect((await db().collection("bookings").doc(earlier.bookingId).get()).data()!.status).toBe("CONFIRMED");
      // Running it again changes nothing.
      expect((await cancelBookingsOnEndedTrains(ctx("root", "super_admin"))).cancelled).toBe(0);
      // No new tickets after the last day.
      await expectCode(
        call(customerOps, ctx("u-withdrawn"), "createBooking", { mode: "train", trainId: t.trainId, date: DATE, from: t.from, to: t.to, classCode: cls.classCode, passengers: [{ name: "Late Comer", age: 30, gender: "M" }], contact, idempotencyKey: key() }),
        "failed-precondition",
      );
    } finally {
      await train.update({ serviceEndDate: null });
    }
  });
});
