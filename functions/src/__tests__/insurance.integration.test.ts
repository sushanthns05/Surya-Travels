/** Travel insurance on trains, buses, flights and at the counter, against the emulators. */
process.env.GCLOUD_PROJECT ||= "demo-surya-insurance";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.SEARCH_CACHE_MS = "0";
process.env.FLIGHT_DATA_KEY = Buffer.alloc(32, 5).toString("base64");
delete process.env.PAYMENT_MODE;
delete process.env.EMAIL_PROVIDER;
delete process.env.DUFFEL_API_TOKEN;

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedDemoCatalog } from "../admin/seed";
import { removeTestTrains } from "./cleanUp";
import { adminOps, customerOps, paymentOps, publicOps } from "../api";
import { finalizeBooking } from "../bookings/service";
import { setFlightProvider } from "../flights/search";
import { forgetFlightSettings } from "../flights/settings";
import { forgetSuryaFlights } from "../flights/surya/timetable";
import { catalogChanged } from "../lib/catalogCache";
import type { CallContext } from "../lib/context";
import { dispatch } from "../lib/dispatcher";
import { db } from "../lib/firebase";
import { prepareDueCharts } from "../trains/waitlist";
import { addDays, todayIST, type AdminRole, type BusSearchResult, type FareBreakdown, type Train } from "../shared";

let seq = 0;
const ctx = (uid: string | null, role: AdminRole | null = null, now = Date.now()): CallContext => ({ uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown = {}) => dispatch(ops, c, { op, data }) as Promise<T>;
const admin = <T = any>(op: string, data: unknown = {}, role: AdminRole = "super_admin") => call<T>(adminOps, ctx("boss", role), op, data);
const cust = <T = any>(uid: string, op: string, data: unknown) => call<T>(customerOps, ctx(uid), op, data);
const day = (() => { let n = 20; return () => addDays(todayIST(), (n += 2)); })();
const get = async (id: string) => (await db().collection("bookings").doc(id).get()).data()!;
const key = () => `ins-key-${Date.now()}-${seq++}`;
const contact = { phone: "9876543210", email: "ins@example.com" };
const idProof = { type: "PAN", last4: "234F" };
const [A, B] = ["SBC", "MYS"];
const TRAIN = "ins-train";

const company = (o: object = {}) => ({ name: "Test Insurance", premiumPaise: 45, modes: ["train", "bus", "flight"], policyNo: "POL-1", deathRupees: 1_000_000, disabilityRupees: 750_000, hospitalRupees: 200_000, claimPhone: "1800 123 456", claimEmail: "claims@example.com", termsUrl: "https://example.com/terms", active: true, ...o });
let low = { companyId: "", premiumPaise: 45 };
let high = { companyId: "", premiumPaise: 75 };

const trip = (date: string, ages: number[], extra: object = {}) => ({
  mode: "train", trainId: TRAIN, date, from: A, to: B, classCode: "EC", quota: "GN", contact, idProof, idempotencyKey: key(),
  passengers: ages.map((age, i) => ({ name: `Rider ${String.fromCharCode(65 + i)}`, age, gender: "M" })), ...extra,
});
const pay = async (id: string) => finalizeBooking(id, { provider: "demo", orderId: null, paymentId: `DEMO-${id}`, amountPaise: (await get(id)).fare.totalPaise, method: "demo" });
async function book(uid: string, date: string, ages: number[], extra: object = {}): Promise<string> {
  const { bookingId } = await cust(uid, "createBooking", trip(date, ages, extra));
  await pay(bookingId);
  return bookingId;
}
const insured = async (from: string, to = from) => (await admin("listInsuredPassengers", { from, to })).rows as any[];

/** The other flight tests enter flights with the same numbers. */
const noFlights = async () => {
  for (const d of (await db().collection("suryaFlights").get()).docs) await d.ref.delete();
  forgetSuryaFlights();
};

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set");
  await seedDemoCatalog(db());
  const { featured: _f, ...base } = (await db().collection("trains").where("stationCodes", "array-contains", A).limit(1).get()).docs[0]!.data() as Train;
  const stop = (code: string, arrival: string | null, departure: string | null, distanceKm: number) => ({ code, arrival, departure, distanceKm, dayOffset: 0 });
  await db().collection("trains").doc(TRAIN).set({ ...base, id: TRAIN, number: "99881", name: "Insurance Test", stops: [stop(A, null, "10:00", 0), stop(B, "13:00", null, 140)], stationCodes: [A, B], classes: { EC: { capacity: 4, fareRupees: 1000 } }, runningDays: [0, 1, 2, 3, 4, 5, 6], active: true, serviceStartDate: null, serviceEndDate: null });
  await catalogChanged("trains");
}, 120_000);
beforeEach(async () => {
  for (const d of (await db().collection("insuranceCompanies").get()).docs) await d.ref.delete();
  low.companyId = (await admin("upsertInsuranceCompany", company())).id;
  high.companyId = (await admin("upsertInsuranceCompany", company({ name: "Second Insurance", premiumPaise: 75, modes: ["train"] }))).id;
});
afterAll(async () => {
  setFlightProvider(undefined);
  await noFlights();
  await removeTestTrains([TRAIN]);
  await catalogChanged("trains");
});

describe("insurance companies", () => {
  it("are set up by operations staff, within the price limits, and shown cheapest first", async () => {
    await expect(admin("upsertInsuranceCompany", company(), "support")).rejects.toMatchObject({ code: "permission-denied" });
    await expect(call(adminOps, ctx("asha"), "listInsuredPassengers", { from: todayIST(), to: todayIST() })).rejects.toMatchObject({ code: "permission-denied" });
    await expect(admin("upsertInsuranceCompany", company({ premiumPaise: 76 }))).rejects.toMatchObject({ name: "ZodError" });
    await expect(admin("upsertInsuranceCompany", company({ premiumPaise: 24 }))).rejects.toMatchObject({ name: "ZodError" });
    await expect(admin("upsertInsuranceCompany", company({ policyNo: "" }))).rejects.toMatchObject({ name: "ZodError" });
    await admin("upsertInsuranceCompany", company({ name: "Not ready", policyNo: "", active: false }));
    const offered = async (mode: string) => (await call(publicOps, ctx(null), "insuranceOptions", { mode })).companies.map((c: any) => [c.name, c.premiumPaise]);
    expect(await offered("train")).toEqual([["Test Insurance", 45], ["Second Insurance", 75]]);
    expect(await offered("bus")).toEqual([["Test Insurance", 45]]);
    const audit = await db().collection("adminAuditLogs").where("entityType", "==", "insuranceCompany").get();
    expect(audit.size).toBeGreaterThan(0);
  });
});

describe("on a train ticket", () => {
  it("charges each passenger aged 5 or over the company's price, exactly as quoted", async () => {
    const date = day();
    const q = { mode: "train", trainId: TRAIN, classCode: "EC", from: A, to: B, date, passengers: [{ age: 30 }, { age: 40 }, { age: 3 }] };
    const plain = (await cust<{ fare: FareBreakdown }>("t-1", "quoteBooking", q)).fare;
    const quoted = (await cust<{ fare: FareBreakdown }>("t-1", "quoteBooking", { ...q, insurance: high })).fare;
    expect(quoted).toMatchObject({ insurancePaise: 150, totalPaise: plain.totalPaise + 150, basePaise: plain.basePaise, taxPaise: plain.taxPaise });
    const id = await book("t-1", date, [30, 40, 3], { insurance: high });
    const b = await get(id);
    expect(b).toMatchObject({ status: "CONFIRMED", fare: { totalPaise: quoted.totalPaise }, insurance: { company: "Second Insurance", premiumPaise: 75, passengers: [0, 1], totalPaise: 150, policyNo: "POL-1" } });
    expect((await insured(date)).map((r) => [r.name, r.company, r.premiumPaise, r.service])).toEqual([["Rider A", "Second Insurance", 75, "99881 Insurance Test"], ["Rider B", "Second Insurance", 75, "99881 Insurance Test"]]);
    // A later price change doesn't touch tickets already sold.
    await admin("upsertInsuranceCompany", { ...company({ name: "Second Insurance", premiumPaise: 25 }), id: high.companyId });
    expect((await insured(date))[0].premiumPaise).toBe(75);
  });
  it("is optional, and nothing is booked when the price or the offer has changed", async () => {
    const date = day();
    const id = await book("t-2", date, [30]);
    expect((await get(id)).insurance).toBeNull();
    expect((await get(id)).fare.insurancePaise).toBeUndefined();
    expect(await insured(date)).toEqual([]);
    await expect(book("t-2", date, [30], { insurance: { ...low, premiumPaise: 30 } })).rejects.toThrow(/now costs ₹0.45/);
    await expect(book("t-2", date, [30], { insurance: { ...low, premiumPaise: 5 } })).rejects.toMatchObject({ name: "ZodError" });
    await expect(book("t-2", date, [30], { insurance: { companyId: "nobody", premiumPaise: 45 } })).rejects.toThrow(/no longer offered/);
    await admin("upsertInsuranceCompany", { ...company({ active: false }), id: low.companyId });
    await expect(book("t-2", date, [30], { insurance: low })).rejects.toThrow(/no longer offered/);
    expect((await db().collection("bookings").where("uid", "==", "t-2").get()).size).toBe(1);
  });
  it("keeps the premium when the customer cancels, and stops the cover", async () => {
    const date = day();
    // The same two berths without insurance first, to compare with.
    const bareId = await book("t-3b", date, [30, 40]);
    const bare = await get(bareId);
    const partBare = await cust("t-3b", "quoteCancellation", { bookingId: bareId, passengers: [1] });
    await cust("t-3b", "cancelBooking", { bookingId: bareId, reason: "Change of plan" });
    const id = await book("t-3", date, [30, 40], { insurance: low });
    const b = await get(id);
    const part = await cust("t-3", "quoteCancellation", { bookingId: id, passengers: [1] });
    expect(part).toMatchObject({ refundPaise: partBare.refundPaise, nonRefundablePaise: 45, totalPaidPaise: partBare.totalPaidPaise + 45 });
    await cust("t-3", "cancelBooking", { bookingId: id, reason: "Change of plan", passengers: [1] });
    expect((await insured(date)).map((r) => r.name)).toEqual(["Rider A"]);
    const whole = await cust("t-3", "quoteCancellation", { bookingId: id });
    expect(whole.nonRefundablePaise).toBe(b.fare.convenienceFeePaise + b.fare.taxPaise + 45);
    expect(whole.refundPaise + whole.cancellationChargePaise + whole.nonRefundablePaise).toBe(whole.totalPaidPaise);
    await cust("t-3", "cancelBooking", { bookingId: id, reason: "Change of plan" });
    expect(await insured(date)).toEqual([]);
    expect(b.fare.totalPaise).toBe(bare.fare.totalPaise + 90);
  });
  it("gives the premium back when the ticket was never confirmed", async () => {
    const date = day();
    await book("t-4", date, [30, 30, 30, 30]);
    let id = "";
    // Fill the shared berths, then the next ticket is waitlisted.
    for (let i = 0; i < 12; i++) {
      id = await book(`t-4w${i}`, date, [30], { insurance: low });
      if ((await get(id)).passengers[0].allocation.status === "WL") break;
    }
    const b = await get(id);
    expect(b.passengers[0].allocation.status).toBe("WL");
    expect((await insured(date)).some((r) => r.bookingId === id)).toBe(false);
    await prepareDueCharts(b.chartAt + 1000);
    expect(await get(id)).toMatchObject({ status: "CANCELLED", refund: { amountPaise: b.fare.basePaise - 6000 + 45 } });
  });
  it("is part of the refund when Surya cancels the train", async () => {
    const date = day();
    const id = await book("t-5", date, [30, 40], { insurance: low });
    await db().collection("schedules").doc(`train_${TRAIN}_${date}`).set({ mode: "train", entityId: TRAIN, date, cancelled: true, bookingOpen: false });
    const { claimId } = await cust("t-5", "fileRefundClaim", { bookingId: id, reason: "TRAIN_CANCELLED", details: "The train did not run." });
    await admin("decideRefundClaim", { claimId, decision: "approve" });
    const b = await get(id);
    expect(b).toMatchObject({ status: "CANCELLED", refund: { amountPaise: b.fare.totalPaise } });
  });
  it("can be sold at the counter", async () => {
    const date = day();
    const q = await admin("counterQuote", { trainId: TRAIN, classCode: "EC", quota: "GN", from: A, to: B, date, passengers: [{ age: 30 }], insurance: low });
    const r = await admin("createCounterBooking", { booking: trip(date, [30], { insurance: low }), method: "CASH" });
    expect(r.fare).toMatchObject({ totalPaise: q.fare.totalPaise, insurancePaise: 45, convenienceFeePaise: 0 });
    expect(await insured(date)).toHaveLength(1);
  });
});

describe("on other journeys", () => {
  it("covers a bus booking, and is refused where the company doesn't offer it", async () => {
    const date = day();
    const bus = (await call<{ results: BusSearchResult[] }>(publicOps, ctx(null), "searchBuses", { fromCityId: "bengaluru", toCityId: "mysuru", date })).results.find((x) => x.bookingOpen)!;
    const map = await call(publicOps, ctx(null), "getBusSeatAvailability", { busId: bus.busId, date });
    const seatIds = map.seats.filter((s: any) => s.state === "AVAILABLE" && !s.ladies).slice(0, 2).map((s: any) => s.id);
    const { holdId } = await cust("b-1", "holdBusSeats", { busId: bus.busId, date, seatIds });
    const input = (insurance: object) => ({ mode: "bus", holdId, boardingPointId: bus.boardingPoints[0]!.id, droppingPointId: bus.droppingPoints[0]!.id, contact, idProof, idempotencyKey: key(), insurance, passengers: seatIds.map((seatId: string, i: number) => ({ name: `Rider ${"AB"[i]}`, age: 30 + i, gender: "M", seatId })) });
    await expect(cust("b-1", "createBooking", input(high))).rejects.toThrow(/no longer offered/);
    const { fare } = await cust("b-1", "quoteBooking", { mode: "bus", busId: bus.busId, seatIds, boardingPointId: bus.boardingPoints[0]!.id, droppingPointId: bus.droppingPoints[0]!.id, passengers: [{ age: 30 }, { age: 31 }], insurance: low });
    const { bookingId } = await cust("b-1", "createBooking", input(low));
    await pay(bookingId);
    expect(await get(bookingId)).toMatchObject({ status: "CONFIRMED", fare: { insurancePaise: 90, totalPaise: fare.totalPaise } });
    expect((await insured(date)).map((r) => [r.mode, r.name])).toEqual([["bus", "Rider A"], ["bus", "Rider B"]]);
    const q = await cust("b-1", "quoteCancellation", { bookingId });
    expect(q.refundPaise + q.cancellationChargePaise + q.nonRefundablePaise).toBe(q.totalPaidPaise);
  });
  it("covers each way of a return flight, and stays out of the airline's refund", async () => {
    setFlightProvider(null);
    await noFlights();
    await db().collection("appSettings").doc("flights").set({ salesEnabled: true, rates: {}, rateMaxAgeHours: 72, marginPercent: 10, serviceFeePaise: 10_000 });
    const [out, back] = [day(), day()];
    const flight = (o: object) => ({ from: "BLR", to: "DEL", departTime: "10:00", arriveTime: "12:45", arriveDay: 0, days: [0, 1, 2, 3, 4, 5, 6], firstDate: todayIST(), lastDate: addDays(todayIST(), 90), aircraft: "Test type", fromTerminal: "1", toTerminal: "", cabins: [{ cabin: "economy", seats: 9, farePaise: 400_000, taxPaise: 50_000, infantPaise: 100_000, checkedBags: 1, cabinBags: 1 }], refund: { allowed: true, feePaise: 0, untilHours: 1 }, onSale: true, ...o });
    await admin("saveSuryaFlight", { flight: flight({ number: "101" }), isNew: true });
    await admin("saveSuryaFlight", { flight: flight({ number: "102", from: "DEL", to: "BLR" }), isNew: true });
    forgetFlightSettings();
    forgetSuryaFlights();
    const { offers } = await call(publicOps, ctx(null), "searchFlights", { slices: [{ from: "BLR", to: "DEL", date: out }, { from: "DEL", to: "BLR", date: back }], adults: 1, infants: 1 });
    const offer = offers[0];
    const people = offer.passengers.map((p: any) => ({ offerPassengerId: p.id, title: "ms", givenName: p.type === "infant" ? "Mini" : "Asha", familyName: "Rao", bornOn: p.type === "infant" ? addDays(todayIST(), -200) : "1990-01-01", gender: "f", nationality: "IN", passport: null, travellerId: null }));
    const make = (acceptedTotalPaise: number) => cust("f-1", "createFlightBooking", { offerId: offer.id, passengers: people, contact: { email: "asha@example.com", phone: "+919876543210" }, services: [], insurance: low, acceptedTotalPaise, idempotencyKey: `ins-flight-${Date.now()}-${seq++}`, emailUpdates: true });
    await expect(make(offer.inr.totalPaise)).rejects.toThrow(/price is now/);
    const { id } = await make(offer.inr.totalPaise + 90);
    await call(paymentOps, ctx("f-1"), "completeFlightTestPayment", { id, outcome: "success" });
    const { booking } = await cust("f-1", "getFlightBooking", { id });
    expect(booking).toMatchObject({ status: "CONFIRMED", fare: { insurancePaise: 90, totalPaise: offer.inr.totalPaise + 90 }, insurance: { trips: 2, totalPaise: 90 } });
    expect((await insured(out)).map((r) => [r.mode, r.name, r.age, r.from])).toEqual([["flight", "Asha Rao", "Adult", "Bengaluru"]]);
    expect(await insured(back)).toHaveLength(1);
    expect(await insured(out, back)).toHaveLength(2);
    const q = await cust("f-1", "quoteFlightCancellation", { id });
    expect(q.refundPaise).toBeLessThanOrEqual(offer.inr.totalPaise);
  });
  it("lists at most 31 days", async () => {
    await expect(insured(todayIST(), addDays(todayIST(), 31))).rejects.toThrow(/31 days/);
    await expect(insured(todayIST(), addDays(todayIST(), -1))).rejects.toThrow(/before the first/);
  });
});
