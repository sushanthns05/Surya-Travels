import type { TatkalOverride, TatkalStatus } from "./tatkal";
import type { PublicHeldQuota } from "./quotas";
import type { PassengerConcession } from "./concessions";
import type { WaitlistChance } from "./findSeat";
/** Domain types shared by the web client and Cloud Functions. Amounts are in paise unless named *Rupees. */

export const TRAIN_CLASSES = ["1A", "2A", "3A", "3E", "SL", "CC", "EC", "2S"] as const;
export type TrainClass = (typeof TRAIN_CLASSES)[number];

export const TRAIN_CLASS_NAMES: Record<TrainClass, string> = {
  "1A": "First AC",
  "2A": "AC 2 Tier",
  "3A": "AC 3 Tier",
  "3E": "AC 3 Economy",
  SL: "Sleeper",
  CC: "AC Chair Car",
  EC: "Executive Chair Car",
  "2S": "Second Sitting",
};

export type TransportMode = "train" | "bus";
export type Gender = "M" | "F" | "O";
export type AdminRole = "super_admin" | "ops_admin" | "support";
export const ADMIN_ROLES: AdminRole[] = ["super_admin", "ops_admin", "support"];

export interface TrainStop {
  code: string;
  arrival: string | null; // HH:MM or null at origin
  departure: string | null; // HH:MM or null at destination
  dayOffset: number; // days after train start date
  distanceKm: number; // from origin
}

export interface TrainClassConfig {
  fareRupees: number; // full-route base fare per passenger
  capacity: number; // berths/seats per journey (simulated)
}

export interface Train {
  id: string;
  number: string;
  name: string;
  type: string;
  stops: TrainStop[];
  stationCodes: string[];
  runningDays: number[];
  classes: Partial<Record<TrainClass, TrainClassConfig>>;
  active: boolean;
  isDemo: boolean;
  provider: string;
  routeId?: string | null;
  /** First date (YYYY-MM-DD, IST) this service runs; null/absent = already in service. */
  serviceStartDate?: string | null;
  /** Last start date (YYYY-MM-DD, IST) this service runs; null/absent = no end. */
  serviceEndDate?: string | null;
  /** Per-train Tatkal settings that override the defaults in Admin → Tatkal. */
  tatkal?: TatkalOverride | null;
  /** Coaches from the engine back, as set by the admins (e.g. ENG, H1, A1, S1). Missing = the usual order. */
  coachOrder?: string[] | null;
  /** Stations where the train leaves in the opposite direction, so its coaches stand the other way round afterwards. */
  reversesAt?: string[] | null;
  /**
   * The stops and fares it had before its stations were changed: runs that left their first station before `until`
   * (epoch ms) finish on them.
   */
  earlier?: { until: number; stops: TrainStop[]; classes: Partial<Record<TrainClass, TrainClassConfig>> } | null;
  /** A Surya flagship train: shown first in search, marked Featured, and planned first on the line. */
  featured?: boolean;
}

export type AvailabilityStatus = "AVAILABLE" | "RAC" | "WAITLIST" | "NOT_AVAILABLE" | "BOOKING_CLOSED" | "NOT_OPEN_YET";

export interface ClassAvailability {
  classCode: TrainClass;
  status: AvailabilityStatus;
  count: number; // seats available / RAC position / WL position
  farePaise: number; // per adult passenger, Smart Fare included
  simulated: boolean;
  /** Smart Fare increase included in farePaise, when any. */
  smartFare?: { pct: number; reasons: string[] };
  /** Share of this class's berths already booked (0–100), from real bookings. */
  bookedPct?: number;
  /** True once the chart is prepared (4 h before departure): RAC/WL no longer moves. */
  chartPrepared?: boolean;
  /** Set while vacant berths are being sold after the chart (current booking): when that closes. */
  currentBooking?: { closesAtEpoch: number };
  /** Tatkal quota for this class, when offered. farePaise includes the Tatkal charge. */
  tatkal?: TatkalAvailability;
  /** Other quotas customers can book in this class, when offered. */
  quotas?: Partial<Record<PublicHeldQuota, QuotaAvailability>>;
  /** Waitlisted classes only: how often past tickets at this position were confirmed. Missing when there is too little to go on. */
  chance?: WaitlistChance;
}

export interface QuotaAvailability {
  status: AvailabilityStatus;
  count: number;
  farePaise: number;
  /** Premium Tatkal only: percent added to the fare right now, and when booking opens. */
  premiumPct?: number;
  opensAtEpoch?: number;
  maxPassengers: number;
}

export interface TatkalAvailability {
  status: AvailabilityStatus;
  count: number;
  farePaise: number;
  tatkalChargePaise: number;
  opensAtEpoch: number;
  /** When Tatkal closes for this run (unsold berths then go to General). */
  closesAtEpoch?: number;
  /** Berths in the Tatkal quota, and how many are still free. */
  quota?: number;
  free?: number;
  tatkalStatus?: TatkalStatus;
  maxPassengers?: number;
  simulated: boolean;
}

export interface TrainSearchResult {
  trainId: string;
  number: string;
  name: string;
  type: string;
  from: string;
  to: string;
  departure: string;
  arrival: string;
  departureEpoch: number;
  arrivalEpoch: number;
  durationMin: number;
  distanceKm: number;
  runningDays: number[];
  startDate: string;
  journeyDate: string;
  classes: ClassAvailability[];
  isDemo: boolean;
  provider: string;
  featured?: boolean;
}

export type BusAcType = "AC" | "NON_AC";
export type BusSeatType = "SLEEPER" | "SEATER" | "SEMI_SLEEPER" | "SEATER_SLEEPER";

export interface BusPoint {
  id: string;
  name: string;
  time: string; // HH:MM
  dayOffset: number;
  address?: string;
  /** City or town the point is in (absent on older buses: the bus's start or end city). */
  cityId?: string;
  /** Road kilometres from the bus's first boarding point. */
  km?: number;
  lat?: number;
  lng?: number;
  /** Minutes the bus stops here (bus stands on the way). */
  haltMin?: number;
}

export interface Bus {
  id: string;
  operatorId: string;
  operatorName: string;
  fleetNo: string;
  name: string;
  acType: BusAcType;
  seatType: BusSeatType;
  layoutKey: string;
  fromCityId: string;
  toCityId: string;
  routeId?: string | null;
  departureTime: string;
  durationMin: number;
  boardingPoints: BusPoint[];
  droppingPoints: BusPoint[];
  /** Bus stands on the way, between the boarding and the dropping points; passengers board and get off there too. */
  via?: BusPoint[];
  amenities: string[];
  runningDays: number[];
  fares: { seater?: number; sleeper?: number; upper?: number }; // rupees
  ladiesSeats: string[];
  active: boolean;
  isDemo: boolean;
  provider: string;
  rating?: { average: number; count: number } | null;
  /** First date (YYYY-MM-DD, IST) this service runs; null/absent = already in service. */
  serviceStartDate?: string | null;
  /** Per-bus Tatkal settings that override the defaults in Admin → Tatkal. */
  tatkal?: TatkalOverride | null;
}

export interface BusSearchResult {
  busId: string;
  operatorName: string;
  fleetNo: string;
  name: string;
  acType: BusAcType;
  seatType: BusSeatType;
  fromCityId: string;
  toCityId: string;
  date: string;
  departure: string;
  arrival: string;
  departureEpoch: number;
  arrivalEpoch: number;
  durationMin: number;
  boardingPoints: BusPoint[];
  droppingPoints: BusPoint[];
  /** The bus's own first and last city, when the search is for a part of its route. */
  routeFromCityId?: string;
  routeToCityId?: string;
  amenities: string[];
  seatsAvailable: number;
  totalSeats: number;
  minFarePaise: number;
  rating: { average: number; count: number } | null;
  /** Tatkal seats on this trip, when the bus offers Tatkal. */
  tatkal?: { status: TatkalStatus; free: number; total: number; opensAtEpoch: number; closesAtEpoch: number; chargePaise: number; maxSeats: number };
  bookingOpen: boolean;
  isDemo: boolean;
  provider: string;
}

export type SeatState = "AVAILABLE" | "BOOKED" | "HELD" | "MINE" | "TATKAL";

export interface FareBreakdown {
  basePaise: number;
  discountPaise: number;
  convenienceFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  couponCode: string | null;
  lines: { label: string; amountPaise: number }[];
  /** Concessions given to passengers. Their total is part of discountPaise. */
  concessions?: PassengerConcession[];
  /** Optional travel insurance, part of the total. */
  insurancePaise?: number;
}

export type BookingStatus =
  | "PENDING_PAYMENT"
  | "CONFIRMED"
  | "CANCELLED"
  | "EXPIRED"
  | "FAILED";

export type PaymentStatus = "PENDING" | "PAID" | "FAILED" | "REFUND_PENDING" | "REFUNDED" | "PARTIALLY_REFUNDED";
export type RefundStatus = "PENDING" | "PROCESSING" | "SUCCESSFUL" | "FAILED";

export interface PassengerInput {
  name: string;
  age: number;
  gender: Gender;
  berthPreference?: string;
  nationality?: string;
  seatId?: string;
}

export interface FeeSettings {
  convenienceFeeFlatRupees: number;
  convenienceFeePercent: number;
  gstPercentOnFee: number;
  holdMinutes: number;
  paymentWindowMinutes: number;
  maxTrainPassengers: number;
  maxBusSeats: number;
  bookingWindowDays: number;
}

export const DEFAULT_FEE_SETTINGS: FeeSettings = {
  convenienceFeeFlatRupees: 20,
  convenienceFeePercent: 0,
  gstPercentOnFee: 18,
  holdMinutes: 10,
  paymentWindowMinutes: 15,
  maxTrainPassengers: 6,
  maxBusSeats: 6,
  bookingWindowDays: 120,
};

/** How bookings are taken (Admin → Settings). */
export interface BookingSettings {
  /** Sell a train berth again on the stretches of the route where nobody holds it. */
  segmentWise: boolean;
  /** Every booking needs a photo ID (type and last 4 characters) of one passenger aged 12 or over. */
  requireIdProof: boolean;
  /** Customers may choose a later boarding station until the chart is prepared. */
  boardingChange: boolean;
  /** Customers may transfer a confirmed ticket to a family member, once, until this many hours before departure. */
  ticketTransfer: boolean;
  transferHoursBefore: number;
  /** Berths still vacant after the chart are sold online until this many minutes before departure. */
  currentBooking: boolean;
  currentBookingCloseMinutes: number;
  /** Customers may claim a refund for a cancelled train, a long delay or not travelling; an admin decides. */
  refundClaims: boolean;
  /** Days after the scheduled arrival during which a claim can be made. */
  claimWindowDays: number;
  /** Smallest recorded delay at the boarding station that counts as a long delay. */
  claimMinDelayMinutes: number;
  /** With the customer's consent, tickets still waitlisted when the chart is prepared move to another train instead of being cancelled. */
  alternateTrain: boolean;
  /** The other train leaves at most this many hours after the one booked. */
  alternateMaxHours: number;
  /** Offer journeys with one change when there is no direct train. */
  connections: boolean;
  /** Shortest safe time to change trains. */
  connectionMinMinutes: number;
  /** Show how often tickets like this were confirmed, once there are enough past bookings. */
  waitlistChance: boolean;
  /** Customers may order meals for their train journey and pay when they get them. Needs a menu and staff to deliver. */
  meals: boolean;
  /** Orders close this many minutes before the train reaches the station. */
  mealCutoffMinutes: number;
  /** Most items for each passenger at one station. */
  mealMaxPerPassenger: number;
  /** Send alerts to the phones and browsers where customers switched them on. */
  pushAlerts: boolean;
  /** Passengers hear about a reported delay once it is this long, and again each time it changes by this much. */
  delayAlertMinutes: number;
}

export const DEFAULT_BOOKING_SETTINGS: BookingSettings = {
  segmentWise: false,
  requireIdProof: true,
  boardingChange: true,
  ticketTransfer: true,
  transferHoursBefore: 24,
  currentBooking: true,
  currentBookingCloseMinutes: 30,
  refundClaims: true,
  claimWindowDays: 3,
  claimMinDelayMinutes: 180,
  alternateTrain: true,
  alternateMaxHours: 12,
  connections: true,
  connectionMinMinutes: 60,
  waitlistChance: true,
  meals: false,
  mealCutoffMinutes: 120,
  mealMaxPerPassenger: 3,
  pushAlerts: true,
  delayAlertMinutes: 15,
};

export interface CancellationSlab {
  hoursBefore: number; // applies when departure is at least this many hours away
  refundPercent: number; // of (base fare − discount)
}

export interface CancellationRules {
  train: CancellationSlab[];
  bus: CancellationSlab[];
  trainFlatChargeRupees: Partial<Record<TrainClass, number>>;
}

export const DEFAULT_CANCELLATION_RULES: CancellationRules = {
  train: [
    { hoursBefore: 48, refundPercent: 90 },
    { hoursBefore: 12, refundPercent: 75 },
    { hoursBefore: 4, refundPercent: 50 },
    { hoursBefore: 0, refundPercent: 0 },
  ],
  bus: [
    { hoursBefore: 24, refundPercent: 90 },
    { hoursBefore: 12, refundPercent: 75 },
    { hoursBefore: 6, refundPercent: 50 },
    { hoursBefore: 0, refundPercent: 0 },
  ],
  trainFlatChargeRupees: { "1A": 240, "2A": 200, "3A": 180, "3E": 180, SL: 120, CC: 180, EC: 240, "2S": 60 },
};

export interface Coupon {
  code: string;
  description: string;
  type: "PERCENT" | "FLAT";
  value: number; // percent or rupees
  maxDiscountRupees: number | null;
  minAmountRupees: number;
  modes: TransportMode[];
  validFrom: string; // YYYY-MM-DD
  validTo: string; // YYYY-MM-DD
  usageLimit: number | null;
  perUserLimit: number;
  usedCount: number;
  active: boolean;
}
