/** Flight booking from offer to e-ticket and refund against the emulators, with a stand-in for the airline supplier. */
process.env.GCLOUD_PROJECT ||= "demo-surya-flights";
process.env.DISABLE_RATE_LIMIT = "true";
process.env.FLIGHT_DATA_KEY = Buffer.alloc(32, 5).toString("base64");
delete process.env.PAYMENT_MODE;
delete process.env.EMAIL_PROVIDER;

import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../lib/firebase";
import { dispatch } from "../lib/dispatcher";
import type { CallContext } from "../lib/context";
import { adminOps, customerOps, paymentOps, publicOps } from "../api";
import { flightUpkeep, recordFlightPayment } from "../flights/bookings";
import { mapOffer } from "../flights/booking/duffel";
import { ProviderError, type Cancellation, type FlightBookingProvider, type OrderRequest, type ProviderOrder } from "../flights/booking/provider";
import { setFlightProvider } from "../flights/search";
import { forgetFlightSettings } from "../flights/settings";
import { setAeroFetch } from "../flights/tracking/aeroapi";
import { clearFlightCache } from "../flights/tracking/service";
import { forgetUsage } from "../flights/usage";
import { handleDuffelWebhook } from "../flights/webhook";
import { handleRazorpayWebhook } from "../payments/service";
import { ADMIN_ROLES, type AdminRole } from "../shared";
import { duffelOffer } from "../flights/__tests__/sample";

let seq = 0;
const ctx = (uid: string | null, role: AdminRole | null = null, now = Date.now()): CallContext => ({ uid, email: uid ? `${uid}@example.com` : null, emailVerified: true, role, ip: "127.0.0.1", now });
const call = <T = any>(ops: typeof publicOps, c: CallContext, op: string, data: unknown = {}) => dispatch(ops, c, { op, data }) as Promise<T>;
const boss = ctx("boss", "super_admin");
const PASSPORT = "Z7654321";
const person = { offerPassengerId: "pas_1", title: "ms", givenName: "Asha", familyName: "Rao", bornOn: "1990-01-01", gender: "f", nationality: "IN", passport: { number: PASSPORT, issuingCountry: "IN", expiresOn: "2035-01-01" }, travellerId: null };

/** The stand-in supplier: what it is asked, and what it does next. */
const air = {
  live: false,
  offer: {} as Parameters<typeof duffelOffer>[0],
  found: [] as Parameters<typeof duffelOffer>[0][],
  orders: [] as { request: OrderRequest; order: ProviderOrder }[],
  fail: null as ProviderError | null,
  lost: false,
  tickets: true,
  cancelLost: false,
  refund: { amount: "60.00", currency: "USD" } as Cancellation["refund"],
};
const makeOrder = (r: OrderRequest): ProviderOrder => ({ id: `ord_${++seq}`, live: air.live, bookingReference: "ABC123", cancelledAt: null, metadata: r.metadata, tickets: air.tickets ? r.passengers.map((p, i) => ({ number: `176-${i + 1}`, passengerIds: [p.id] })) : [], passengers: r.passengers, total: r.total, scheduleChange: false, slices: [] });
const supplier = (): FlightBookingProvider => ({
  id: "duffel",
  live: air.live,
  search: async () => air.found.map((o) => mapOffer(duffelOffer({ ...o, live: air.live }))),
  getOffer: async (id) => (air.offer!.id === "gone" ? Promise.reject(new ProviderError("This fare is no longer available. Please search again.", "offer_no_longer_available", false)) : mapOffer(duffelOffer({ ...air.offer, id, live: air.live }))),
  createOrder: async (r) => {
    await new Promise((f) => setTimeout(f, 30));
    if (air.fail) throw air.fail;
    const order = makeOrder(r);
    air.orders.push({ request: r, order });
    if (air.lost) throw new ProviderError("no answer", "no_answer", true);
    return order;
  },
  getOrder: async (id) => air.orders.find((o) => o.order.id === id)!.order,
  findOrder: async (booking) => air.orders.find((o) => o.order.metadata.surya_booking === booking)?.order ?? null,
  quoteCancellation: async (orderId) => ({ id: `cancel_${orderId}`, orderId, refund: air.refund, expiresAt: Date.now() + 600_000, confirmedAt: null }),
  confirmCancellation: async (id) => {
    const o = air.orders.find((x) => `cancel_${x.order.id}` === id)!.order;
    o.cancelledAt = Date.now();
    if (air.cancelLost) throw new ProviderError("no answer", "no_answer", true);
    return { id, orderId: o.id, refund: air.refund, expiresAt: null, confirmedAt: Date.now() };
  },
});
const settings = (o: object = {}) => db().collection("appSettings").doc("flights").set({ salesEnabled: true, rates: { USD: { rate: 90, setAt: Date.now() } }, rateMaxAgeHours: 72, marginPercent: 0, serviceFeePaise: 10_000, ...o }).then(forgetFlightSettings);
const TOTAL = 900_000 + 10_000;
const input = (o: object = {}) => ({ offerId: "off_live1", passengers: [person], contact: { email: "asha@example.com", phone: "+919876543210" }, services: [], acceptedTotalPaise: TOTAL, idempotencyKey: `flight-key-${Date.now()}-${++seq}`, emailUpdates: true, ...o });
const start = async (uid = "asha", o: object = {}) => (await call(customerOps, ctx(uid), "createFlightBooking", input(o))).id as string;
const doc = async (id: string) => (await db().collection("flightBookings").doc(id).get()).data()!;
const rows = async (c: string, id: string) => (await db().collection(c).where("bookingId", "==", id).get()).docs.map((d) => d.data());
const pay = (id: string, uid = "asha") => call(paymentOps, ctx(uid), "completeFlightTestPayment", { id, outcome: "success" });
/** The live site: no emulator flag, so test payments do not exist. The database connection is already open. */
async function onLiveSite<T>(work: () => Promise<T>): Promise<T> {
  const host = process.env.FIRESTORE_EMULATOR_HOST;
  delete process.env.FIRESTORE_EMULATOR_HOST;
  try {
    return await work();
  } finally {
    process.env.FIRESTORE_EMULATOR_HOST = host;
  }
}

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error("FIRESTORE_EMULATOR_HOST not set");
  await settings();
});
beforeEach(async () => {
  Object.assign(air, { live: false, offer: {}, found: [], orders: [], fail: null, lost: false, tickets: true, cancelLost: false, refund: { amount: "60.00", currency: "USD" } });
  setFlightProvider(supplier());
  await settings();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
afterAll(() => { setFlightProvider(undefined); setAeroFetch(null); });
const goLive = () => { air.live = true; setFlightProvider(supplier()); };

describe("a booking", () => {
  it("is confirmed only by the airline order, and then has its PNR and e-ticket", async () => {
    const id = await start();
    expect(await doc(id)).toMatchObject({ status: "AWAITING_PAYMENT", fare: { totalPaise: TOTAL } });
    expect(air.orders).toHaveLength(0);
    expect(await pay(id)).toEqual({ status: "CONFIRMED" });
    const { booking } = await call(customerOps, ctx("asha"), "getFlightBooking", { id });
    expect(booking).toMatchObject({ status: "CONFIRMED", airlinePnr: "ABC123", ticketed: true, passengers: [{ name: "Asha Rao", ticketNumber: "176-1", document: "••••321" }] });
    expect(air.orders[0]!.request).toMatchObject({ total: { amount: "100.00", currency: "USD" }, passengers: [{ givenName: "Asha", passport: null }] });
  });
  it("stays unticketed until the airline issues the ticket, and the webhook brings it", async () => {
    air.tickets = false;
    const id = await start();
    await pay(id);
    expect((await call(customerOps, ctx("asha"), "getFlightBooking", { id })).booking).toMatchObject({ status: "CONFIRMED", ticketed: false });
    const o = air.orders[0]!.order;
    o.tickets = [{ number: "176-9", passengerIds: ["pas_1"] }];
    vi.stubEnv("DUFFEL_WEBHOOK_SECRET", "hook");
    const body = Buffer.from(JSON.stringify({ idempotency_key: `evt-${id}`, type: "order.updated", data: { object: { id: o.id } } }));
    const sig = `t=1,v1=${createHmac("sha256", "hook").update("1.").update(body).digest("hex")}`;
    expect(await handleDuffelWebhook(body, "t=1,v1=bad")).toMatchObject({ status: 401 });
    expect((await doc(id)).order.ticketed).toBe(false);
    expect(await handleDuffelWebhook(body, sig)).toEqual({ status: 200, message: "applied" });
    expect(await handleDuffelWebhook(body, sig)).toEqual({ status: 200, message: "already handled" });
    expect((await doc(id)).order.ticketed).toBe(true);
  });
  it("without an airline reference is not confirmed", async () => {
    const real = supplier();
    setFlightProvider({ ...real, createOrder: async (r) => ({ ...(await real.createOrder(r)), bookingReference: null }) });
    const id = await start();
    await pay(id);
    expect((await doc(id)).status).toBe("NEEDS_REVIEW");
  });
  it("cannot be set up with a wrong price, a stale rate, closed sales or no secure storage", async () => {
    await expect(start("asha", { acceptedTotalPaise: 100 })).rejects.toThrow("The price is now");
    await settings({ rates: { USD: { rate: 90, setAt: Date.now() - 80 * 3600_000 } } });
    await expect(start()).rejects.toThrow("Prices in rupees");
    await settings({ salesEnabled: false });
    await expect(start()).rejects.toThrow("not opened yet");
    await settings();
    vi.stubEnv("FLIGHT_DATA_KEY", "");
    await expect(start()).rejects.toThrow("Secure passenger storage");
  });
  it("made twice with the same key is one booking", async () => {
    const i = input();
    const [a, b] = await Promise.all([call(customerOps, ctx("asha"), "createFlightBooking", i), call(customerOps, ctx("asha"), "createFlightBooking", i)]);
    expect(a).toEqual(b);
  });
});

describe("payment", () => {
  it("sent several times at once makes one airline order; a second payment is refunded", async () => {
    const id = await start();
    const p = { provider: "demo" as const, orderId: null, paymentId: `P-${id}`, amountPaise: TOTAL };
    await Promise.all([1, 2, 3].map(() => recordFlightPayment(id, p)));
    expect(air.orders).toHaveLength(1);
    await recordFlightPayment(id, { ...p, paymentId: `P2-${id}` });
    expect(air.orders).toHaveLength(1);
    expect(await rows("refunds", id)).toMatchObject([{ reason: "DUPLICATE_PAYMENT", amountPaise: TOTAL, status: "PENDING" }]);
    expect((await doc(id)).status).toBe("CONFIRMED");
  });
  it("of the wrong amount buys nothing", async () => {
    const id = await start();
    await recordFlightPayment(id, { provider: "demo", orderId: null, paymentId: `W-${id}`, amountPaise: 100 });
    expect(air.orders).toHaveLength(0);
    expect(await doc(id)).toMatchObject({ status: "FAILED", paymentStatus: "REFUND_PENDING", refund: { amountPaise: 100 } });
  });
  it("made for a test never reaches a live airline", async () => {
    const id = await start();
    goLive();
    await pay(id);
    expect(air.orders).toHaveLength(0);
    expect((await doc(id)).status).toBe("FAILED");
    await expect(start()).rejects.toThrow("test mode"); // live airline, test payments
    expect((await rows("refunds", id))[0]).toMatchObject({ reason: "MODE_MISMATCH" });
  });
  it("cannot be faked on the live site, where practice flights are hidden too", async () => {
    goLive();
    const id = await onLiveSite(() => start());
    await expect(onLiveSite(() => pay(id))).rejects.toThrow("not available");
    air.live = false;
    setFlightProvider(supplier());
    await onLiveSite(async () => {
      await expect(call(publicOps, ctx(null), "getFlightOffer", { offerId: "off_live1" })).rejects.toThrow("not configured");
      expect((await call(publicOps, boss, "getFlightOffer", { offerId: "off_live1" })).offer.live).toBe(false);
    });
  });
  it("by UPI books only after staff find the money, and is recorded once", async () => {
    goLive();
    await onLiveSite(async () => {
      const id = await start();
      const utr = String(Date.now()).slice(-12).padStart(12, "4");
      await call(paymentOps, ctx("asha"), "submitFlightUpi", { id, utr });
      expect([(await doc(id)).status, air.orders.length]).toEqual(["PAYMENT_REVIEW", 0]);
      const other = await start("ravi");
      await expect(call(paymentOps, ctx("ravi"), "submitFlightUpi", { id: other, utr })).rejects.toThrow("already been submitted");
      await expect(call(adminOps, ctx("helper", "support"), "reviewFlightUpi", { id, decision: "approve" })).rejects.toThrow();
      await Promise.allSettled([1, 2].map(() => call(adminOps, boss, "reviewFlightUpi", { id, decision: "approve" })));
      expect([(await doc(id)).status, air.orders.length]).toEqual(["CONFIRMED", 1]);
      expect(await rows("payments", id)).toMatchObject([{ status: "CAPTURED", utr, amountPaise: TOTAL, reviewedBy: "boss" }]);
      await expect(call(adminOps, boss, "reviewFlightUpi", { id, decision: "reject" })).rejects.toThrow("no payment waiting");
    });
  });
  it("approved after the fare expired buys the same flight again, or is refunded", async () => {
    goLive();
    await onLiveSite(async () => {
      for (const [n, amount, status] of [[1, "100.00", "CONFIRMED"], [2, "101.00", "FAILED"]] as const) {
        air.offer = {};
        const id = await start();
        await call(paymentOps, ctx("asha"), "submitFlightUpi", { id, utr: `55555555${String(seq).padStart(3, "0")}${n}` });
        air.offer = { id: "gone" };
        air.found = [{ id: "off_new", amount, passengers: [{ id: "pas_new", type: "adult", age: null }] }];
        await call(adminOps, boss, "reviewFlightUpi", { id, decision: "approve" });
        expect((await doc(id)).status).toBe(status);
      }
      expect(air.orders.map((o) => [o.request.offerId, o.request.passengers[0]!.id])).toEqual([["off_new", "pas_new"]]);
    });
  });
  it("by Razorpay counts only with a good signature and captured money", async () => {
    vi.stubEnv("PAYMENT_MODE", "razorpay");
    vi.stubEnv("RAZORPAY_KEY_ID", "rzp_test_x");
    vi.stubEnv("RAZORPAY_KEY_SECRET", "sec");
    vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", "hook");
    goLive();
    const id = await start();
    const orderId = `order_${id.slice(-10)}`;
    let status = "authorized";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("/orders") ? { id: orderId } : { id: "pay_1", order_id: orderId, amount: TOTAL, currency: "INR", status }), { status: 200 })));
    expect(await call(paymentOps, ctx("asha"), "createFlightPaymentOrder", { id })).toMatchObject({ mode: "razorpay", orderId, amountPaise: TOTAL, demo: false });
    const v = (sig: string) => call(paymentOps, ctx("asha"), "verifyFlightPayment", { id, razorpayOrderId: orderId, razorpayPaymentId: `pay_${id.slice(-8)}`, razorpaySignature: sig });
    const good = createHmac("sha256", "sec").update(`${orderId}|pay_${id.slice(-8)}`).digest("hex");
    await expect(v("0".repeat(64))).rejects.toThrow("verification failed");
    await v(good);
    expect([(await doc(id)).status, air.orders.length]).toEqual(["AWAITING_PAYMENT", 0]);
    status = "captured";
    const hook = Buffer.from(JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: `pay_${id.slice(-8)}`, order_id: orderId, amount: TOTAL, status, method: "card" } } } }));
    await handleRazorpayWebhook(hook, createHmac("sha256", "hook").update(hook).digest("hex"));
    await v(good);
    expect([(await doc(id)).status, air.orders.length]).toEqual(["CONFIRMED", 1]);
    expect(await rows("payments", id)).toHaveLength(1);
  });
  it("unpaid bookings expire", async () => {
    const id = await start();
    await flightUpkeep(Date.now() + 21 * 60_000);
    expect((await doc(id)).status).toBe("EXPIRED");
  });
});

describe("when the airline does not answer clearly", () => {
  it("a refusal is refunded in full", async () => {
    air.fail = new ProviderError("This fare is no longer available.", "offer_no_longer_available", false);
    const id = await start();
    await pay(id);
    expect(await doc(id)).toMatchObject({ status: "FAILED", refund: { amountPaise: TOTAL, status: "PENDING" } });
    const refundId = (await doc(id)).refund.refundId;
    await call(adminOps, boss, "updateRefund", { refundId, action: "mark_successful" });
    expect(await doc(id)).toMatchObject({ paymentStatus: "REFUNDED", refund: { status: "SUCCESSFUL" } });
  });
  it("a lost answer is looked up and never ordered again", async () => {
    air.lost = true;
    const id = await start();
    await pay(id);
    expect([(await doc(id)).status, air.orders.length]).toEqual(["CONFIRMED", 1]);
  });
  it("staff cannot confirm it, and can refund only once the airline surely has nothing", async () => {
    air.fail = new ProviderError("no answer", "http_500", true);
    const id = await start();
    await pay(id);
    expect((await doc(id)).status).toBe("NEEDS_REVIEW");
    const resolve = (action: string, now = Date.now()) => call(adminOps, ctx("boss", "super_admin", now), "resolveFlightBooking", { id, action });
    expect(await resolve("sync")).toEqual({ status: "NEEDS_REVIEW", found: false });
    await expect(resolve("confirm")).rejects.toThrow();
    await expect(resolve("refund")).rejects.toThrow("Wait 30 minutes");
    expect(await resolve("refund", Date.now() + 31 * 60_000)).toMatchObject({ status: "FAILED" });
    expect(await rows("refunds", id)).toHaveLength(1);
  });
});

describe("cancelling", () => {
  const quote = (id: string) => call(customerOps, ctx("asha"), "quoteFlightCancellation", { id });
  const cancel = (id: string, quoteId: string) => call(customerOps, ctx("asha"), "cancelFlightBooking", { id, quoteId });
  it("refunds what the airline refunds, once", async () => {
    const id = await start();
    await pay(id);
    const q = await quote(id);
    expect(q).toMatchObject({ refundPaise: 540_000, paidPaise: TOTAL });
    await expect(cancel(id, "cancel_other")).rejects.toThrow("expired");
    await cancel(id, q.quoteId);
    await cancel(id, q.quoteId);
    expect(await doc(id)).toMatchObject({ status: "CANCELLED", refund: { amountPaise: 540_000 } });
    expect(await rows("refunds", id)).toHaveLength(1);
  });
  it("still refunds when the airline's answer was lost", async () => {
    const id = await start();
    await pay(id);
    air.cancelLost = true;
    await cancel(id, (await quote(id)).quoteId);
    expect(await doc(id)).toMatchObject({ status: "CANCELLED", refund: { amountPaise: 540_000 } });
    expect(await rows("refunds", id)).toHaveLength(1);
  });
  it("by the airline itself waits for staff to settle the refund", async () => {
    const id = await start();
    await pay(id);
    air.orders[0]!.order.cancelledAt = Date.now();
    const act = (o: object, role: AdminRole = "ops_admin") => call(adminOps, ctx("ops", role), "resolveFlightBooking", { id, ...o });
    await act({ action: "sync" });
    expect(await doc(id)).toMatchObject({ status: "CANCELLED", review: { code: "cancelled_by_airline" } });
    expect((await call(adminOps, boss, "getAviationOverview")).counts.airlineCancelled).toBeGreaterThan(0);
    await expect(act({ action: "settle", amountPaise: TOTAL + 1, note: "too much" })).rejects.toThrow("cannot be more");
    await expect(act({ action: "settle", amountPaise: TOTAL, note: "full refund" }, "support")).rejects.toThrow();
    await act({ action: "settle", amountPaise: TOTAL, note: "full refund" });
    await expect(act({ action: "settle", amountPaise: TOTAL, note: "again" })).rejects.toThrow("no airline cancellation");
    expect(await rows("refunds", id)).toMatchObject([{ reason: "CANCELLED_BY_AIRLINE", amountPaise: TOTAL }]);
  });
});

describe("who sees what", () => {
  it("nobody opens, pays or cancels another person's booking", async () => {
    const id = await start();
    for (const [ops, op, data] of [[customerOps, "getFlightBooking", { id }], [customerOps, "quoteFlightCancellation", { id }], [customerOps, "cancelFlightBooking", { id, quoteId: "cancel_x" }], [paymentOps, "createFlightPaymentOrder", { id }], [paymentOps, "submitFlightUpi", { id, utr: "123456789012" }], [paymentOps, "completeFlightTestPayment", { id, outcome: "success" }]] as const) {
      await expect(call(ops, ctx("ravi"), op, data)).rejects.toThrow("Booking not found.");
      await expect(call(ops, ctx(null), op, data)).rejects.toThrow();
    }
    expect((await call(customerOps, ctx("ravi"), "listFlightBookings")).bookings.some((b: { id: string }) => b.id === id)).toBe(false);
  });
  it("passport numbers are never stored or sent in the clear", async () => {
    const mine = ctx("meera");
    const { offerPassengerId: _o, travellerId: _t, ...p } = person;
    const saved = await call(customerOps, mine, "saveFlightTraveller", p);
    const id = await start("meera", { passengers: [{ ...person, passport: null, travellerId: saved.id }] });
    air.offer = { docs: true };
    const withDocs = await start("meera", { passengers: [{ ...person, passport: null, travellerId: saved.id }] });
    await pay(withDocs, "meera");
    expect(air.orders[0]!.request.passengers[0]!.passport?.number).toBe(PASSPORT); // the airline does get it
    const seen = [
      await call(customerOps, mine, "listFlightTravellers"), await call(customerOps, mine, "listFlightBookings"), await call(customerOps, mine, "getFlightBooking", { id }),
      await call(adminOps, boss, "getAviationBooking", { id: withDocs }), await call(adminOps, boss, "listAviationPassengers"), await call(adminOps, boss, "listAviationBookings"), await call(adminOps, boss, "getAviationLog"),
      ...(await Promise.all(["flightBookings", "flightVault", "payments", "adminAuditLogs", "flightNotices", "flightApiUsage"].map(async (c) => (await db().collection(c).get()).docs.map((d) => d.data())))),
    ];
    expect(JSON.stringify(seen)).not.toContain(PASSPORT);
    expect(JSON.stringify(seen[0])).toContain("••••321");
    await expect(call(customerOps, ctx("ravi"), "deleteFlightTraveller", { id: saved.id })).rejects.toThrow("not found");
    await expect(start("ravi", { passengers: [{ ...person, passport: null, travellerId: saved.id }] })).rejects.toThrow("not found");
  });
  it("admin operations check the role", async () => {
    const aviation = Object.entries(adminOps).filter(([k]) => /Aviation|Flight/.test(k));
    expect(aviation.length).toBeGreaterThanOrEqual(14);
    for (const [name, o] of aviation) {
      expect(Array.isArray(o.access) && o.access.every((r) => ADMIN_ROLES.includes(r)), name).toBe(true);
      await expect(call(adminOps, ctx("asha"), name, {}), name).rejects.toThrow();
    }
    const set = { salesEnabled: true, rates: { USD: 91 }, rateMaxAgeHours: 24, marginPercent: 0, serviceFeePaise: 0 };
    await expect(call(adminOps, ctx("ops", "ops_admin"), "updateFlightSettings", set)).rejects.toThrow();
    expect((await call(adminOps, boss, "updateFlightSettings", set)).rates.USD.rate).toBe(91);
  });
  it("setup steps and tokens go to staff only", async () => {
    vi.stubEnv("MAPBOX_ACCESS_TOKEN", "sk.secret");
    vi.stubEnv("MAP_PROVIDER", "mapbox");
    const open = await call(publicOps, ctx(null), "flightConfig");
    expect([open.setup, open.map.provider, open.map.mapboxToken]).toEqual([[], "openfreemap", null]);
    expect((await call(publicOps, boss, "flightConfig")).setup.length).toBeGreaterThan(0);
  });
});

describe("live flights", () => {
  const flight = { fa_flight_id: "AIC101-1-airline-1", ident: "AIC101", ident_iata: "AI101", operator_icao: "AIC", operator_iata: "AI", actual_off: new Date(Date.now() - 3600_000).toISOString(), origin: { code_iata: "DEL" }, destination: { code_iata: "BOM" }, last_position: { latitude: 22, longitude: 75, altitude: 350, timestamp: new Date(Date.now() - 30_000).toISOString(), update_type: "A" } };
  beforeEach(async () => {
    clearFlightCache();
    forgetUsage();
    for (const d of (await db().collection("flightApiUsage").get()).docs) await d.ref.delete();
  });
  it("without a provider say so, and invent nothing", async () => {
    vi.stubEnv("FLIGHTAWARE_API_KEY", "");
    await expect(call(publicOps, ctx(null), "trackFlight", { flight: "AI101" })).rejects.toThrow("not configured");
  });
  it("many viewers cost one call, an outage shows the last answer as old, and the daily limit holds", async () => {
    vi.stubEnv("FLIGHTAWARE_API_KEY", "key");
    let up = true;
    const f = vi.fn(async () => (up ? new Response(JSON.stringify({ flights: [flight] })) : new Response("{}", { status: 503 })));
    setAeroFetch(f as never);
    const track = () => call(publicOps, ctx(null), "trackFlight", { flight: "AI101" });
    const all = await Promise.all(Array.from({ length: 25 }, track));
    expect(f).toHaveBeenCalledTimes(1);
    expect(all[0]).toMatchObject({ stale: false, source: "FlightAware AeroAPI", flights: [{ flightNumber: "AI101", state: "EN_ROUTE", position: { lat: 22, measured: true } }] });
    up = false;
    const at = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(at + 90_000);
    try {
      expect(await track()).toMatchObject({ stale: true, fetchedAt: all[0].fetchedAt });
    } finally {
      vi.restoreAllMocks();
    }
    vi.stubEnv("FLIGHTAWARE_DAILY_BUDGET_USD", "0.001");
    await expect(call(publicOps, ctx(null), "trackFlight", { flight: "AI102" })).rejects.toThrow("today's limit");
  });
});
