import { createHmac } from "node:crypto";
import { jsPDF } from "jspdf";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { addDays } from "../../shared";
import { filterOffers, flightPassengerSchema, flightSearchSchema, freshness, isInternational, layovers, NO_FLIGHT_FILTERS, parseFlightNumber, passengerProblems, sortOffers, type FlightBookingView, type FlightOffer, type TrackedFlight } from "../../shared/flights";
import { buildFlightTicket } from "../../shared/flightTicketPdf";
import { sameFlights } from "../bookings";
import { duffel, isoMinutes, mapOffer, mapOrder } from "../booking/duffel";
import { changes, nextCheckMs } from "../monitor";
import { airline, airport, ensureReference, searchAirports } from "../reference/service";
import { parseCsv } from "../reference/build";
import { DEFAULT_FLIGHT_SETTINGS, rateFor, toPaise } from "../settings";
import { epochToLocal, localToEpoch } from "../time";
import { mapFlight, mapPosition } from "../tracking/aeroapi";
import { maskDocument, seal, unseal, vaultReady } from "../vault";
import { validDuffelSignature } from "../webhook";
import { duffelOffer } from "./sample";

// Usage is counted in the database, which these tests do not have.
vi.mock("../usage", () => ({ spend: async () => undefined, countError: async () => undefined }));
beforeAll(() => ensureReference());
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const offer = (o: Parameters<typeof duffelOffer>[0] = {}): FlightOffer => mapOffer(duffelOffer(o));

describe("search rules", () => {
  const q = { slices: [{ from: "blr", to: "DXB", date: "2027-03-10" }], adults: 1, childAges: [], infants: 0, cabin: "economy" };
  it("accepts one-way, return and multi-city", () => {
    expect(flightSearchSchema.parse(q).slices[0]!.from).toBe("BLR");
    expect(flightSearchSchema.safeParse({ ...q, slices: [...q.slices, { from: "DXB", to: "LHR", date: "2027-03-10" }, { from: "LHR", to: "BLR", date: "2027-04-01" }] }).success).toBe(true);
  });
  it.each([
    ["same airport", { slices: [{ from: "BLR", to: "BLR", date: "2027-03-10" }] }],
    ["dates backwards", { slices: [q.slices[0], { from: "DXB", to: "BLR", date: "2027-03-09" }] }],
    ["a date that does not exist", { slices: [{ from: "BLR", to: "DXB", date: "2027-02-30" }] }],
    ["more infants than adults", { infants: 2 }],
    ["ten people", { adults: 9, childAges: [5] }],
  ])("refuses %s", (_n, patch) => expect(flightSearchSchema.safeParse({ ...q, ...patch }).success).toBe(false));
});

describe("offers from Duffel", () => {
  it("keeps the airline's own values and adds real moments", () => {
    const o = offer({ docs: true, refund: true });
    const g = o.slices[0]!.segments[0]!;
    expect([g.flightNumber, g.aircraft, g.from.terminal, g.to.terminal, g.checkedBags, g.cabinBags]).toEqual(["ZZ0123", "Airbus A320", "2", null, 1, 1]);
    expect(new Date(g.departEpoch).toISOString()).toBe("2027-03-10T04:30:00.000Z");
    expect(new Date(g.arriveEpoch).toISOString()).toBe("2027-03-10T08:30:00.000Z");
    expect([o.total, o.refund.allowed, o.change.allowed, o.documentsRequired, o.live]).toEqual([{ amount: "100.00", currency: "USD" }, true, false, true, false]);
    expect(offer().refund.allowed).toBeNull(); // not said is not the same as "no"
    expect(isInternational(o)).toBe(true);
  });
  it("shows no logo that is not https, and reads durations", () => {
    expect(mapOffer({ ...duffelOffer(), owner: { name: "X", logo_symbol_url: "javascript:alert(1)" } }).owner.logo).toBeNull();
    expect([isoMinutes("P1DT2H26M"), isoMinutes("PT45M"), isoMinutes("soon")]).toEqual([1586, 45, null]);
  });
  it("filters and sorts without changing prices", () => {
    const a = offer({ id: "a", amount: "300.00", departing: "2027-03-10T05:00:00", arriving: "2027-03-10T07:30:00" });
    const b = offer({ id: "b", amount: "200.00", refund: true, departing: "2027-03-10T19:00:00", arriving: "2027-03-10T21:30:00" });
    const ids = (l: FlightOffer[]) => l.map((x) => x.id).join("");
    expect([ids(sortOffers([a, b], "cheapest")), ids(sortOffers([b, a], "departure"))]).toEqual(["ba", "ab"]);
    expect(ids(filterOffers([a, b], { ...NO_FLIGHT_FILTERS, refundableOnly: true }))).toBe("b");
    expect(ids(filterOffers([a, b], { ...NO_FLIGHT_FILTERS, depart: ["early"] }))).toBe("a");
    expect(ids(filterOffers([a, b], { ...NO_FLIGHT_FILTERS, airlines: ["AI"] }))).toBe("");
    expect(ids(filterOffers([a, b], { ...NO_FLIGHT_FILTERS, maxPrice: 25_000 }))).toBe("b");
  });
  it("finds waiting times and a change of airport", () => {
    const [x, y] = [offer().slices[0]!.segments[0]!, offer({ from: "DWC", to: "LHR", departing: "2027-03-10T15:00:00", arriving: "2027-03-10T19:00:00" }).slices[0]!.segments[0]!];
    expect(layovers({ ...offer().slices[0]!, segments: [x, y] })[0]).toMatchObject({ changeAirport: true });
  });
  it("a late payment may only buy the same flights for the same price or less", () => {
    const paid = offer({ refund: true });
    expect(sameFlights(paid, offer({ id: "new", refund: true }))).toBe(true);
    expect(sameFlights(paid, offer({ refund: true, amount: "99.00" }))).toBe(true);
    expect(sameFlights(paid, offer({ refund: true, amount: "100.01" }))).toBe(false);
    expect(sameFlights(paid, offer({ refund: false }))).toBe(false);
    expect(sameFlights(paid, offer({ refund: true, departing: "2027-03-10T11:00:00" }))).toBe(false);
    expect(sameFlights(paid, offer({ refund: true, flight: "0124" }))).toBe(false);
    expect(sameFlights(paid, offer({ refund: true, currency: "GBP" }))).toBe(false);
  });
  it("reads an order's PNR and e-tickets, and nothing where the airline gave nothing", () => {
    const o = mapOrder({ id: "ord_1", live_mode: true, booking_reference: "ABC123", metadata: { surya_booking: "x" }, total_amount: "1", total_currency: "USD", documents: [{ type: "electronic_ticket", unique_identifier: "176-1", passenger_ids: ["p"] }, { type: "electronic_miscellaneous_document_associated", unique_identifier: "9" }] });
    expect([o.bookingReference, o.tickets]).toEqual(["ABC123", [{ number: "176-1", passengerIds: ["p"] }]]);
    expect(mapOrder({ id: "ord_2", total_amount: "1", total_currency: "USD" })).toMatchObject({ bookingReference: null, tickets: [] });
  });
});

describe("Duffel answers", () => {
  const answer = (status: number, body: unknown) => {
    vi.stubEnv("DUFFEL_API_TOKEN", "duffel_test_abc");
    const f = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", f);
    return f;
  };
  const order = () => duffel()!.createOrder({ offerId: "off", total: { amount: "1", currency: "USD" }, passengers: [], services: [], metadata: {} });
  it.each([[202, true], [500, true], [502, true], [503, false], [422, false], [429, false]])("an order answered with %i is uncertain: %s", async (status, uncertain) => {
    answer(status, { errors: [{ code: "x", title: "t", message: "private text" }] });
    await expect(order()).rejects.toMatchObject({ uncertain });
  });
  it("no answer at all is uncertain for an order, and not for a search", async () => {
    vi.stubEnv("DUFFEL_API_TOKEN", "duffel_test_abc");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("timeout"); }));
    await expect(order()).rejects.toMatchObject({ uncertain: true });
    await expect(duffel()!.getOffer("off")).rejects.toMatchObject({ uncertain: false });
  });
  it("never repeats what the supplier wrote about a passenger", async () => {
    answer(422, { errors: [{ code: "other", title: "t", message: "JOHN SMITH P1234567" }] });
    await expect(order()).rejects.toThrow("The airline system could not complete this request.");
  });
  it("tells a test token from a live one, and nothing works without one", () => {
    vi.stubEnv("DUFFEL_API_TOKEN", "duffel_test_abc");
    expect(duffel()!.live).toBe(false);
    vi.stubEnv("DUFFEL_API_TOKEN", "duffel_live_abc");
    expect(duffel()!.live).toBe(true);
    vi.stubEnv("DUFFEL_API_TOKEN", "");
    expect(duffel()).toBeNull();
  });
});

describe("passengers", () => {
  const p = { offerPassengerId: "pas_1", title: "ms", givenName: "Asha", familyName: "Rao", bornOn: "1990-01-01", gender: "f", nationality: "IN" };
  it("checks age and passport against the whole trip", () => {
    const o = offer({ docs: true });
    const parse = (x: object) => [flightPassengerSchema.parse({ ...p, ...x })];
    expect(passengerProblems(o, parse({}), "2026-12-23")).toEqual({ "0.passport": "A passport is needed for this trip" });
    expect(passengerProblems(o, parse({ passport: { number: "P1234567", issuingCountry: "IN", expiresOn: "2027-03-01" } }), "2026-12-23")["0.passport.expiresOn"]).toBeTruthy();
    expect(passengerProblems(o, parse({ bornOn: "2020-01-01", passport: { number: "P1234567", issuingCountry: "IN", expiresOn: "2030-03-01" } }), "2026-12-23")["0.bornOn"]).toBeTruthy();
    expect(passengerProblems(o, parse({ passport: { number: "P1234567", issuingCountry: "IN", expiresOn: "2030-03-01" } }), "2026-12-23")).toEqual({});
  });
  it("refuses names and numbers an airline would not take", () => {
    expect(flightPassengerSchema.safeParse({ ...p, givenName: "आशा" }).success).toBe(false);
    expect(flightPassengerSchema.safeParse({ ...p, passport: { number: "<script>", issuingCountry: "IN", expiresOn: "2030-01-01" } }).success).toBe(false);
  });
});

describe("stored passports", () => {
  it("are unreadable without the key, elsewhere, or after a change", () => {
    vi.stubEnv("FLIGHT_DATA_KEY", Buffer.alloc(32, 7).toString("base64"));
    const s = seal({ number: "P1234567" }, "booking:1");
    expect(s).not.toContain("P1234567");
    expect(Buffer.from(s.slice(3), "base64").toString("latin1")).not.toContain("P1234567");
    expect(seal({ number: "P1234567" }, "booking:1")).not.toBe(s);
    expect(unseal(s, "booking:1")).toEqual({ number: "P1234567" });
    expect(() => unseal(s, "booking:2")).toThrow();
    expect(() => unseal(`${s.slice(0, -6)}AAAAAA`, "booking:1")).toThrow();
    vi.stubEnv("FLIGHT_DATA_KEY", Buffer.alloc(32, 8).toString("base64"));
    expect(() => unseal(s, "booking:1")).toThrow();
    vi.stubEnv("FLIGHT_DATA_KEY", "too-short");
    expect(vaultReady()).toBe(false);
    expect(() => seal({}, "x")).toThrow();
    expect(maskDocument("P1234567")).toBe("••••567");
  });
});

describe("rupee prices", () => {
  const s = { ...DEFAULT_FLIGHT_SETTINGS, rates: { USD: { rate: 90, setAt: 1_000_000_000_000 } } };
  it("need a recent rate", () => {
    expect(rateFor(s, "USD", 1_000_000_000_000 + 71 * 3600_000)?.rate).toBe(90);
    expect(rateFor(s, "USD", 1_000_000_000_000 + 73 * 3600_000)).toBeNull();
    expect(rateFor(s, "EUR", 1_000_000_000_000)).toBeNull();
    expect(rateFor(s, "INR", 0)?.rate).toBe(1);
  });
  it("round up to a whole rupee, without a rounding slip", () => {
    expect([toPaise("100.00", 90, 0), toPaise("100.01", 90, 0), toPaise("1.10", 100, 0), toPaise("100", 90, 2)]).toEqual([900_000, 900_100, 11_000, 918_000]);
  });
});

describe("webhook signature", () => {
  const raw = Buffer.from('{"id":"evt_1"}');
  const sign = (secret: string, body = raw) => `t=1616202842,v1=${createHmac("sha256", secret).update("1616202842.").update(body).digest("hex")}`;
  it("accepts only the right secret and body", () => {
    expect(validDuffelSignature(raw, sign("s"), "s")).toBe(true);
    expect(validDuffelSignature(raw, sign("other"), "s")).toBe(false);
    expect(validDuffelSignature(Buffer.from('{"id":"evt_2"}'), sign("s"), "s")).toBe(false);
    for (const h of [undefined, "", "t=1", "v1=abc", "t=1,v1="]) expect(validDuffelSignature(raw, h, "s")).toBe(false);
  });
});

describe("positions", () => {
  const now = Date.parse("2027-03-10T06:00:00Z");
  const pos = (o: object = {}) => mapPosition({ latitude: 20, longitude: 60, altitude: 350, altitude_change: "-", groundspeed: 450, heading: 280, timestamp: "2027-03-10T05:59:00Z", update_type: "A", ...o });
  it("are live only when measured and recent", () => {
    expect(pos()).toMatchObject({ altitudeFt: 35_000, trend: "level", verticalSpeedFpm: null, measured: true });
    expect(freshness(pos()!, now)).toBe("LIVE");
    expect(freshness(pos({ timestamp: "2027-03-10T05:50:00Z" })!, now)).toBe("RECENT");
    expect(freshness(pos({ timestamp: "2027-03-10T05:00:00Z" })!, now)).toBe("OLD");
    for (const update_type of ["P", "V", null]) expect(freshness(pos({ update_type })!, now)).toBe("ESTIMATED");
    expect(pos({ latitude: null })).toBeNull();
    expect(pos({ timestamp: null })).toBeNull();
  });
  it("leave empty what the provider does not know", () => {
    const f = mapFlight({ fa_flight_id: "AIC101-1", ident: "AIC101", ident_iata: "AI101", operator_icao: "AIC", scheduled_out: "2027-03-10T05:00:00Z", departure_delay: 1500, origin: { code_iata: "DEL" }, destination: null });
    expect(f).toMatchObject({ flightNumber: "AI101", state: "SCHEDULED", departureDelayMin: 25, registration: null, position: null });
    expect([f.airline.name, f.origin.city, f.origin.gate, f.destination.iata]).toEqual(["Air India", "New Delhi", null, null]);
  });
  it("read flight numbers as people type them", () => {
    expect([parseFlightNumber("ai 101"), parseFlightNumber("6E-0123"), parseFlightNumber("UAE512"), parseFlightNumber("hello"), parseFlightNumber("12345")]).toEqual([{ airline: "AI", number: "101" }, { airline: "6E", number: "123" }, { airline: "UAE", number: "512" }, null, null]);
  });
});

describe("travel-day news", () => {
  const f = (o: Partial<TrackedFlight> & object = {}) => ({ ...mapFlight({ fa_flight_id: "x", ident: "ZZ1", ident_iata: "ZZ1", scheduled_out: "2027-03-10T05:00:00Z", origin: { code_iata: "BLR" }, destination: { code_iata: "DXB" } }), ...o });
  it("is told once, and again only when it changes", () => {
    const late = f({ departureDelayMin: 40 });
    expect(changes(late, {}).map((n) => n.news)).toEqual(["delay"]);
    expect(changes(late, { delay: 40 })).toEqual([]);
    expect(changes(f({ departureDelayMin: 5 }), { delay: 40 })[0]!.text).toContain("on time again");
    expect(changes(f({ state: "EN_ROUTE" }), { state: "SCHEDULED" }).map((n) => n.news)).toEqual(["departed"]);
    expect(changes(f({ state: "EN_ROUTE" }), { state: "EN_ROUTE" })).toEqual([]);
    expect(changes(f({ state: "CANCELLED" }), {}).map((n) => n.news)).toEqual(["airlineCancelled"]);
    expect(nextCheckMs(3600_000)).toBeLessThan(nextCheckMs(10 * 3600_000));
  });
});

describe("airport data", () => {
  it("covers the airlines and airports people look for", () => {
    expect(["DEL", "BLR", "IXE", "HBX", "DXB", "SIN", "LHR", "JFK", "SYD"].filter((c) => !airport(c))).toEqual([]);
    const want: Record<string, string> = { AI: "Air India", IX: "Air India Express", "6E": "IndiGo", QP: "Akasa", SG: "SpiceJet", "9I": "Alliance Air", EK: "Emirates", QR: "Qatar", SQ: "Singapore Airlines", EY: "Etihad", LH: "Lufthansa", BA: "British Airways", AK: "AirAsia", MH: "Malaysia", TG: "Thai", TK: "Turkish", CX: "Cathay", JL: "Japan Airlines", NH: "All Nippon", UA: "United", AA: "American", AF: "Air France", KL: "KLM" };
    expect(Object.entries(want).filter(([c, n]) => !airline(c)?.name.includes(n)).map(([c]) => `${c}: ${airline(c)?.name}`)).toEqual([]);
    expect(airline("LH")!.name).toBe("Lufthansa");
  });
  it("finds airports by code, city and country", () => {
    expect(searchAirports("blr")[0]!.iata).toBe("BLR");
    for (const [text, code] of [["london", "LHR"], ["tokyo", "NRT"], ["bombay", "BOM"], ["hubli", "HBX"], ["goa", "GOX"], ["goa", "GOI"], ["kuala lumpur", "KUL"], ["mangalore", "IXE"]] as const) expect(searchAirports(text).map((a) => a.iata), text).toContain(code);
    expect(airport("BLR")).toMatchObject({ icao: "VOBL", timeZone: "Asia/Kolkata", countryCode: "IN" });
  });
  it("reads quoted CSV cells", () => {
    expect(parseCsv('a,b\n"x, ""y""",2\r\n"line\nbreak",3')).toEqual([{ a: 'x, "y"', b: "2" }, { a: "line\nbreak", b: "3" }]);
  });
  it("turns airport clocks into moments across clock changes", () => {
    expect(new Date(localToEpoch("2027-07-01T12:00:00", "Europe/London")).toISOString()).toBe("2027-07-01T11:00:00.000Z");
    expect(epochToLocal(Date.parse("2027-01-01T12:00:00Z"), "Asia/Kathmandu")).toBe("2027-01-01T17:45");
    for (let d = "2027-03-26"; d < "2027-03-31"; d = addDays(d, 1)) expect(epochToLocal(localToEpoch(`${d}T09:15`, "Europe/London"), "Europe/London")).toBe(`${d}T09:15`);
  });
});

describe("e-ticket", () => {
  const view = (o: Partial<FlightBookingView>): FlightBookingView => ({ id: "x", reference: "STF-TEST", status: "CONFIRMED", paymentStatus: "PAID", provider: "duffel", offer: offer(), passengers: [{ name: "Asha Rao", type: "adult", title: "ms", document: "••••567", ticketNumber: "176-1" }], contact: { email: "a@example.com", phone: "+919876543210" }, services: [], fare: { totalPaise: 900_000, basePaise: null, taxPaise: null, serviceFeePaise: 0, servicesPaise: 0 }, expiresAt: 0, createdAt: 0, airlinePnr: "ABC123", ticketed: true, confirmedAt: 1, failureReason: null, refund: null, paymentNote: null, scheduleChange: null, emailUpdates: true, ...o });
  const make = (o: Partial<FlightBookingView> = {}) => buildFlightTicket(view(o), { email: "a", phone: "b" }, jsPDF as never).output("arraybuffer") as ArrayBuffer;
  it("exists only for a ticketed booking the airline confirmed", () => {
    expect(make().byteLength).toBeGreaterThan(1000);
    for (const o of [{ status: "PAYMENT_RECEIVED" }, { status: "NEEDS_REVIEW" }, { ticketed: false }, { airlinePnr: null }, { status: "CANCELLED" }] as Partial<FlightBookingView>[]) expect(() => make(o)).toThrow();
  });
});
