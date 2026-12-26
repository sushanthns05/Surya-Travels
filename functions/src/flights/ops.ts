/** Flight operations, added to the public, customer, payment and admin APIs in api.ts. */
import { z } from "../shared/zod";
import { op, type OpMap } from "../lib/dispatcher";
import type { AdminRole } from "../shared";
import { departureUpdateSchema, draftDatesSchema, positionReportSchema, suryaFlightSchema, suryaNumber } from "../shared/suryaFlights";
import { flightBookingSchema, flightSearchSchema } from "../shared/flights";
import * as admin from "./admin";
import * as bookings from "./bookings";
import * as pay from "./payments";
import { countryList, ensureReference, airport, importReference, listAirlines, listAirports, referenceInfo, searchAirports } from "./reference/service";
import { getFlightOffer, searchFlights } from "./search";
import { flightConfig, flightSettingsSchema, updateFlightSettings } from "./settings";
import * as surya from "./surya/desk";
import { loadSuryaDraft, openSuryaFlights, saveSuryaFlight, suryaDay, suryaFlights } from "./surya/timetable";
import * as tracking from "./tracking/service";
import { deleteTraveller, listTravellers, saveTraveller, travellerSchema } from "./travellers";
import { usageReport } from "./usage";

const ALL: AdminRole[] = ["super_admin", "ops_admin", "support"];
const OPS: AdminRole[] = ["super_admin", "ops_admin"];
const SUPER: AdminRole[] = ["super_admin"];
const id = z.string().regex(/^[A-Za-z0-9_-]{6,160}$/);
const code = z.string().trim().toUpperCase().regex(/^([A-Z0-9]{2,4}|SURYA)$/);
const per = (limit: number, windowSec = 60) => ({ limit, windowSec });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date");
const none = z.object({}).optional();
const lat = z.number().min(-90).max(90);
const lon = z.number().min(-180).max(180);

export const flightPublicOps: OpMap = {
  flightConfig: op({ schema: none, access: "public", rate: per(120), handler: (ctx) => flightConfig(ctx) }),
  searchAirports: op({ schema: z.object({ q: z.string().trim().min(1).max(60) }), access: "public", rate: per(240), handler: async (_c, i) => (await ensureReference(), { airports: searchAirports(i.q) }) }),
  getAirports: op({ schema: z.object({ codes: z.array(code).min(1).max(20) }), access: "public", rate: per(120), handler: async (_c, i) => (await ensureReference(), { airports: i.codes.map((c) => airport(c)).filter((a) => a) }) }),
  listAirports: op({ schema: z.object({ country: z.string().length(2).optional(), text: z.string().trim().max(60).optional(), page: z.number().int().min(0).max(500).default(0) }), access: "public", rate: per(60), handler: async (_c, i) => (await ensureReference(), { ...listAirports({ ...i, pageSize: 30 }), info: referenceInfo(), countries: countryList() }) }),
  listAirlines: op({ schema: z.object({ text: z.string().trim().max(60).optional() }), access: "public", rate: per(60), handler: async (_c, i) => (await ensureReference(), { airlines: listAirlines(i.text).slice(0, 300), info: referenceInfo() }) }),
  searchFlights: op({ schema: flightSearchSchema, access: "public", rate: per(120), handler: searchFlights }),
  getFlightOffer: op({ schema: z.object({ offerId: id }), access: "public", rate: per(120), handler: (ctx, i) => getFlightOffer(ctx, i.offerId) }),
  trackFlight: op({ schema: z.object({ flight: z.string().trim().min(3).max(12) }), access: "public", rate: per(40), handler: (ctx, i) => tracking.flightsByNumber(i.flight, ctx.now) }),
  trackFlightDetail: op({ schema: z.object({ id: z.string().min(6).max(80) }), access: "public", rate: per(40), handler: (ctx, i) => tracking.flightDetail(i.id, ctx.now) }),
  flightsInAir: op({ schema: z.object({ airline: code.optional(), airport: code.optional(), box: z.tuple([lat, lon, lat, lon]).optional() }), access: "public", rate: per(20), handler: (ctx, i) => tracking.flightsInAir(i, ctx.now) }),
  flightBoard: op({ schema: z.object({ airport: code, kind: z.enum(["departures", "arrivals"]), airline: code.optional() }), access: "public", rate: per(30), handler: (ctx, i) => tracking.airportBoard(i.airport, i.kind, ctx.now, i.airline) }),
  flightsOnRoute: op({ schema: z.object({ from: code, to: code }).refine((r) => r.from !== r.to, "Origin and destination must be different"), access: "public", rate: per(20), handler: (ctx, i) => tracking.flightsOnRoute(i.from, i.to, ctx.now) }),
  aircraftType: op({ schema: z.object({ code }), access: "public", rate: per(30), handler: (_c, i) => tracking.aircraftType(i.code) }),
};

export const flightCustomerOps: OpMap = {
  createFlightBooking: op({ schema: flightBookingSchema, access: "user", rate: per(10, 300), handler: bookings.createFlightBooking }),
  listFlightBookings: op({ schema: none, access: "user", rate: per(60), handler: (ctx) => bookings.listFlights(ctx) }),
  getFlightBooking: op({ schema: z.object({ id }), access: "user", rate: per(120), handler: async (ctx, i) => ({ booking: bookings.view(i.id, await bookings.ownFlight(ctx, i.id)), now: ctx.now }) }),
  quoteFlightCancellation: op({ schema: z.object({ id }), access: "user", rate: per(10, 300), handler: (ctx, i) => bookings.quoteFlightCancellation(ctx, i.id) }),
  cancelFlightBooking: op({ schema: z.object({ id, quoteId: id }), access: "user", rate: per(10, 300), handler: (ctx, i) => bookings.cancelFlight(ctx, i) }),
  listFlightTravellers: op({ schema: none, access: "user", rate: per(60), handler: (ctx) => listTravellers(ctx) }),
  saveFlightTraveller: op({ schema: travellerSchema, access: "user", rate: per(30, 300), handler: saveTraveller }),
  deleteFlightTraveller: op({ schema: z.object({ id }), access: "user", rate: per(30, 300), handler: (ctx, i) => deleteTraveller(ctx, i.id) }),
};

export const flightPaymentOps: OpMap = {
  createFlightPaymentOrder: op({ schema: z.object({ id }), access: "user", rate: per(20), handler: (ctx, i) => pay.createFlightPaymentOrder(ctx, i.id) }),
  verifyFlightPayment: op({ schema: z.object({ id, razorpayOrderId: z.string().min(5).max(64), razorpayPaymentId: z.string().min(5).max(64), razorpaySignature: z.string().min(10).max(256) }), access: "user", rate: per(20), handler: pay.verifyFlightPayment }),
  submitFlightUpi: op({ schema: z.object({ id, utr: z.string().trim().regex(/^\d{12}$/, "Enter a valid 12-digit UTR number") }), access: "user", rate: per(15), handler: pay.submitFlightUpi }),
  completeFlightTestPayment: op({ schema: z.object({ id, outcome: z.enum(["success", "failure"]) }), access: "user", rate: per(20), handler: pay.completeFlightTestPayment }),
};

export const flightAdminOps: OpMap = {
  getAviationOverview: op({ schema: none, access: ALL, handler: (ctx) => admin.aviationOverview(ctx) }),
  listAviationBookings: op({ schema: z.object({ status: z.string().max(20).optional(), text: z.string().max(60).optional(), page: z.number().int().min(0).max(1000).default(0) }), access: ALL, handler: (_c, i) => admin.aviationBookings(i) }),
  getAviationBooking: op({ schema: z.object({ id }), access: ALL, handler: (_c, i) => admin.aviationBooking(i.id) }),
  resolveFlightBooking: op({ schema: z.object({ id, action: z.enum(["sync", "refund", "settle"]), amountPaise: z.number().int().min(0).optional(), note: z.string().trim().max(300).optional() }), access: OPS, handler: bookings.resolveFlight }),
  reviewFlightUpi: op({ schema: z.object({ id, decision: z.enum(["approve", "reject"]), note: z.string().trim().max(300).optional() }), access: OPS, handler: pay.reviewFlightUpi }),
  quoteAviationCancellation: op({ schema: z.object({ id }), access: OPS, handler: (ctx, i) => bookings.quoteFlightCancellation(ctx, i.id, true) }),
  cancelAviationBooking: op({ schema: z.object({ id, quoteId: id }), access: OPS, handler: (ctx, i) => bookings.cancelFlight(ctx, i, true) }),
  listAviationPassengers: op({ schema: z.object({ text: z.string().max(60).optional() }), access: ALL, handler: (_c, i) => admin.aviationPassengers(i.text) }),
  listAviationMoney: op({ schema: none, access: OPS, handler: () => admin.aviationMoney() }),
  getAviationReport: op({ schema: z.object({ from: z.number().int(), to: z.number().int() }), access: ALL, handler: (_c, i) => admin.aviationReport(i) }),
  getAviationLog: op({ schema: none, access: ALL, handler: (ctx) => admin.aviationLog(ctx) }),
  getAviationUsage: op({ schema: none, access: ALL, handler: () => usageReport() }),
  listSuryaFlights: op({ schema: none, access: ALL, handler: async () => ({ flights: await suryaFlights(true) }) }),
  saveSuryaFlight: op({ schema: z.object({ flight: suryaFlightSchema, isNew: z.boolean() }), access: OPS, handler: saveSuryaFlight }),
  loadSuryaDraft: op({ schema: draftDatesSchema, access: OPS, rate: per(20, 600), handler: loadSuryaDraft }),
  openSuryaFlights: op({ schema: z.object({ numbers: z.array(suryaNumber).min(1).max(1000), open: z.boolean() }), access: OPS, rate: per(20), handler: openSuryaFlights }),
  listSuryaDepartures: op({ schema: z.object({ date: day }), access: ALL, handler: (ctx, i) => suryaDay(i.date, ctx.now) }),
  updateSuryaDeparture: op({ schema: departureUpdateSchema, access: OPS, handler: surya.updateDeparture }),
  cancelSuryaDeparture: op({ schema: z.object({ number: suryaNumber, date: day, reason: z.string().trim().min(3).max(200), confirm: z.literal("CANCEL") }), access: OPS, handler: surya.cancelDeparture }),
  reportSuryaPosition: op({ schema: positionReportSchema, access: OPS, rate: per(20), handler: surya.reportPosition }),
  updateFlightSettings: op({ schema: flightSettingsSchema, access: SUPER, handler: updateFlightSettings }),
  importFlightReference: op({ schema: z.object({ confirm: z.literal("IMPORT") }), access: SUPER, rate: per(3, 600), handler: (ctx) => importReference(ctx) }),
};
