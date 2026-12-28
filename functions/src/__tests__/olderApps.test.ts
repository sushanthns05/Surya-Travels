/**
 * People keep the version they installed until they choose to update, but the server changes for everybody at once. So it
 * must go on taking what older versions send. These are the requests of version 1.1.0, the first with this choice.
 *
 * Never edit a request here to make a failing test pass: customers' phones still send it. Make the server take both.
 * When a new version sends something new, add a request below the old one.
 */
import { describe, expect, it } from "vitest";
import { adminOps, customerOps, paymentOps, publicOps } from "../api";
import { masterPersonSchema } from "../shared/masterList";

const OPS = { publicOps, customerOps, paymentOps, adminOps };
type Group = keyof typeof OPS;

const contact = { phone: "9876543210", email: "someone@example.com" };
const person = { name: "Asha Rao", age: 34, gender: "F" };
const flyer = { offerPassengerId: "pas_1", title: "ms", givenName: "Asha", familyName: "Rao", gender: "f", bornOn: "1992-01-31", nationality: "IN" };
const key = "abcdefgh12345678";

/** Every operation the app of 1.1.0 calls. */
const NAMES: Record<Group, string> = {
  publicOps:
    "dataGet dataQuery dataWrite aircraftType availabilityCalendar findAlternatives findBuses findTrains flightBoard flightConfig flightsInAir flightsOnRoute getAirports getBusRunningStatus getBusSeatAvailability getCoachPosition getConfig getFlightOffer getTrainDetails getTrainRunningStatus insuranceOptions listAirlines listAirports listCustomStations liveActivity lookupBooking pnrStatus searchAirports searchBuses searchFlights searchTrains trackFlight trackFlightDetail vacantBerths",
  customerOps:
    "bootstrapSuperAdmin cancelBooking cancelFlightBooking cancelMealOrder changeBoarding createBooking createFlightBooking createUserProfile deleteFlightTraveller fileRefundClaim getBoardingOptions getClaimOptions getFlightBooking getMealOptions holdBusSeats listFlightBookings listFlightTravellers placeMealOrder quoteBooking quoteCancellation quoteFlightCancellation releaseSeatHold removePushToken reserveBusTatkal saveFlightTraveller savePushToken setAlternateConsent transferTicket validateCoupon withdrawRefundClaim checkRefundStatus verifyAdminAccess",
  paymentOps: "completeDemoPayment completeFlightTestPayment createFlightPaymentOrder createPaymentOrder submitFlightUpi submitUpiPayment verifyFlightPayment verifyPayment",
  adminOps:
    "adminCancelBooking adminQuoteCancellation counterQuote createCounterBooking decideRefundClaim findTrainByNumber getAdminAnalytics getTrainChart getTrainInventory listMealOrders listRefundClaims listSchedules listStations manageSchedule reportBusDelay reportTrainDelay reviewUpiPayment sendTrainChartEmail setBlockedBerths updateMealOrder updateRefund updateSupportTicket updateTrainPassenger",
};

/** The searches, bookings and payments, as sent. The shortest form of each has only what every version sends. */
const REQUESTS: [Group, string, unknown][] = [
  ["publicOps", "searchTrains", { from: "SBC", to: "MYS", date: "2027-01-10" }],
  ["publicOps", "searchTrains", { from: "SBC", to: "MYS", date: "2027-01-10", classCode: "SL" }],
  ["publicOps", "searchBuses", { fromCityId: "bengaluru", toCityId: "mysuru", date: "2027-01-10" }],
  ["publicOps", "getBusSeatAvailability", { busId: "bus1", date: "2027-01-10" }],
  ["publicOps", "searchFlights", { slices: [{ from: "BLR", to: "DXB", date: "2027-01-10" }], adults: 1 }],
  ["publicOps", "pnrStatus", { pnr: "1234567890" }],
  ["publicOps", "lookupBooking", { reference: "ST123456", contact: "9876543210" }],
  ["customerOps", "quoteBooking", { mode: "train", trainId: "t1", classCode: "SL", from: "SBC", to: "MYS", passengers: [{ age: 34 }] }],
  ["customerOps", "quoteBooking", { mode: "train", trainId: "t1", classCode: "SL", quota: "LD", date: "2027-01-10", from: "SBC", to: "MYS", passengers: [{ age: 34, gender: "F" }], couponCode: null, insurance: { companyId: "c1", premiumPaise: 45 } }],
  ["customerOps", "quoteBooking", { mode: "bus", busId: "bus1", seatIds: ["A1"] }],
  ["customerOps", "holdBusSeats", { busId: "bus1", date: "2027-01-10", seatIds: ["A1"] }],
  ["customerOps", "createBooking", { mode: "train", trainId: "t1", date: "2027-01-10", from: "SBC", to: "MYS", classCode: "SL", passengers: [person], contact, idProof: { type: "AADHAAR", last4: "1234" }, idempotencyKey: key }],
  ["customerOps", "createBooking", { mode: "train", trainId: "t1", date: "2027-01-10", from: "SBC", to: "MYS", classCode: "SL", quota: "PT", quotedTotalPaise: 120000, passengers: [{ ...person, berthPreference: "NO_PREF", nationality: "Indian" }], contact, berthRule: "NONE", idProof: { type: "AADHAAR", last4: "1234" }, alternateOk: true, couponCode: null, insurance: null, idempotencyKey: key }],
  ["customerOps", "createBooking", { mode: "bus", holdId: "hold1234", boardingPointId: "b1", droppingPointId: "d1", passengers: [{ ...person, seatId: "A1" }], contact, idProof: { type: "AADHAAR", last4: "1234" }, idempotencyKey: key }],
  ["customerOps", "createFlightBooking", { offerId: "offer_1234", passengers: [flyer], contact: { email: "someone@example.com", phone: "+919876543210" }, acceptedTotalPaise: 500000, idempotencyKey: key }],
  ["customerOps", "quoteCancellation", { bookingId: "b1" }],
  ["customerOps", "cancelBooking", { bookingId: "b1", reason: "Plans changed" }],
  ["customerOps", "cancelBooking", { bookingId: "b1", reason: "Plans changed", passengers: [0] }],
  // Signing in: 3.0.0, then with the PINs and passwords that have to be changed (3.1.0).
  ["publicOps", "quickSignIn", { deviceId: "d".repeat(22), deviceKey: "k".repeat(43), pin: "2580" }],
  ["publicOps", "quickSignIn", { deviceId: "d".repeat(22), deviceKey: "k".repeat(43), pin: "2580", newPin: "8642", renew: true }],
  ["customerOps", "quickSignInSetup", { pin: "2580" }],
  ["customerOps", "signInCheck", { deviceId: "d".repeat(22), deviceKey: "k".repeat(43), password: "Local-Test-1!" }],
  ["customerOps", "signInCheck", {}],
  ["customerOps", "changePassword", { password: "Local-Test-2!" }],
  ["paymentOps", "createPaymentOrder", { bookingId: "b1" }],
  ["paymentOps", "submitUpiPayment", { bookingId: "b1", utr: "123456789012" }],
  ["paymentOps", "verifyPayment", { bookingId: "b1", razorpayOrderId: "order_1", razorpayPaymentId: "pay_12", razorpaySignature: "0123456789abcdef" }],
];

describe("requests of versions people still have", () => {
  it.each(Object.entries(NAMES) as [Group, string][])("%s: every operation is still there", (group, names) => {
    expect(names.split(" ").filter((n) => !(n in OPS[group]))).toEqual([]);
  });

  it.each(REQUESTS)("%s %s takes the request of 1.1.0", (group, name, data) => {
    const r = OPS[group][name]!.schema.safeParse(data);
    expect(r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`)).toEqual([]);
  });

  it("a saved passenger with only a name, age and gender is still accepted", () => {
    expect(masterPersonSchema.safeParse(person).success).toBe(true);
  });

  it("a field the server does not know is ignored, so an app may be newer than the server", () => {
    const [, name, data] = REQUESTS.find(([, n]) => n === "createBooking")!;
    expect(customerOps[name]!.schema.safeParse({ ...(data as object), someNewField: "x" }).success).toBe(true);
  });
});
