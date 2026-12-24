/** Surya Airlines' own flights against the emulators: timetable, seats, tickets, refunds, staff reports and positions. */
process.env.GCLOUD_PROJECT ||= "demo-surya-airline";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.FLIGHT_DATA_KEY = Buffer.alloc(32, 5).toString("base64");
delete process.env.PAYMENT_MODE;
delete process.env.EMAIL_PROVIDER;
delete process.env.FLIGHTAWARE_API_KEY;
delete process.env.DUFFEL_API_TOKEN;

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adminOps, customerOps, paymentOps, publicOps } from "../api";
import type { CallContext } from "../lib/context";
import { dispatch } from "../lib/dispatcher";
import { db } from "../lib/firebase";
import { watchFlights } from "../flights/monitor";
import { setFlightProvider } from "../flights/search";
import { forgetFlightSettings } from "../flights/settings";
import { forgetSuryaFlights } from "../flights/surya/timetable";
import { addDays, todayIST, type AdminRole } from "../shared";

let seq = 0;
const ctx = (uid: string | null, role: AdminRole | null = null, now = Date.now()): CallContext => ({ uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown = {}) => dispatch(ops, c, { op, data }) as Promise<T>;
const boss = ctx("boss", "super_admin");
const DAY = addDays(todayIST(), 20);
const flight = (o: object = {}) => ({ number: "101", from: "BLR", to: "DEL", departTime: "10:00", arriveTime: "12:45", arriveDay: 0, days: [0, 1, 2, 3, 4, 5, 6], firstDate: addDays(todayIST(), -2), lastDate: addDays(todayIST(), 90), aircraft: "Test type", fromTerminal: "1", toTerminal: "", cabins: [{ cabin: "economy", seats: 2, farePaise: 400_000, taxPaise: 50_000, infantPaise: 100_000, checkedBags: 1, cabinBags: 1 }], refund: { allowed: true, feePaise: 100_000, untilHours: 24 }, onSale: true, ...o });
const save = (o: object = {}, isNew = true, c = boss) => call(adminOps, c, "saveSuryaFlight", { flight: flight(o), isNew });
const search = async (o: object = {}) => (await call(publicOps, ctx(null), "searchFlights", { slices: [{ from: "BLR", to: "DEL", date: DAY }], adults: 1, ...o })).offers as any[];
const person = (id = "adult_1", n = "Asha") => ({ offerPassengerId: id, title: "ms", givenName: n, familyName: "Rao", bornOn: "1990-01-01", gender: "f", nationality: "IN", passport: null, travellerId: null });
const book = async (offer: any, uid = "asha", passengers = [person()]) => (await call(customerOps, ctx(uid), "createFlightBooking", { offerId: offer.id, passengers, contact: { email: "asha@example.com", phone: "+919876543210" }, services: [], acceptedTotalPaise: offer.inr.totalPaise, idempotencyKey: `surya-key-${Date.now()}-${++seq}`, emailUpdates: true })).id as string;
const pay = (id: string, uid = "asha") => call(paymentOps, ctx(uid), "completeFlightTestPayment", { id, outcome: "success" });
const doc = async (id: string) => (await db().collection("flightBookings").doc(id).get()).data()!;
const day = async (date = DAY) => (await call(adminOps, boss, "listSuryaDepartures", { date })).departures[0];
const update = (o: object, date: string, now = Date.now()) => call(adminOps, ctx("boss", "ops_admin", now), "updateSuryaDeparture", { number: "101", date, step: "SCHEDULED", delayMin: 0, fromTerminal: "1", fromGate: "", toTerminal: "", toGate: "", belt: "", registration: "", ...o });
async function onLiveSite<T>(work: () => Promise<T>): Promise<T> {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  delete process.env.FIRESTORE_EMULATOR_HOST;
  try {
    return await work();
  } finally {
    process.env.FIRESTORE_EMULATOR_HOST = host;
  }
}

beforeAll(() => { if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set"); });
beforeEach(async () => {
  setFlightProvider(null);
  for (const c of ["suryaFlights", "suryaDepartures", "suryaOrders", "suryaTracks", "flightBookings"]) for (const d of (await db().collection(c).get()).docs) await d.ref.delete();
  await db().collection("appSettings").doc("flights").set({ salesEnabled: true, rates: {}, rateMaxAgeHours: 72, marginPercent: 10, serviceFeePaise: 10_000 });
  forgetFlightSettings();
  forgetSuryaFlights();
});
afterAll(() => setFlightProvider(undefined));

describe("the timetable", () => {
  it("is empty until staff enter it, and then nothing but it is sold", async () => {
    await expect(search()).rejects.toThrow("not configured");
    expect((await call(publicOps, ctx(null), "flightConfig")).booking).toMatchObject({ ready: false });
    await save();
    const [o, ...rest] = await search();
    expect(rest).toEqual([]);
    // Surya's own fare: no margin and no service fee on top.
    expect(o).toMatchObject({ provider: "surya", owner: { name: "Surya Airlines" }, documentsRequired: false, inr: { totalPaise: 450_000, taxPaise: 50_000, serviceFeePaise: 0 }, slices: [{ segments: [{ flightNumber: "SURYA 101", departLocal: `${DAY}T10:00`, durationMin: 165 }] }] });
    expect(await search({ slices: [{ from: "DEL", to: "BLR", date: DAY }] })).toEqual([]);
    expect(await search({ cabin: "business" })).toEqual([]);
    expect((await call(publicOps, ctx(null), "flightConfig"))).toMatchObject({ booking: { ready: true, canBook: true, onlySurya: true }, tracking: { ready: true, onlySurya: true } });
  });
  it("is changed by operations staff only, and refuses impossible times", async () => {
    await expect(save({}, true, ctx("help", "support"))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(save({}, true, ctx("asha"))).rejects.toMatchObject({ code: "permission-denied" });
    await expect(save({ arriveTime: "10:20" })).rejects.toThrow("Check the arrival time");
    await save();
    await expect(save()).rejects.toThrow("already exists");
  });
  it("loads the draft for staff to check: never on sale, unseen by customers, and nothing of theirs replaced", async () => {
    await save({ number: "301", arriveTime: "13:00", onSale: true });
    const dates = { region: "India", firstDate: todayIST(), lastDate: addDays(DAY, 30) };
    await expect(call(adminOps, ctx("help", "support"), "loadSuryaDraft", dates)).rejects.toMatchObject({ code: "permission-denied" });
    await expect(call(adminOps, boss, "loadSuryaDraft", { ...dates, firstDate: addDays(todayIST(), -1) })).rejects.toThrow("has passed");
    expect(await call(adminOps, boss, "loadSuryaDraft", dates)).toEqual({ added: 19 });
    expect(await call(adminOps, boss, "loadSuryaDraft", dates)).toEqual({ added: 0 });
    const { flights } = await call(adminOps, boss, "listSuryaFlights");
    expect(flights.filter((f: any) => f.onSale).map((f: any) => [f.number, f.arriveTime])).toEqual([["301", "13:00"]]);
    expect(await search({ slices: [{ from: "BLR", to: "IXE", date: DAY }] })).toEqual([]);
    expect((await call(publicOps, ctx(null), "trackFlight", { flight: "SURYA 101" })).flights).toEqual([]);
    await expect(call(publicOps, ctx(null), "trackFlightDetail", { id: `surya-101-${todayIST()}` })).rejects.toThrow("not found");
  });
  it("can be searched often from one connection, while an outside airline is asked at most 20 times in ten minutes", async () => {
    await save();
    let asked = 0;
    const paid = { id: "other", live: true, search: async () => { asked += 1; return []; } } as any;
    const now = Date.now();
    const from = (ip: string) => call(publicOps, { ...ctx(null, null, now), ip }, "searchFlights", { slices: [{ from: "BLR", to: "DEL", date: DAY }], adults: 1 });
    process.env.DISABLE_RATE_LIMIT = "false";
    try {
      for (let i = 0; i < 30; i++) expect((await from("10.0.0.1")).offers).toHaveLength(1);
      setFlightProvider(paid);
      for (let i = 0; i < 25; i++) expect((await from("10.0.0.2")).offers).toHaveLength(1);
      expect(asked).toBe(20);
    } finally {
      process.env.DISABLE_RATE_LIMIT = "true";
      setFlightProvider(null);
    }
  }, 30_000);
  it("loads the flights abroad by region, and opens and closes many at once", async () => {
    const dates = { firstDate: todayIST(), lastDate: addDays(todayIST(), 60) };
    const regions = ["Asia", "Europe", "Africa", "Americas", "Oceania"];
    let added = 0;
    for (const region of regions) added += (await call(adminOps, boss, "loadSuryaDraft", { ...dates, region })).added;
    expect(added).toBe(356);
    const date = addDays(todayIST(), 20);
    const find = () => search({ slices: [{ from: "BLR", to: "LHR", date }] });
    await expect(find()).rejects.toThrow("not configured");
    await expect(call(adminOps, ctx("help", "support"), "openSuryaFlights", { numbers: ["2061"], open: true })).rejects.toMatchObject({ code: "permission-denied" });
    const numbers = (await call(adminOps, boss, "listSuryaFlights")).flights.map((f: any) => f.number);
    expect(await call(adminOps, boss, "openSuryaFlights", { numbers, open: true })).toEqual({ changed: 356 });
    expect(await find()).toMatchObject([{ documentsRequired: true, freeCancelHours: 48, slices: [{ segments: [{ flightNumber: "SURYA 2061" }] }] }]);
    // Peru is reached through Madrid, by one search.
    const lima = (await Promise.all([1, 2, 3, 4, 5, 6, 7].map((n) => search({ slices: [{ from: "BLR", to: "LIM", date: addDays(date, n - 1) }] })))).flat();
    expect(lima.length).toBeGreaterThan(0);
    expect(lima[0].slices[0].segments.map((g: any) => g.to.iata)).toEqual(["MAD", "LIM"]);
    const trip = (await Promise.all([1, 2, 3, 4, 5, 6, 7].map((n) => search({ slices: [{ from: "BLR", to: "MAD", date: addDays(date, n - 1) }, { from: "MAD", to: "LIM", date: addDays(date, n) }] })))).flat();
    expect(trip.length).toBeGreaterThan(0);
    expect(await call(adminOps, boss, "openSuryaFlights", { numbers: ["2061", "2062"], open: false })).toEqual({ changed: 2 });
    expect(await find()).toEqual([]);
  }, 60_000);
  it("keeps the times of a flight that has passengers", async () => {
    await save();
    await pay(await book((await search())[0]));
    await expect(save({ departTime: "11:00", arriveTime: "13:45" }, false)).rejects.toThrow("Passengers are booked");
    await expect(save({ lastDate: addDays(DAY, -1) }, false)).rejects.toThrow("Passengers are booked");
    await save({ cabins: [{ ...flight().cabins[0], farePaise: 500_000 }] }, false);
    expect((await search())[0].inr.totalPaise).toBe(550_000);
  });
});

describe("seats and tickets", () => {
  it("are kept while paying, never sold twice, and confirmed by Surya's own order", async () => {
    await save();
    const offer = (await search())[0];
    const two = (await search({ adults: 2 }))[0];
    const tries = await Promise.allSettled(["a", "b", "c", "d"].map((u) => book(offer, u)));
    const ok = tries.filter((t) => t.status === "fulfilled");
    expect(ok).toHaveLength(2);
    expect(await search()).toEqual([]);
    await expect(book(two, "e", [person(), person("adult_2", "Uma")])).rejects.toThrow("not enough seats");
    const first = (ok[0] as PromiseFulfilledResult<string>).value;
    // The fare a customer was shown holds while they pay, even if staff raise it.
    await save({ cabins: [{ ...flight().cabins[0], farePaise: 900_000 }] }, false);
    expect(await pay(first, (await doc(first)).uid)).toEqual({ status: "CONFIRMED" });
    const b = await doc(first);
    expect(b).toMatchObject({ provider: "surya", fare: { totalPaise: 450_000 }, order: { ticketed: true } });
    expect(b.order.airlinePnr).toMatch(/^[A-Z0-9]{6}$/);
    expect(b.passengers[0].ticketNumber).toBe(`SURYA-${b.order.airlinePnr}-1`);
    expect((await day()).cabins[0]).toMatchObject({ sold: 1, held: 1 });
  });
  it("come free when the time to pay has passed, and a late payment without seats is refunded", async () => {
    await save({ cabins: [{ ...flight().cabins[0], seats: 1 }] });
    const id = await book((await search())[0], "slow");
    expect(await search()).toEqual([]);
    const ref = db().collection("suryaDepartures").doc(`101_${DAY}`);
    const d = (await ref.get()).data()!;
    await ref.set({ ...d, holds: { [id]: { ...d.holds[id], until: Date.now() - 1 } } });
    expect(await pay(await book((await search())[0], "quick"), "quick")).toEqual({ status: "CONFIRMED" });
    expect(await pay(id, "slow")).toEqual({ status: "FAILED" });
    expect(await doc(id)).toMatchObject({ paymentStatus: "REFUND_PENDING", refund: { amountPaise: 450_000 }, failureReason: expect.stringContaining("seats were sold") });
  });
  it("are given back with the refund the fare allows", async () => {
    await save();
    const soon = (await search({ slices: [{ from: "BLR", to: "DEL", date: addDays(todayIST(), 6) }] }))[0];
    expect(soon.freeCancelHours).toBeUndefined(); // booked less than 7 days ahead
    const id = await book(soon);
    await pay(id);
    expect((await call(customerOps, ctx("asha"), "getFlightBooking", { id })).booking.freeCancelUntil).toBeNull();
    const q = await call(customerOps, ctx("asha"), "quoteFlightCancellation", { id });
    expect(q.refundPaise).toBe(350_000);
    expect(await call(customerOps, ctx("asha"), "cancelFlightBooking", { id, quoteId: q.quoteId })).toEqual({ status: "CANCELLED" });
    expect(await doc(id)).toMatchObject({ status: "CANCELLED", refund: { amountPaise: 350_000 } });
    expect((await day(addDays(todayIST(), 6))).cabins[0]).toMatchObject({ sold: 0, held: 0 });
  });
  it("are refunded in full within 48 hours of booking, even on a fare without refunds, and not after", async () => {
    await save({ refund: { allowed: false, feePaise: 0, untilHours: 0 } });
    const o = (await search({ slices: [{ from: "BLR", to: "DEL", date: addDays(todayIST(), 7) }] }))[0];
    expect(o).toMatchObject({ refund: { allowed: false }, freeCancelHours: 48 });
    const [a, b] = [await book(o), await book(o, "ravi")];
    await pay(a);
    await pay(b, "ravi");
    const { booking } = await call(customerOps, ctx("asha"), "getFlightBooking", { id: a });
    expect(Math.abs(booking.freeCancelUntil - Date.now() - 48 * 3600_000)).toBeLessThan(60_000);
    const q = await call(customerOps, ctx("asha"), "quoteFlightCancellation", { id: a });
    expect(q.refundPaise).toBe(450_000);
    expect(await call(customerOps, ctx("asha"), "cancelFlightBooking", { id: a, quoteId: q.quoteId })).toEqual({ status: "CANCELLED" });
    expect(await doc(a)).toMatchObject({ refund: { amountPaise: 450_000 } });
    await db().collection("suryaOrders").doc(`srf_${b}`).update({ freeCancelUntil: Date.now() - 1 });
    expect((await call(customerOps, ctx("ravi"), "quoteFlightCancellation", { id: b })).refundPaise).toBe(0);
  });
  it("paid by UPI get their PNR and e-ticket when staff approve, even a day later, and the seat comes back if they reject", async () => {
    await save({ cabins: [{ ...flight().cabins[0], seats: 1 }] });
    await onLiveSite(async () => {
      const seat = async () => (await day()).cabins[0];
      const send = async (n: number) => { const [o] = await search(); const id = await book(o); await call(paymentOps, ctx("asha"), "submitFlightUpi", { id, utr: String(Date.now() + n).slice(-12).padStart(12, "7") }); return id; };
      const first = await send(1);
      expect([(await doc(first)).status, await seat()]).toMatchObject(["PAYMENT_REVIEW", { held: 1, sold: 0 }]);
      const waiting = (await call(adminOps, boss, "getAviationBooking", { id: first })).payments;
      expect(waiting).toMatchObject([{ status: "AWAITING_VERIFICATION", utr: expect.stringMatching(/^\d{12}$/) }]);
      await expect(call(adminOps, ctx("help", "support"), "reviewFlightUpi", { id: first, decision: "approve" })).rejects.toMatchObject({ code: "permission-denied" });
      // The fare shown to the customer ran out long ago, but the seat was kept for them.
      await db().collection("flightBookings").doc(first).update({ "offer.expiresAt": Date.now() - 86_400_000, expiresAt: Date.now() - 86_400_000 });
      expect(await call(adminOps, boss, "reviewFlightUpi", { id: first, decision: "approve" })).toEqual({ status: "CONFIRMED" });
      expect((await call(customerOps, ctx("asha"), "getFlightBooking", { id: first })).booking).toMatchObject({ status: "CONFIRMED", ticketed: true, airlinePnr: expect.stringMatching(/^[A-Z0-9]{6}$/) });
      expect(await seat()).toMatchObject({ held: 0, sold: 1 });
      await save({ cabins: [{ ...flight().cabins[0], seats: 2 }] }, false);
      const second = await send(2);
      await db().collection("flightBookings").doc(second).update({ "offer.expiresAt": Date.now() - 1 });
      expect(await call(adminOps, boss, "reviewFlightUpi", { id: second, decision: "reject" })).toEqual({ status: "EXPIRED" });
      expect(await seat()).toMatchObject({ held: 0, sold: 1 });
    });
  });
  it("with a change are one ticket: all its flights are held, sold, refunded and given back together", async () => {
    const seats = (n: number, farePaise: number, more: object[] = []) => [{ ...flight().cabins[0], seats: n, farePaise, taxPaise: 0 }, ...more];
    const date = addDays(todayIST(), 10);
    await save({ number: "11", from: "IXE", to: "BLR", departTime: "08:00", arriveTime: "09:10", cabins: seats(5, 300_000) });
    await save({ number: "12", from: "BLR", to: "LHR", departTime: "12:00", arriveTime: "17:00", cabins: seats(1, 3_000_000, [{ ...flight().cabins[0], cabin: "business", seats: 4, farePaise: 9_000_000, taxPaise: 0 }]), refund: { allowed: true, feePaise: 500_000, untilHours: 48 } });
    await save({ number: "13", from: "BLR", to: "LHR", departTime: "09:50", arriveTime: "14:50", lastDate: date, cabins: seats(9, 1_000_000) }); // only 40 minutes to change
    const find = (o: object = {}) => search({ slices: [{ from: "IXE", to: "LHR", date }], ...o });
    const [o, ...rest] = await find();
    expect(rest).toEqual([]);
    expect(o).toMatchObject({ inr: { totalPaise: 3_300_000 }, documentsRequired: true, refund: { penalty: { amount: "5000.00" } }, slices: [{ from: { iata: "IXE" }, to: { iata: "LHR" }, segments: [{ flightNumber: "SURYA 11" }, { flightNumber: "SURYA 12" }] }] });
    expect(await find({ maxStops: 0 })).toEqual([]);
    // Business where there is one, economy on the way to it.
    expect((await find({ cabin: "business" }))[0]).toMatchObject({ inr: { totalPaise: 9_300_000 }, slices: [{ segments: [{ cabin: "economy" }, { cabin: "business" }] }] });
    const passport = { number: "Z1234567", issuingCountry: "IN", expiresOn: addDays(todayIST(), 900) };
    const id = await book(o, "asha", [{ ...person(), passport } as any]);
    const left = async (n: string) => (await call(adminOps, boss, "listSuryaDepartures", { date })).departures.find((d: any) => d.number === n).cabins[0];
    expect([await left("11"), await left("12")]).toMatchObject([{ held: 1, sold: 0 }, { held: 1, sold: 0 }]);
    // The long flight is full now, so the whole trip is gone, although the short one has seats.
    expect(await find()).toEqual([]);
    expect(await pay(id)).toEqual({ status: "CONFIRMED" });
    expect([await left("11"), await left("12")]).toMatchObject([{ held: 0, sold: 1 }, { held: 0, sold: 1 }]);
    const { booking } = await call(customerOps, ctx("asha"), "getFlightBooking", { id });
    expect(booking).toMatchObject({ ticketed: true, freeCancelUntil: null, passengers: [{ ticketNumber: expect.stringContaining("SURYA-") }] });
    const q = await call(customerOps, ctx("asha"), "quoteFlightCancellation", { id });
    expect(q.refundPaise).toBe(2_800_000); // one charge for the journey, not one for each flight
    await call(customerOps, ctx("asha"), "cancelFlightBooking", { id, quoteId: q.quoteId });
    expect([await left("11"), await left("12")]).toMatchObject([{ held: 0, sold: 0 }, { held: 0, sold: 0 }]);
  });
  it("that do not run on the day asked for are offered on the nearest dates with seats", async () => {
    const one = (seats: number) => [{ ...flight().cabins[0], seats, farePaise: 2_000_000, taxPaise: 100_000 }];
    const [d0, d2, d5, d9] = [20, 22, 25, 29].map((n) => addDays(todayIST(), n)) as [string, string, string, string];
    const only = (number: string, date: string, more: object = {}) => save({ number, from: "BLR", to: "ICN", departTime: "10:00", arriveTime: "20:00", firstDate: date, lastDate: date, days: [0, 1, 2, 3, 4, 5, 6], cabins: one(2), ...more });
    await only("21", d2); await only("22", d5); await only("23", d9, { cabins: one(1) });
    await only("24", addDays(todayIST(), 21), { onSale: false });
    await save({ number: "25", from: "ICN", to: "BLR", departTime: "08:00", arriveTime: "12:00", firstDate: d9, lastDate: d9, days: [0, 1, 2, 3, 4, 5, 6], cabins: one(9) });
    const ask = (slices: object[], o: object = {}) => call(publicOps, ctx(null), "searchFlights", { slices, adults: 1, ...o });
    const out = (date: string) => ({ from: "BLR", to: "ICN", date });
    expect(await ask([out(d0)])).toMatchObject({ offers: [], otherDates: [{ slice: 0, dates: [d2, d5, d9].map((date) => ({ date, fromPaise: 2_100_000 })) }] });
    // Two people: the date with one seat is left out, and the fare is for both. A date with a flight needs no other.
    expect((await ask([out(d0)], { adults: 2 })).otherDates).toEqual([{ slice: 0, dates: [d2, d5].map((date) => ({ date, fromPaise: 4_200_000 })) }]);
    expect(await ask([out(d2)])).toMatchObject({ offers: [{ provider: "surya" }], otherDates: [] });
    // A return: only the journey without a flight, and never before the way out.
    expect((await ask([out(d5), { from: "ICN", to: "BLR", date: addDays(d5, 1) }])).otherDates).toEqual([{ slice: 1, dates: [{ date: d9, fromPaise: 2_100_000 }] }]);
    expect((await ask([{ from: "ICN", to: "BLR", date: d9 }, out(d9)])).otherDates).toEqual([]);
    expect((await ask([{ from: "ICN", to: "SYD", date: d9 }])).otherDates).toEqual([]);
  });
  it("show their status before the day, by number, by route and by date", async () => {
    const [d3, d7, d10, d14] = [3, 7, 10, 14].map((n) => addDays(todayIST(), n)) as [string, string, string, string];
    const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
    await save({ number: "1037", from: "BLR", to: "ICN", departTime: "19:10", arriveTime: "06:00", arriveDay: 1, days: [weekday(d3), weekday(d7)], firstDate: d3 });
    await save({ number: "1039", from: "BLR", to: "NRT", departTime: "19:10", arriveTime: "06:00", arriveDay: 1, days: [weekday(d3)], firstDate: d3, onSale: false });
    const ids = async (op: string, q: object) => (await call(publicOps, ctx(null), op, q)).flights.map((f: any) => f.id);
    const next = [d3, d7, d10].map((d) => `surya-1037-${d}`);
    expect(await ids("trackFlight", { flight: "SURYA1037" })).toEqual(next);
    expect(await ids("flightsOnRoute", { from: "BLR", to: "ICN" })).toEqual(next);
    expect((await call(publicOps, ctx(null), "trackFlightDetail", { id: `surya-1037-${d14}` })).flight).toMatchObject({ flightNumber: "SURYA 1037", state: "SCHEDULED", position: null });
    expect(await ids("trackFlight", { flight: "SURYA1039" })).toEqual([]); // not open for booking
  });
  it("can be booked today for a first day that is still to come", async () => {
    const first = addDays(todayIST(), 2);
    await save({ firstDate: first });
    expect(await search({ slices: [{ from: "BLR", to: "DEL", date: addDays(first, -1) }] })).toEqual([]);
    const id = await book((await search({ slices: [{ from: "BLR", to: "DEL", date: first }] }))[0]);
    expect(await pay(id)).toEqual({ status: "CONFIRMED" });
  });
  it("need a passport on a flight abroad", async () => {
    await save({ number: "201", to: "DXB", departTime: "10:00", arriveTime: "12:30" });
    const o = (await search({ slices: [{ from: "BLR", to: "DXB", date: DAY }] }))[0];
    expect(o).toMatchObject({ documentsRequired: true, slices: [{ durationMin: 240 }] });
    await expect(book(o)).rejects.toThrow("passport");
  });
  it("of a cancelled departure are refunded in full, once", async () => {
    await save();
    const id = await book((await search())[0]);
    await pay(id);
    const gone = () => call(adminOps, boss, "cancelSuryaDeparture", { number: "101", date: DAY, reason: "Aircraft not available", confirm: "CANCEL" });
    await expect(call(adminOps, ctx("x", "support"), "cancelSuryaDeparture", { number: "101", date: DAY, reason: "no", confirm: "CANCEL" })).rejects.toMatchObject({ code: "permission-denied" });
    expect(await gone()).toEqual({ refunded: 1, toCheck: [] });
    await gone();
    expect(await doc(id)).toMatchObject({ status: "CANCELLED", refund: { amountPaise: 450_000 } });
    expect((await db().collection("refunds").where("bookingId", "==", id).get()).size).toBe(1);
    expect(await search()).toEqual([]);
    expect((await call(publicOps, ctx(null), "trackFlightDetail", { id: `surya-101-${DAY}` })).flight.state).toBe("CANCELLED");
  });
});

describe("the day of travel", () => {
  const today = todayIST();
  const at = (hhmm: string) => Date.parse(`${today}T${hhmm}:00+05:30`);
  const track = async (now: number) => (await call(publicOps, ctx(null, null, now), "trackFlight", { flight: "surya 101" })).flights.find((f: any) => f.id === `surya-101-${today}`);
  it("shows only what staff and the aircraft reported", async () => {
    await save();
    expect(await track(at("09:00"))).toMatchObject({ state: "SCHEDULED", position: null });
    // The clock alone never sends a flight off.
    expect(await track(at("11:00"))).toMatchObject({ state: "UNKNOWN", statusText: "No report yet", position: null });
    const place = (lat: number, lon: number, now: number, alt: number | null = 30_000) => call(adminOps, ctx("boss", "ops_admin", now), "reportSuryaPosition", { number: "101", date: today, lat, lon, altitudeFt: alt, speedKt: 430, heading: 5 });
    await expect(place(14, 77.6, at("10:20"))).rejects.toThrow("left the gate first");
    await update({ delayMin: 20, fromGate: "7" }, today, at("09:30"));
    expect(await track(at("09:31"))).toMatchObject({ departureDelayMin: 20, origin: { gate: "7", terminal: "1" }, gateOut: { estimated: at("10:20") } });
    await update({ step: "LEFT_GATE", fromGate: "7" }, today, at("10:21"));
    await update({ step: "TOOK_OFF", fromGate: "7" }, today, at("10:33"));
    await place(14, 77.6, at("10:40"), 20_000);
    await place(14.2, 77.6, at("10:42"), 24_000);
    await expect(place(28, 77, at("10:43"))).rejects.toThrow("too far");
    const d = await call(publicOps, ctx(null, null, at("10:43")), "trackFlightDetail", { id: `surya-101-${today}` });
    expect(d).toMatchObject({ freshness: "LIVE", source: "Surya Airlines operations", flight: { state: "EN_ROUTE", departureDelayMin: 21, arrivalDelayMin: null, takeOff: { actual: at("10:33") }, position: { lat: 14.2, verticalSpeedFpm: 2000, trend: "climbing", measured: true } } });
    expect(d.track).toHaveLength(2);
    expect((await call(publicOps, ctx(null, null, at("10:50")), "trackFlightDetail", { id: `surya-101-${today}` })).freshness).toBe("RECENT");
    expect((await call(publicOps, ctx(null, null, at("10:43")), "flightsInAir", { airline: "SURYA" })).flights).toHaveLength(1);
    const board = await call(publicOps, ctx(null, null, at("10:43")), "flightBoard", { airport: "DEL", kind: "arrivals" });
    expect(board).toMatchObject({ onlySurya: true, flights: [{ flightNumber: "SURYA 101" }] });
    await expect(call(publicOps, ctx(null), "trackFlight", { flight: "AI101" })).rejects.toThrow("not configured");
    await expect(place(14.4, 77.6, at("10:44")).then(() => call(adminOps, ctx("asha"), "reportSuryaPosition", { number: "101", date: today, lat: 1, lon: 1, altitudeFt: null, speedKt: null, heading: null }))).rejects.toMatchObject({ code: "permission-denied" });
  });
  it("tells passengers about a delay", async () => {
    await save();
    const id = await book((await search({ slices: [{ from: "BLR", to: "DEL", date: addDays(today, 1) }] }))[0]);
    await pay(id);
    await update({ delayMin: 45 }, addDays(today, 1));
    const now = Date.parse(`${addDays(today, 1)}T08:00:00+05:30`);
    await watchFlights(now);
    await watchFlights(now + 60_000);
    const told = (await db().collection("flightNotices").where("bookingId", "==", id).get()).docs.map((d) => d.data().news);
    expect(told.filter((n) => n === "delay")).toHaveLength(1);
  });
});
