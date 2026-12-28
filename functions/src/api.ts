/**
 * Operation registry. Each callable Cloud Function dispatches to one of these maps; every operation declares
 * its input schema, who may call it and its rate limit (see lib/dispatcher.ts).
 */
import { loadTrain } from "./trains/service";
import { flightAdminOps, flightCustomerOps, flightPaymentOps, flightPublicOps } from "./flights/ops";
import { INSURANCE_MODES, insuranceChoiceSchema, LANGS, mealLinesSchema, TRAIN_DELAY_REASONS, BUS_DELAY_REASONS, type TrainDelayReason, type BusDelayReason } from "./shared";
import { nearbyTrainStations } from "./trains/service";
import { availabilityCalendar, findAlternatives, findConnections } from "./trains/findSeat";
import * as live from "./realtime/tatkal";
import * as tatkal from "./tatkal/service";
import { reserveBusTatkal } from "./buses/tatkal";
import { z } from "./shared/zod";
import { op, type OpMap } from "./lib/dispatcher";
import { db } from "./lib/firebase";
import { fail } from "./lib/errors";
import { demoPaymentsEnabled, getSettings, paymentMode } from "./lib/settings";
import {
  dateSchema,
  trainBookingInputSchema,
  trainClassSchema,
  trainQuotaSchema,
  PUBLIC_HELD_QUOTAS,
  bookingInputSchema,
  couponCodeSchema,
  idProofSchema,
  CLAIM_REASONS,
  FAMILY_RELATIONS,
  nameSchema,
  passwordSchema,
  phoneSchema,
  getCity,
  getStation,
  listLayouts,
  type AdminRole,
} from "./shared";
import { getBusProvider, getTrainProvider } from "./providers/registry";
import { getPnrStatus } from "./bookings/pnr";
import { releaseHold } from "./buses/service";
import { findTrains, getRunningStatus, reportTrainDelay } from "./trains/tracking";
import { findBuses, getBusRunningStatus, reportBusDelay } from "./buses/tracking";
import { cancelBooking, cancelBookingsOnEndedTrains, createBooking, createCounterBooking, lookupBooking, quoteBooking, quoteCancellation } from "./bookings/service";
import { adminRefundAction, checkRefundStatus, completeDemoPayment, createPaymentOrder, reviewUpiPayment, submitUpiPayment, verifyPayment } from "./payments/service";
import { bootstrapSuperAdmin, ensureUserProfile, setUserDisabled, setUserRole } from "./auth/service";
import * as quick from "./auth/quickSignIn";
import { changePassword, checkPassword } from "./auth/secrets";
import * as admin from "./admin/service";
import * as S from "./admin/schemas";
import { seedDemoCatalog } from "./admin/seed";
import { writeAuditAsync } from "./lib/audit";
import { getLiveActivity } from "./stats/activity";
import { catalogChanged, invalidateCaches } from "./lib/catalogCache";
import * as data from "./data/service";
import { deliverCancellation, deliverPartialCancellation, deliverChartStatus, deliverRefundUpdate, deliverRunChart, deliverTicket, deliverySetup } from "./notifications/messages";
import { findTrainByNumber, getTrainChart, updateTrainPassenger } from "./trains/chart";
import { setBlockedBerths } from "./trains/blocking";
import { syncBerthRecords } from "./trains/berthRecords";
import { getQuotaSettings, updateQuotaSettings } from "./trains/quotas";
import { changeBoarding, getBoardingOptions, setAlternateConsent, transferTicket } from "./bookings/changes";
import { decideRefundClaim, fileRefundClaim, getClaimOptions, listRefundClaims, withdrawRefundClaim } from "./bookings/claims";
import { getVacantBerths } from "./trains/vacantBerths";
import { getCoachOrder, getCoachPosition } from "./trains/coaches";
import * as meals from "./meals/service";
import * as insurance from "./insurance/service";
import { removePushToken, savePushToken } from "./notifications/push";
import { deleteStation, listAllStations, listCustomStations, stationInputSchema, upsertStation } from "./stations/service";

const stationCode = z.string().trim().toUpperCase().refine((c) => !!getStation(c), "Unknown station");
const cityId = z.string().trim().refine((c) => !!getCity(c), "Unknown city");
const pushToken = z.string().min(20).max(4096).regex(/^[A-Za-z0-9_:.-]+$/);
const docId = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);

const cancellationEmail = async (bookingId: string) => {
  const r = await deliverCancellation(bookingId);
  return "skipped" in r ? deliverPartialCancellation(bookingId) : r;
};

/** Positions (from 0) of the passengers to cancel; missing means the whole booking. */
const passengerPositions = z.array(z.number().int().min(0).max(9)).min(1).max(10).optional();

// PIN and fingerprint sign-in (auth/quickSignIn.ts).
const b64u = (min: number, max: number) => z.string().min(min).max(max).regex(/^[A-Za-z0-9_-]+$/);
const quickDevice = { deviceId: b64u(16, 32), deviceKey: b64u(40, 64) };
const pinInput = z.string().regex(/^\d{4,6}$/, "Use 4 to 6 digits.");
const assertionSchema = z.object({ credentialId: b64u(16, 1400), clientDataJSON: b64u(20, 4000), authenticatorData: b64u(40, 4000), signature: b64u(40, 2000) });

/** Only needed for the women's concession; older apps don't send it. */
const quoteGender = z.enum(["M", "F", "O"]).optional();

const ALL_ADMINS: AdminRole[] = ["super_admin", "ops_admin", "support"];
const OPS: AdminRole[] = ["super_admin", "ops_admin"];

/** Runs an admin write, then refreshes the cached train/bus catalogue it changed (even if the write failed half-way). */
async function changes<T>(kinds: ("trains" | "buses")[], work: Promise<T>): Promise<T> {
  try {
    return await work;
  } finally {
    if (kinds.length) await catalogChanged(...kinds).catch(() => undefined);
  }
}
const SUPER: AdminRole[] = ["super_admin"];

// ───────────── Public (no sign-in required) ─────────────
export const publicOps: OpMap = {
  quickSignInStart: op({
    schema: z.object(quickDevice),
    access: "public",
    rate: { limit: 30, windowSec: 300 },
    handler: (ctx, input) => quick.startSignIn(ctx, input),
  }),
  quickSignIn: op({
    schema: z.object({ ...quickDevice, pin: pinInput.optional(), assertion: assertionSchema.optional(), renew: z.boolean().optional(), newPin: pinInput.optional() }),
    access: "public",
    rate: { limit: 20, windowSec: 300 },
    handler: (ctx, input) => quick.signIn(ctx, input),
  }),
  quickSignInForget: op({
    schema: z.object(quickDevice),
    access: "public",
    rate: { limit: 10, windowSec: 300 },
    handler: (_ctx, input) => quick.forgetDevice(input),
  }),
  ...flightPublicOps,
  // Website data (replaces direct Firestore access); access rules are applied per caller inside.
  dataGet: op({ schema: data.getSchema, access: "public", rate: { limit: 600, windowSec: 300 }, handler: (ctx, q) => data.dataGet(ctx, q) }),
  dataQuery: op({ schema: data.querySchema, access: "public", rate: { limit: 300, windowSec: 300 }, handler: (ctx, q) => data.dataQuery(ctx, q) }),
  dataWrite: op({ schema: data.writeSchema, access: "user", rate: { limit: 60, windowSec: 300 }, handler: (ctx, w) => data.dataWrite(ctx, w) }),
  searchTrains: op({
    schema: z.object({ from: stationCode, to: stationCode, date: dateSchema, classCode: trainClassSchema.optional() }).refine((q) => q.from !== q.to, "Origin and destination must differ"),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: async (ctx, q) => {
      const results = await getTrainProvider().searchTrains(q, ctx.now);
      // No direct train: nearby stations with one, and journeys with one change.
      const [nearby, connections] = results.length ? [[], []] : await Promise.all([nearbyTrainStations(q, ctx.now), findConnections(q, ctx.now)]);
      return { results, simulated: getTrainProvider().isDemo, nearby, connections };
    },
  }),
  getTrainDetails: op({
    schema: z.object({ trainId: docId, from: stationCode.optional(), to: stationCode.optional(), date: dateSchema.optional() }),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: async (ctx, q) => getTrainProvider().getTrainDetails(q.trainId, q, ctx.now),
  }),
  availabilityCalendar: op({
    schema: z.object({ trainId: docId, from: stationCode, to: stationCode, classCode: trainClassSchema, start: dateSchema.optional() }),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: (ctx, q) => availabilityCalendar(q, ctx.now),
  }),
  getCoachPosition: op({
    schema: z.object({ trainId: docId, station: stationCode.optional() }),
    access: "public",
    rate: { limit: 120, windowSec: 60 },
    handler: (_ctx, q) => getCoachPosition(q),
  }),
  findAlternatives: op({
    schema: z.object({ from: stationCode, to: stationCode, date: dateSchema, trainId: docId.optional(), classCode: trainClassSchema.optional(), passengers: z.number().int().min(1).max(6).default(1) }).refine((q) => q.from !== q.to, "Origin and destination must differ"),
    access: "public",
    rate: { limit: 30, windowSec: 60 },
    handler: (ctx, q) => findAlternatives(q, ctx.now),
  }),
  getTrainRunningStatus: op({
    schema: z.object({ trainId: docId, startDate: dateSchema.nullish() }),
    access: "public",
    rate: { limit: 120, windowSec: 60 },
    handler: (ctx, q) => getRunningStatus(q.trainId, q.startDate ?? undefined, ctx.now),
  }),
  findTrains: op({
    schema: z.object({ q: z.string().trim().min(2).max(60) }),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: async (_ctx, q) => ({ trains: await findTrains(q.q) }),
  }),
  getBusRunningStatus: op({
    schema: z.object({ busId: docId, date: dateSchema.nullish() }),
    access: "public",
    rate: { limit: 120, windowSec: 60 },
    handler: (ctx, q) => getBusRunningStatus(q.busId, q.date ?? undefined, ctx.now),
  }),
  findBuses: op({
    schema: z.object({ q: z.string().trim().min(2).max(60) }),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: async (_ctx, q) => ({ buses: await findBuses(q.q) }),
  }),
  getTrainAvailability: op({
    schema: z.object({ trainId: docId, from: stationCode, to: stationCode, date: dateSchema }),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: async (ctx, q) => ({ classes: await getTrainProvider().getAvailability(q.trainId, q, ctx.now) }),
  }),
  tatkalSearch: op({
    schema: z.object({ mode: z.enum(["train", "bus"]), from: z.string().trim().min(2).max(40), to: z.string().trim().min(2).max(40), date: dateSchema }),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: (ctx, q) => tatkal.tatkalSearch({ ...q, from: q.mode === "train" ? q.from.toUpperCase() : q.from, to: q.mode === "train" ? q.to.toUpperCase() : q.to }, ctx.now),
  }),
  tatkalAvailability: op({
    schema: z.object({ mode: z.enum(["train", "bus"]), id: docId, date: dateSchema }),
    access: "public",
    rate: { limit: 120, windowSec: 60 },
    handler: (ctx, q) => tatkal.tatkalAvailability(q, ctx.now),
  }),
  tatkalConfig: op({
    schema: z.object({ mode: z.enum(["train", "bus"]), id: docId }),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: (_ctx, q) => tatkal.tatkalConfig(q),
  }),
  searchBuses: op({
    schema: z.object({ fromCityId: cityId, toCityId: cityId, date: dateSchema }).refine((q) => q.fromCityId !== q.toCityId, "Origin and destination must differ"),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: async (ctx, q) => ({ results: await getBusProvider().searchBuses(q, ctx.now), simulated: getBusProvider().isDemo }),
  }),
  getBusDetails: op({
    schema: z.object({ busId: docId }),
    access: "public",
    handler: async (_ctx, q) => getBusProvider().getBusDetails(q.busId),
  }),
  getBusSeatAvailability: op({
    schema: z.object({ busId: docId, date: dateSchema, from: cityId.optional().nullable(), to: cityId.optional().nullable() }),
    access: "public",
    rate: { limit: 120, windowSec: 60 },
    handler: async (ctx, q) => getBusProvider().getSeatAvailability(q.busId, q.date, ctx.uid, ctx.now, q.from, q.to),
  }),
  lookupBooking: op({
    schema: z.object({ reference: z.string().trim().min(6).max(20), contact: z.string().trim().min(5).max(254) }),
    access: "public",
    rate: { limit: 10, windowSec: 300 },
    handler: async (_ctx, q) => lookupBooking(q.reference, q.contact),
  }),
  // Surya PNR enquiry: ticket status by its 10-digit PNR (no names or contact details).
  pnrStatus: op({
    schema: z.object({ pnr: z.string().trim().regex(/^\d{10}$/, "PNR must be 10 digits") }),
    access: "public",
    rate: { limit: 30, windowSec: 300 },
    handler: async (ctx, q) => getPnrStatus(q.pnr, ctx.now),
  }),
  // Insurance companies a customer can choose at checkout, with their premium and cover.
  insuranceOptions: op({
    schema: z.object({ mode: z.enum(INSURANCE_MODES) }),
    access: "public",
    rate: { limit: 60, windowSec: 60 },
    handler: (_ctx, q) => insurance.insuranceOptions(q.mode),
  }),
  // Berths nobody holds on one train run after its chart is prepared (nothing about passengers).
  vacantBerths: op({
    schema: z.object({ trainId: docId, startDate: dateSchema, classCode: trainClassSchema.optional() }),
    access: "public",
    rate: { limit: 40, windowSec: 60 },
    handler: (ctx, q) => getVacantBerths(q, ctx.now),
  }),
  // Served from memory on every page load, so no Firestore-backed rate limit here.
  listCustomStations: op({
    schema: z.object({}),
    access: "public",
    handler: async () => ({ stations: listCustomStations() }),
  }),
  liveActivity: op({
    schema: z.object({}),
    access: "public",
    handler: async () => getLiveActivity(),
  }),
  getConfig: op({
    schema: z.object({}),
    access: "public",
    handler: async () => {
      const { fees, cancellation, booking, quotas, concessions } = await getSettings();
      return {
        paymentMode: paymentMode(),
        demoPayments: demoPaymentsEnabled(),
        trainProvider: getTrainProvider().id,
        busProvider: getBusProvider().id,
        fees,
        cancellation,
        booking: { requireIdProof: booking.requireIdProof, boardingChange: booking.boardingChange, ticketTransfer: booking.ticketTransfer, transferHoursBefore: booking.transferHoursBefore, currentBooking: booking.currentBooking, refundClaims: booking.refundClaims, claimWindowDays: booking.claimWindowDays, alternateTrain: booking.alternateTrain, alternateMaxHours: booking.alternateMaxHours, connectionMinMinutes: booking.connectionMinMinutes, meals: booking.meals, pushAlerts: booking.pushAlerts },
        concessions,
        quotas: PUBLIC_HELD_QUOTAS.filter((q) => quotas.quotas[q].enabled).map((q) => ({ code: q, maxPassengers: quotas.quotas[q].maxPassengers })),
        layouts: listLayouts().map((l) => ({ key: l.key, name: l.name })),
      };
    },
  }),
};

// ───────────── Customer (signed in) ─────────────
export const customerOps: OpMap = {
  quickSignInSetup: op({
    schema: z.object({ pin: pinInput, deviceId: quickDevice.deviceId.optional(), deviceKey: quickDevice.deviceKey.optional(), currentPin: pinInput.optional() }),
    access: "user",
    rate: { limit: 10, windowSec: 600 },
    handler: (ctx, input) => quick.setUpPin(ctx, input),
  }),
  quickSignInPasskeyStart: op({
    schema: z.object({ ...quickDevice, pin: pinInput }),
    access: "user",
    rate: { limit: 10, windowSec: 600 },
    handler: (ctx, input) => quick.startPasskey(ctx, input),
  }),
  quickSignInPasskeyFinish: op({
    schema: z.object({ ...quickDevice, credentialId: b64u(16, 1400), publicKey: z.string().min(40).max(1200).regex(/^[A-Za-z0-9+/=]+$/), alg: z.union([z.literal(-7), z.literal(-257)]), clientDataJSON: b64u(20, 4000), authenticatorData: b64u(40, 4000).optional() }),
    access: "user",
    rate: { limit: 10, windowSec: 600 },
    handler: (ctx, input) => quick.finishPasskey(ctx, input),
  }),
  quickSignInPasskeyRemove: op({
    schema: z.object(quickDevice),
    access: "user",
    rate: { limit: 10, windowSec: 600 },
    handler: (ctx, input) => quick.removePasskey(ctx, input),
  }),
  /** After signing in: whether the password, or this device's PIN, has to be changed now. Never log its input. */
  signInCheck: op({
    schema: z.object({ deviceId: quickDevice.deviceId.optional(), deviceKey: quickDevice.deviceKey.optional(), password: z.string().min(1).max(4096).optional() }),
    access: "user",
    rate: { limit: 30, windowSec: 600 },
    handler: async (ctx, input) => ({ password: await checkPassword(ctx, input.password), pin: await quick.pinState(ctx, input) }),
  }),
  changePassword: op({
    schema: z.object({ password: passwordSchema }),
    access: "user",
    rate: { limit: 10, windowSec: 600 },
    handler: (ctx, input) => changePassword(ctx, input.password),
  }),
  ...flightCustomerOps,
  createUserProfile: op({
    schema: z.object({ fullName: nameSchema.optional(), phone: phoneSchema.optional() }),
    access: "user",
    rate: { limit: 20, windowSec: 60 },
    handler: (ctx, input) => ensureUserProfile(ctx, input),
  }),
  holdBusSeats: op({
    schema: z.object({ busId: docId, date: dateSchema, seatIds: z.array(z.string().min(1).max(8)).min(1).max(10) }),
    access: "user",
    rate: { limit: 30, windowSec: 60 },
    handler: (ctx, q) => getBusProvider().holdSeats({ ...q, uid: ctx.uid!, now: ctx.now }),
  }),
  releaseSeatHold: op({
    schema: z.object({ holdId: z.string().min(8).max(64) }),
    access: "user",
    rate: { limit: 30, windowSec: 60 },
    handler: async (ctx, q) => {
      await releaseHold(q.holdId, ctx.uid, ctx.now);
      return { ok: true };
    },
  }),
  quoteBooking: op({
    schema: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("train"), trainId: docId, classCode: trainClassSchema, quota: trainQuotaSchema.optional(), date: dateSchema.optional(), from: stationCode, to: stationCode, passengers: z.array(z.object({ age: z.coerce.number().int().min(1).max(120), gender: quoteGender })).min(1).max(6), couponCode: couponCodeSchema.optional().nullable(), insurance: insuranceChoiceSchema.optional().nullable() }),
      z.object({ mode: z.literal("bus"), busId: docId, seatIds: z.array(z.string().min(1).max(8)).min(1).max(10), quota: z.enum(["GN", "TQ"]).optional(), boardingPointId: z.string().min(1).max(40).optional(), droppingPointId: z.string().min(1).max(40).optional(), couponCode: couponCodeSchema.optional().nullable(), passengers: z.array(z.object({ age: z.coerce.number().int().min(1).max(120) })).min(1).max(10).optional(), insurance: insuranceChoiceSchema.optional().nullable() }),
    ]),
    access: "user",
    rate: { limit: 60, windowSec: 60 },
    handler: (ctx, q) => quoteBooking(ctx, q),
  }),
  validateCoupon: op({
    schema: z.object({ code: couponCodeSchema, mode: z.enum(["train", "bus"]), trainId: docId.optional(), classCode: trainClassSchema.optional(), quota: trainQuotaSchema.optional(), date: dateSchema.optional(), from: stationCode.optional(), to: stationCode.optional(), passengers: z.array(z.object({ age: z.number(), gender: quoteGender })).max(6).optional(), busId: docId.optional(), seatIds: z.array(z.string()).max(10).optional() }),
    access: "user",
    rate: { limit: 20, windowSec: 60 },
    handler: async (ctx, q) => {
      const r = await quoteBooking(ctx, { ...q, couponCode: q.code });
      return { valid: !!r.coupon?.ok, reason: r.coupon?.reason ?? null, discountPaise: r.coupon?.discountPaise ?? 0, fare: r.fare };
    },
  }),
  createBooking: op({
    schema: bookingInputSchema,
    access: "user",
    rate: { limit: 15, windowSec: 60 },
    handler: async (ctx, input) => {
      if (input.quota !== "TQ") return createBooking(ctx, input);
      // Tatkal attempts are recorded (no passenger details) for Admin → Tatkal monitoring.
      const base = input.mode === "train" ? { mode: "train" as const, entityId: input.trainId, date: input.date, classCode: input.classCode } : { mode: "bus" as const, entityId: input.holdId, date: "" };
      try {
        const r = await createBooking(ctx, input);
        if (!r.existing) await tatkal.logTatkalEvent({ type: "BOOKING", ...base, uid: ctx.uid, ok: true, bookingId: r.bookingId, seats: input.passengers.length });
        return r;
      } catch (e) {
        await tatkal.logTatkalEvent({ type: "BOOKING", ...base, uid: ctx.uid, ok: false, reason: (e as Error).message, seats: input.passengers.length });
        throw e;
      }
    },
  }),
  reserveBusTatkal: op({
    schema: z.object({ busId: docId, date: dateSchema, count: z.number().int().min(1).max(10) }),
    access: "user",
    // A customer can't hammer the allocator: at most 10 tries a minute, and one active hold per trip.
    rate: { limit: 10, windowSec: 60 },
    handler: async (ctx, q) => {
      try {
        const r = await reserveBusTatkal({ ...q, uid: ctx.uid!, now: ctx.now });
        await tatkal.logTatkalEvent({ type: "RESERVE", mode: "bus", entityId: q.busId, date: q.date, uid: ctx.uid, ok: true, seats: q.count });
        return r;
      } catch (e) {
        await tatkal.logTatkalEvent({ type: "RESERVE", mode: "bus", entityId: q.busId, date: q.date, uid: ctx.uid, ok: false, reason: (e as Error).message, seats: q.count });
        throw e;
      }
    },
  }),
  quoteCancellation: op({
    schema: z.object({ bookingId: docId, passengers: passengerPositions }),
    access: "user",
    handler: (ctx, q) => quoteCancellation(ctx, q.bookingId, false, q.passengers),
  }),
  cancelBooking: op({
    schema: z.object({ bookingId: docId, reason: z.string().trim().min(3, "Please give a reason").max(300), passengers: passengerPositions }),
    access: "user",
    rate: { limit: 10, windowSec: 60 },
    handler: (ctx, q) => cancelBooking(ctx, q.bookingId, q.reason, false, { passengers: q.passengers }),
  }),
  getBoardingOptions: op({
    schema: z.object({ bookingId: docId }),
    access: "user",
    rate: { limit: 60, windowSec: 60 },
    handler: (ctx, q) => getBoardingOptions(ctx, q.bookingId),
  }),
  changeBoarding: op({
    schema: z.object({ bookingId: docId, station: stationCode }),
    access: "user",
    rate: { limit: 10, windowSec: 300 },
    handler: (ctx, q) => changeBoarding(ctx, q),
  }),
  getMealOptions: op({
    schema: z.object({ bookingId: docId }),
    access: "user",
    rate: { limit: 60, windowSec: 60 },
    handler: (ctx, q) => meals.getMealOptions(ctx, q.bookingId),
  }),
  placeMealOrder: op({
    schema: z.object({ bookingId: docId, station: stationCode, items: mealLinesSchema }),
    access: "user",
    rate: { limit: 20, windowSec: 300 },
    handler: (ctx, q) => meals.placeMealOrder(ctx, q),
  }),
  cancelMealOrder: op({
    schema: z.object({ bookingId: docId, station: stationCode }),
    access: "user",
    rate: { limit: 20, windowSec: 300 },
    handler: (ctx, q) => meals.cancelMealOrder(ctx, q),
  }),
  savePushToken: op({
    schema: z.object({ token: pushToken, platform: z.enum(["web", "android"]), lang: z.enum(LANGS) }),
    access: "user",
    rate: { limit: 30, windowSec: 300 },
    handler: (ctx, q) => savePushToken(ctx, q),
  }),
  removePushToken: op({
    schema: z.object({ token: pushToken }),
    access: "user",
    rate: { limit: 30, windowSec: 300 },
    handler: (ctx, q) => removePushToken(ctx, q.token),
  }),
  setAlternateConsent: op({
    schema: z.object({ bookingId: docId, agree: z.boolean() }),
    access: "user",
    rate: { limit: 10, windowSec: 300 },
    handler: (ctx, q) => setAlternateConsent(ctx, q),
  }),
  transferTicket: op({
    schema: z.object({
      bookingId: docId,
      passengers: z
        .array(
          z.object({
            index: z.number().int().min(0).max(5),
            name: nameSchema,
            age: z.number().int().min(1).max(120),
            gender: z.enum(["M", "F", "O"], { error: "Select a gender" }),
            relation: z.enum(FAMILY_RELATIONS, { error: "Choose how they are related" }),
          }),
        )
        .min(1, "Choose who to replace")
        .max(6),
      idProof: idProofSchema.optional().nullable(),
      // The customer declares that the new passengers are family.
      declaration: z.literal(true, { error: "Confirm that the new passengers are family members" }),
    }),
    access: "user",
    rate: { limit: 10, windowSec: 300 },
    handler: (ctx, q) => transferTicket(ctx, q),
  }),
  getClaimOptions: op({
    schema: z.object({ bookingId: docId }),
    access: "user",
    rate: { limit: 60, windowSec: 60 },
    handler: (ctx, q) => getClaimOptions(ctx, q.bookingId),
  }),
  fileRefundClaim: op({
    schema: z.object({ bookingId: docId, reason: z.enum(CLAIM_REASONS), passengers: passengerPositions, details: z.string().trim().min(10, "Tell us what happened, in at least 10 characters").max(1000) }),
    access: "user",
    rate: { limit: 5, windowSec: 600 },
    handler: (ctx, q) => fileRefundClaim(ctx, q),
  }),
  withdrawRefundClaim: op({
    schema: z.object({ bookingId: docId }),
    access: "user",
    rate: { limit: 10, windowSec: 600 },
    handler: (ctx, q) => withdrawRefundClaim(ctx, q.bookingId),
  }),
  checkRefundStatus: op({
    schema: z.object({ refundId: docId }),
    access: "user",
    handler: (ctx, q) => checkRefundStatus(ctx, q.refundId),
  }),
  bootstrapSuperAdmin: op({
    schema: z.object({}),
    access: "user",
    rate: { limit: 5, windowSec: 600 },
    handler: (ctx) => bootstrapSuperAdmin(ctx),
  }),
  verifyAdminAccess: op({
    schema: z.object({}),
    access: "user",
    handler: async (ctx) => ({ isAdmin: !!ctx.role, role: ctx.role }),
  }),
};

// ───────────── Payments (signed in) ─────────────
export const paymentOps: OpMap = {
  ...flightPaymentOps,
  createPaymentOrder: op({
    schema: z.object({ bookingId: docId }),
    access: "user",
    rate: { limit: 20, windowSec: 60 },
    handler: (ctx, q) => createPaymentOrder(ctx, q.bookingId),
  }),
  verifyPayment: op({
    schema: z.object({ bookingId: docId, razorpayOrderId: z.string().min(5).max(64), razorpayPaymentId: z.string().min(5).max(64), razorpaySignature: z.string().min(10).max(256) }),
    access: "user",
    rate: { limit: 20, windowSec: 60 },
    handler: (ctx, q) => verifyPayment(ctx, q),
  }),
  completeDemoPayment: op({
    schema: z.object({ bookingId: docId, outcome: z.enum(["success", "failure"]) }),
    access: "user",
    rate: { limit: 20, windowSec: 60 },
    handler: (ctx, q) => completeDemoPayment(ctx, q),
  }),
  submitUpiPayment: op({
    schema: z.object({ bookingId: docId, utr: z.string().trim().regex(/^\d{12}$/, "Enter a valid 12-digit UTR number") }),
    access: "user",
    rate: { limit: 15, windowSec: 60 },
    handler: (ctx, q) => submitUpiPayment(ctx, q),
  }),
};

// ───────────── Admin ─────────────
export const adminOps: OpMap = {
  ...flightAdminOps,
  getAdminAnalytics: op({ schema: z.object({}), access: ALL_ADMINS, handler: (ctx) => admin.getAnalytics(ctx.now) }),

  upsertTrain: op({ schema: S.trainSchema, access: OPS, handler: (ctx, i) => changes(["trains"], admin.upsertTrain(ctx, i)) }),
  upsertBus: op({ schema: S.busSchema, access: OPS, handler: (ctx, i) => changes(["buses"], admin.upsertBus(ctx, i)) }),
  upsertOperator: op({ schema: S.operatorSchema, access: OPS, handler: (ctx, i) => admin.upsertOperator(ctx, i) }),
  upsertRoute: op({ schema: S.routeSchema, access: OPS, handler: (ctx, i) => admin.upsertRoute(ctx, i) }),
  listStations: op({ schema: z.object({}), access: ALL_ADMINS, handler: async () => ({ stations: listAllStations() }) }),
  upsertStation: op({
    schema: stationInputSchema.extend({ mode: z.enum(["create", "update"]) }),
    access: OPS,
    handler: (ctx, i) => upsertStation(ctx, i),
  }),
  deleteStation: op({
    schema: z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,6}$/) }),
    access: OPS,
    handler: (ctx, i) => deleteStation(ctx, i.code),
  }),
  setEntityActive: op({
    schema: z.object({ collection: z.enum(["trains", "buses", "operators", "routes", "coupons", "announcements", "faqs"]), id: docId, active: z.boolean() }),
    access: OPS,
    handler: (ctx, i) => changes(i.collection === "trains" || i.collection === "buses" ? [i.collection] : [], admin.setEntityActive(ctx, i)),
  }),
  deleteEntity: op({
    schema: z.object({ collection: z.enum(["trains", "buses", "routes", "operators", "announcements", "faqs"]), id: docId }),
    access: OPS,
    handler: (ctx, i) => changes(i.collection === "trains" || i.collection === "buses" ? [i.collection] : [], admin.deleteEntity(ctx, i)),
  }),
  getCoachOrder: op({ schema: z.object({ trainId: docId }), access: ALL_ADMINS, handler: (_ctx, q) => getCoachOrder(q.trainId) }),
  setCoachOrder: op({ schema: S.coachOrderSchema, access: OPS, handler: (ctx, i) => changes(["trains"], admin.setCoachOrder(ctx, i)) }),
  listInsuranceCompanies: op({ schema: z.object({}), access: ALL_ADMINS, handler: () => insurance.listInsuranceCompanies() }),
  upsertInsuranceCompany: op({ schema: S.insuranceCompanySchema, access: OPS, handler: (ctx, i) => insurance.upsertInsuranceCompany(ctx, i) }),
  listInsuredPassengers: op({
    schema: z.object({ from: dateSchema, to: dateSchema, companyId: docId.optional() }),
    access: ALL_ADMINS,
    handler: (_ctx, q) => insurance.listInsuredPassengers(q),
  }),
  listMealItems: op({ schema: z.object({}), access: ALL_ADMINS, handler: () => meals.listMealItems() }),
  upsertMealItem: op({ schema: S.mealItemSchema, access: OPS, handler: (ctx, i) => meals.upsertMealItem(ctx, i) }),
  listMealOrders: op({
    schema: z.object({ date: dateSchema, station: stationCode.optional(), trainNumber: z.string().trim().max(6).optional() }),
    access: ALL_ADMINS,
    rate: { limit: 60, windowSec: 60 },
    handler: (_ctx, q) => meals.listMealOrders(q),
  }),
  updateMealOrder: op({
    schema: z.object({ orderId: z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/), status: z.enum(["DELIVERED", "NOT_DELIVERED", "CANCELLED"]), note: z.string().trim().max(200).optional() }),
    access: OPS,
    rate: { limit: 300, windowSec: 60 },
    handler: (ctx, i) => meals.updateMealOrder(ctx, i),
  }),
  manageSchedule: op({ schema: S.scheduleSchema, access: OPS, handler: (ctx, i) => admin.updateSchedule(ctx, i) }),
  reportTrainDelay: op({
    schema: z.object({ trainId: docId, startDate: dateSchema, delayMinutes: z.number().int().min(0).max(1440), fromStation: stationCode, note: z.string().trim().max(200).optional().nullable(), reason: z.enum(Object.keys(TRAIN_DELAY_REASONS) as [TrainDelayReason, ...TrainDelayReason[]]).optional().nullable() }),
    access: OPS,
    handler: async (ctx, i) => {
      const out = await reportTrainDelay(ctx, i);
      // Open tracking pages get the new delay and its reason straight away.
      void (async () => {
        const { getTrainTrackingProvider, forgetTrainStatus } = await import("./tracking/train.provider");
        const { emitTrainStatusUpdate } = await import("./tracking/socket.server");
        const t = await loadTrain(i.trainId);
        forgetTrainStatus(t.number);
        emitTrainStatusUpdate(await getTrainTrackingProvider().getLiveStatus(t.number, i.startDate, Date.now()));
      })().catch(() => undefined);
      return out;
    },
  }),
  reportBusDelay: op({
    schema: z.object({ busId: docId, date: dateSchema, delayMinutes: z.number().int().min(0).max(1440), fromPointId: z.string().min(1).max(10), note: z.string().trim().max(200).optional().nullable(), reason: z.enum(Object.keys(BUS_DELAY_REASONS) as [BusDelayReason, ...BusDelayReason[]]).optional().nullable() }),
    access: OPS,
    handler: (ctx, i) => reportBusDelay(ctx, i),
  }),
  listSchedules: op({
    schema: z.object({ mode: z.enum(["train", "bus"]), entityId: docId, fromDate: dateSchema.optional(), days: z.number().int().min(1).max(180).optional() }),
    access: ALL_ADMINS,
    handler: async (_ctx, i) => ({ schedules: await admin.listSchedules(i) }),
  }),
  getSeatInventory: op({
    schema: z.object({ busId: docId, date: dateSchema }),
    access: ALL_ADMINS,
    handler: (ctx, q) => getBusProvider().getSeatAvailability(q.busId, q.date, null, ctx.now),
  }),
  getTrainInventory: op({
    schema: z.object({ trainId: docId, from: stationCode, to: stationCode, date: dateSchema }),
    access: ALL_ADMINS,
    handler: async (ctx, q) => ({ classes: await getTrainProvider().getAvailability(q.trainId, q, ctx.now) }),
  }),

  upsertCoupon: op({ schema: S.couponSchema, access: OPS, handler: (ctx, i) => admin.upsertCoupon(ctx, i) }),
  upsertAnnouncement: op({ schema: S.announcementSchema, access: OPS, handler: (ctx, i) => admin.upsertAnnouncement(ctx, i) }),
  upsertFaq: op({ schema: S.faqSchema, access: OPS, handler: (ctx, i) => admin.upsertFaq(ctx, i) }),
  updateAbout: op({ schema: S.aboutSchema, access: OPS, handler: (ctx, i) => admin.updateAbout(ctx, i) }),
  updatePublicSettings: op({ schema: S.publicSettingsSchema, access: OPS, handler: (ctx, i) => admin.updateSettingsDoc(ctx, "public", i) }),
  /** Since when the timetable on real track distances has applied, or how many tickets would move if it started now. */
  getRealTimetable: op({ schema: z.object({}).optional(), access: OPS, handler: (ctx) => import("./trains/realTimetableSwitch").then((m) => m.realTimetableStatus(ctx.now)) }),
  getTrainListPlan: op({ schema: z.object({}).optional(), access: OPS, handler: (ctx) => import("./trains/trainListSwitch").then((m) => m.trainListPlan(ctx.now)) }),
  getExpressRetime: op({ schema: z.object({}).optional(), access: OPS, handler: (ctx) => import("./trains/retime").then((m) => m.getExpressRetime(ctx.now)) }),
  setExpressRetime: op({
    schema: z.object({ enabled: z.boolean(), emailPassengers: z.boolean().default(false) }),
    access: SUPER,
    rate: { limit: 6, windowSec: 300 },
    handler: (ctx, i) => import("./trains/retime").then((m) => m.setExpressRetime(ctx, i)),
  }),
  updateOperationsSettings: op({ schema: S.operationsSettingsSchema, access: SUPER, handler: (ctx, i) => admin.updateOperationsSettings(ctx, i) }),
  getTatkalSettings: op({ schema: z.object({}).optional(), access: ALL_ADMINS, handler: () => tatkal.getTatkalSettings() }),
  updateTatkalSettings: op({ schema: S.tatkalSettingsSchema, access: SUPER, rate: { limit: 20, windowSec: 300 }, handler: (ctx, i) => tatkal.updateTatkalSettings(ctx, i) }),
  getQuotaSettings: op({ schema: z.object({}).optional(), access: ALL_ADMINS, handler: () => getQuotaSettings() }),
  updateQuotaSettings: op({ schema: S.quotaSettingsSchema, access: SUPER, rate: { limit: 20, windowSec: 300 }, handler: (ctx, i) => updateQuotaSettings(ctx, i) }),
  setTatkalOverride: op({ schema: S.tatkalOverrideSchema, access: OPS, rate: { limit: 60, windowSec: 300 }, handler: (ctx, i) => tatkal.setTatkalOverride(ctx, i) }),
  setTatkalRunQuota: op({
    schema: z.object({ trainId: docId, startDate: dateSchema, classCode: trainClassSchema, tatkal: z.number().int().min(0).max(2000), reason: z.string().trim().min(3).max(200) }),
    access: OPS,
    rate: { limit: 60, windowSec: 300 },
    handler: (ctx, i) => tatkal.setTatkalRunQuota(ctx, i),
  }),
  tatkalMonitor: op({ schema: z.object({ from: dateSchema, to: dateSchema, mode: z.enum(["train", "bus"]).optional() }), access: ALL_ADMINS, rate: { limit: 60, windowSec: 60 }, handler: (_ctx, q) => tatkal.tatkalMonitor(q) }),
  tatkalAnalytics: op({ schema: z.object({ from: dateSchema, to: dateSchema }), access: ALL_ADMINS, rate: { limit: 60, windowSec: 60 }, handler: (_ctx, q) => tatkal.tatkalAnalytics(q) }),
  tatkalInventory: op({ schema: z.object({ mode: z.enum(["train", "bus"]), id: docId, date: dateSchema }), access: ALL_ADMINS, rate: { limit: 120, windowSec: 60 }, handler: (ctx, q) => tatkal.tatkalInventory(q, ctx.now) }),
  // Trial run: compares the berth records with the bookings and changes nothing.
  checkBerthRecords: op({ schema: z.object({}).optional(), access: SUPER, rate: { limit: 10, windowSec: 300 }, handler: () => syncBerthRecords({ apply: false }) }),
  getOperationsSettings: op({ schema: z.object({}), access: ALL_ADMINS, handler: () => getSettings() }),

  deliverySetup: op({ schema: z.object({}).optional(), access: ALL_ADMINS, handler: async () => deliverySetup() }),
  // For a ticket that is still valid for others, this is the email about the passengers cancelled last.
  resendBookingMessage: op({
    schema: z.object({ bookingId: docId, kind: z.enum(["ticket", "chart", "cancellation", "refund"]) }),
    access: ALL_ADMINS,
    rate: { limit: 30, windowSec: 300 },
    handler: async (ctx, q) => {
      const refundId = async () => ((await db().collection("bookings").doc(q.bookingId).get()).data()?.refund?.refundId as string | undefined) ?? "";
      const r =
        q.kind === "ticket" ? await deliverTicket(q.bookingId)
        : q.kind === "chart" ? await deliverChartStatus(q.bookingId)
        : q.kind === "cancellation" ? await cancellationEmail(q.bookingId)
        : await deliverRefundUpdate(await refundId(), { force: true });
      await writeAuditAsync(ctx, { action: `booking.message.${q.kind}`, entityType: "booking", entityId: q.bookingId, after: r as unknown as Record<string, unknown> });
      return r;
    },
  }),
  sendTrainChartEmail: op({
    schema: z.object({ trainId: docId, startDate: dateSchema, to: z.array(z.string().trim().email()).max(10).optional(), passengers: z.boolean().default(false) }),
    access: OPS,
    rate: { limit: 10, windowSec: 600 },
    handler: async (ctx, q) => {
      const chart = await deliverRunChart(q.trainId, q.startDate, ctx.now, { force: true, to: q.to });
      const counts = { sent: 0, failed: 0, skipped: 0 };
      if (q.passengers) {
        const snap = await db().collection("bookings").where("journey.trainId", "==", q.trainId).where("journey.startDate", "==", q.startDate).get();
        for (const d of snap.docs) {
          if (d.data().status !== "CONFIRMED") continue;
          const r = d.data().chartPrepared ? await deliverChartStatus(d.id) : await deliverTicket(d.id);
          if ("skipped" in r) counts.skipped++;
          else if (r.email === "SENT") counts.sent++;
          else counts.failed++;
        }
      }
      await writeAuditAsync(ctx, { action: "train.chart.email", entityType: "train", entityId: `${q.trainId}_${q.startDate}`, after: { chart, passengers: q.passengers ? counts : null } });
      return { chart, passengers: q.passengers ? counts : null };
    },
  }),
  getTrainChart: op({
    schema: z
      .object({ trainId: docId.optional(), trainNumber: z.string().trim().regex(/^\d{4,6}$/, "Enter a train number").optional(), startDate: dateSchema, includeCancelled: z.boolean().optional() })
      .refine((q) => q.trainId || q.trainNumber, "Choose a train"),
    access: ALL_ADMINS,
    handler: (_ctx, q) => getTrainChart(q),
  }),
  findTrainByNumber: op({
    schema: z.object({ number: z.string().trim().regex(/^\d{4,6}$/, "Enter a train number") }),
    access: ALL_ADMINS,
    handler: (_ctx, q) => findTrainByNumber(q.number),
  }),
  setBlockedBerths: op({
    schema: z.object({
      trainId: docId,
      classCode: trainClassSchema,
      fromDate: dateSchema,
      toDate: dateSchema,
      blocked: z.number().int().min(0).max(1000),
      reason: z.string().trim().min(3).max(300),
    }),
    access: OPS,
    handler: (ctx, q) => setBlockedBerths(ctx, q),
  }),
  counterQuote: op({
    schema: z.object({ trainId: docId, classCode: trainClassSchema, quota: trainQuotaSchema.default("GN"), from: stationCode, to: stationCode, date: dateSchema, passengers: z.array(z.object({ age: z.number().int().min(1).max(120), gender: quoteGender })).min(1).max(6), insurance: insuranceChoiceSchema.optional().nullable() }),
    access: OPS,
    handler: (ctx, q) => quoteBooking(ctx, { mode: "train", ...q } as never, { counter: true }),
  }),
  createCounterBooking: op({
    schema: z.object({
      booking: trainBookingInputSchema,
      method: z.enum(["CASH", "UPI", "CARD"]),
      paymentReference: z.string().trim().max(40).optional(),
      useBlocked: z.boolean().optional(),
    }),
    access: OPS,
    handler: (ctx, q) => createCounterBooking(ctx, q),
  }),
  updateTrainPassenger: op({
    schema: z.object({
      bookingId: docId,
      index: z.number().int().min(0).max(5),
      name: nameSchema.optional(),
      age: z.number().int().min(1).max(120).optional(),
      gender: z.enum(["M", "F", "O"]).optional(),
      berth: z.object({ coach: z.string().trim().min(2).max(4), berth: z.number().int().min(1).max(120) }).optional(),
      reason: z.string().trim().min(3).max(300),
    }),
    access: OPS,
    handler: (ctx, q) => updateTrainPassenger(ctx, q),
  }),
  adminCancelBooking: op({
    schema: z.object({ bookingId: docId, reason: z.string().trim().min(3).max(300), passengers: passengerPositions }),
    access: OPS,
    handler: (ctx, q) => cancelBooking(ctx, q.bookingId, q.reason, true, { passengers: q.passengers }),
  }),
  adminQuoteCancellation: op({ schema: z.object({ bookingId: docId, passengers: passengerPositions }), access: ALL_ADMINS, handler: (ctx, q) => quoteCancellation(ctx, q.bookingId, true, q.passengers) }),
  listRefundClaims: op({
    schema: z.object({ status: z.enum(["PENDING", "APPROVED", "REJECTED", "WITHDRAWN", "CLOSED"]).default("PENDING") }),
    access: ALL_ADMINS,
    rate: { limit: 60, windowSec: 60 },
    handler: (_ctx, q) => listRefundClaims(q.status),
  }),
  decideRefundClaim: op({
    schema: z.object({ claimId: docId, decision: z.enum(["approve", "reject"]), amountPaise: z.number().int().min(0).max(100_000_000).optional(), note: z.string().trim().max(500).optional() }),
    access: OPS,
    rate: { limit: 60, windowSec: 300 },
    handler: (ctx, q) => decideRefundClaim(ctx, q),
  }),
  updateRefund: op({
    schema: z.object({ refundId: docId, action: z.enum(["initiate", "sync", "mark_processing", "mark_successful", "mark_failed", "set_amount"]), note: z.string().max(300).optional(), amountPaise: z.number().int().min(0).max(100_000_000).optional() }),
    access: OPS,
    handler: (ctx, q) => adminRefundAction(ctx, q),
  }),
  reviewUpiPayment: op({
    schema: z.object({ bookingId: docId, decision: z.enum(["approve", "reject"]), note: z.string().max(300).optional() }),
    access: OPS,
    handler: (ctx, q) => reviewUpiPayment(ctx, q),
  }),

  setUserRole: op({
    schema: z.object({ uid: z.string().max(128).optional(), email: z.string().email().optional(), role: z.enum(["super_admin", "ops_admin", "support"]).nullable() }),
    access: SUPER,
    handler: (ctx, i) => setUserRole(ctx, i as { uid?: string; email?: string; role: AdminRole | null }),
  }),
  setUserDisabled: op({
    schema: z.object({ uid: z.string().min(1).max(128), disabled: z.boolean(), reason: z.string().trim().min(3).max(300) }),
    access: OPS,
    handler: (ctx, i) => setUserDisabled(ctx, i),
  }),
  updateSupportTicket: op({ schema: S.supportTicketUpdateSchema, access: ALL_ADMINS, handler: (ctx, i) => admin.updateSupportTicket(ctx, i) }),

  seedDemoCatalog: op({
    schema: z.object({ confirm: z.literal("LOAD_TIMETABLE") }),
    access: SUPER,
    handler: async (ctx) => {
      if (process.env.ALLOW_DEMO_SEED === "false") fail("failed-precondition", "Loading the timetable is turned off on this server (ALLOW_DEMO_SEED=false). Remove that setting or set it to true, then try again.");
      const counts = await changes(["trains", "buses"], seedDemoCatalog(db()));
      // From now on runs keep the timetable on real distances; tickets on them move to its times.
      const retimed = await import("./trains/realTimetableSwitch").then((m) => m.startRealTimetable(ctx));
      // Tickets on trains that no longer run on their date (a timetable change): cancelled with a full refund.
      const { moveTicketsToList } = await import("./trains/trainListSwitch");
      // Tickets on trains that have ended move to the new train nearest their time, and only then is the rest cancelled.
      const switched = await moveTicketsToList(ctx);
      const withdrawn = await cancelBookingsOnEndedTrains(ctx, new Set(switched.failed.map((f) => f.id)));
      await writeAuditAsync(ctx, { action: "demo.seed", entityType: "catalog", entityId: "demo", after: { ...counts, ticketsCancelled: withdrawn.cancelled, ticketsRetimed: retimed.moved, ticketsSwitched: switched.moved } });
      return { inserted: counts, withdrawn, retimed, switched };
    },
  }),
};

// Every change made through the API (admin edits, bookings, payments, cancellations) empties the short-lived
// caches straight after it succeeds, so the website shows it at once. Read-only operations leave them alone.
const READ_ONLY = /^(get|list|find|verify|quote|validate|check|lookup|deliverySetup|counterQuote|adminQuote|tatkal(Monitor|Analytics|Inventory))/;
for (const ops of [customerOps, paymentOps, adminOps]) {
  for (const [name, def] of Object.entries(ops)) {
    if (READ_ONLY.test(name)) continue;
    const run = def.handler;
    def.handler = async (ctx, input) => {
      try {
        const out = await run(ctx, input);
        void announce(name, input as Record<string, unknown>, out as Record<string, unknown> | undefined);
        return out;
      } finally {
        invalidateCaches();
      }
    };
  }
}

/** Tells live pages (Socket.IO) about a change an operation just made. Never throws. */
async function announce(name: string, input: Record<string, unknown>, out: Record<string, unknown> | undefined): Promise<void> {
  try {
    const str = (v: unknown) => (typeof v === "string" ? v : undefined);
    if (name === "holdBusSeats" || name === "reserveBusTatkal") {
      live.seatsChanged(String(input.busId), String(input.date), "held", ((out?.seatIds as string[]) ?? []).slice());
      return;
    }
    if (name === "releaseSeatHold") {
      const h = (await db().collection("seatHolds").doc(String(input.holdId)).get()).data();
      if (h) live.seatsChanged(h.busId, h.date, "released", h.seatIds ?? []);
      return;
    }
    if (name === "setTatkalRunQuota" || name === "setBlockedBerths") {
      live.touch({ mode: "train", id: String(input.trainId), date: String(input.startDate ?? input.fromDate) });
      return;
    }
    if (name === "manageSchedule") {
      live.touch({ mode: input.mode === "bus" ? "bus" : "train", id: String(input.entityId), date: String(input.date) });
      return;
    }
    const bookingId = str(out?.bookingId) ?? str(input.bookingId);
    if (bookingId) await live.bookingChanged(bookingId);
  } catch {
    /* live updates are best effort */
  }
}
