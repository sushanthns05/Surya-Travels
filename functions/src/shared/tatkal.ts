/**
 * Surya Travels Tatkal rules (Surya's own trains and buses). Every value here is a default that a Super Admin can
 * change in Admin → Tatkal, and per train or bus. The server evaluates all of them against IST time; the website
 * only displays what the server returns.
 *
 * Trains: a share of every Tatkal class (25% by default) is kept for Tatkal. Tatkal opens on the day before the
 * journey (10:00 AC / 11:00 non-AC by default) and closes some hours before departure (6 h by default), when any
 * unsold Tatkal berths go back to the General quota so RAC and waitlisted passengers can move up before the chart.
 * Buses: a share of each bus's seats (20% by default, the rear seats) is kept for Tatkal; the server picks the
 * seats, keeping a group together. Unsold Tatkal seats become normal seats when Tatkal closes.
 */
import { addDays, istToEpoch } from "./time";
import { HELD_QUOTAS, HELD_QUOTA_NAMES, type HeldQuota } from "./quotas";
import type { TrainClass } from "./types";

export type Quota = "GN" | "TQ" | HeldQuota;
export const QUOTAS = ["GN", "TQ", ...HELD_QUOTAS] as const;
export const QUOTA_NAMES: Record<Quota, string> = { GN: "General", TQ: "Tatkal", ...HELD_QUOTA_NAMES };
/** Which inventory a quota's berths belong to: only Tatkal has its own; the others are kept back within General. */
export const stockOf = (q: Quota | undefined): "GN" | "TQ" => (q === "TQ" ? "TQ" : "GN");

/** Classes that can offer Tatkal (First AC never does). */
export const TATKAL_CLASSES: readonly TrainClass[] = ["2A", "3A", "3E", "SL", "CC", "EC", "2S"] as const;
export const AC_CLASSES: readonly TrainClass[] = ["1A", "2A", "3A", "3E", "CC", "EC"] as const;

/** Defaults (kept as named constants for the help text and older callers). */
export const TATKAL_MAX_PASSENGERS = 4;
export const TATKAL_WL_QUOTA = 20;
export const TATKAL_CHARGE_RUPEES = 75;

export interface TrainTatkalRules {
  enabled: boolean;
  /** Share of each Tatkal class's berths kept for Tatkal (0–50). */
  quotaPercent: number;
  classes: TrainClass[];
  /** Tatkal opens this many days before the train's start date… */
  opensDaysBefore: number;
  /** …at these IST times. */
  acOpenTime: string;
  nonAcOpenTime: string;
  /** Tatkal closes this many hours before departure from the origin; unsold berths then go to General. */
  closeHoursBefore: number;
  chargeRupees: number;
  maxPassengers: number;
  /** Minutes a customer has to pay for a Tatkal booking before the berths are released. */
  holdMinutes: number;
  /** Tatkal waiting-list places per class (0 turns the Tatkal waitlist off). */
  waitlistLimit: number;
}

export interface BusTatkalRules {
  enabled: boolean;
  /** Share of each bus's seats kept for Tatkal (0–50). */
  quotaPercent: number;
  opensDaysBefore: number;
  openTime: string;
  /** Tatkal closes this many hours before departure; unsold Tatkal seats then become normal seats. */
  closeHoursBefore: number;
  chargeRupees: number;
  maxSeats: number;
  holdMinutes: number;
}

export interface TatkalSettings {
  train: TrainTatkalRules;
  bus: BusTatkalRules;
}

export const DEFAULT_TATKAL_SETTINGS: TatkalSettings = {
  train: {
    enabled: true,
    quotaPercent: 25,
    classes: [...TATKAL_CLASSES],
    opensDaysBefore: 1,
    acOpenTime: "10:00",
    nonAcOpenTime: "11:00",
    closeHoursBefore: 6,
    chargeRupees: TATKAL_CHARGE_RUPEES,
    maxPassengers: TATKAL_MAX_PASSENGERS,
    holdMinutes: 10,
    waitlistLimit: TATKAL_WL_QUOTA,
  },
  bus: {
    enabled: true,
    quotaPercent: 20,
    opensDaysBefore: 1,
    openTime: "10:00",
    closeHoursBefore: 2,
    chargeRupees: 50,
    maxSeats: 4,
    holdMinutes: 5,
  },
};

/** Per-train or per-bus changes to the defaults. */
export interface TatkalOverride {
  enabled?: boolean;
  quotaPercent?: number;
  chargeRupees?: number;
  maxPassengers?: number;
  /** Buses only: exactly which seats are Tatkal seats (otherwise the rear seats are used). */
  seatIds?: string[];
}

export function mergeTatkalSettings(stored: Partial<{ train: Partial<TrainTatkalRules>; bus: Partial<BusTatkalRules> }> | undefined): TatkalSettings {
  return {
    train: { ...DEFAULT_TATKAL_SETTINGS.train, ...(stored?.train ?? {}) },
    bus: { ...DEFAULT_TATKAL_SETTINGS.bus, ...(stored?.bus ?? {}) },
  };
}

export function trainTatkalRules(defaults: TrainTatkalRules, train?: { tatkal?: TatkalOverride | null } | null): TrainTatkalRules {
  const o = train?.tatkal ?? {};
  return {
    ...defaults,
    ...(o.enabled !== undefined ? { enabled: defaults.enabled && o.enabled } : {}),
    ...(o.quotaPercent !== undefined ? { quotaPercent: o.quotaPercent } : {}),
    ...(o.chargeRupees !== undefined ? { chargeRupees: o.chargeRupees } : {}),
    ...(o.maxPassengers !== undefined ? { maxPassengers: o.maxPassengers } : {}),
  };
}

export function busTatkalRules(defaults: BusTatkalRules, bus?: { tatkal?: TatkalOverride | null } | null): BusTatkalRules {
  const o = bus?.tatkal ?? {};
  return {
    ...defaults,
    ...(o.enabled !== undefined ? { enabled: defaults.enabled && o.enabled } : {}),
    ...(o.quotaPercent !== undefined ? { quotaPercent: o.quotaPercent } : {}),
    ...(o.chargeRupees !== undefined ? { chargeRupees: o.chargeRupees } : {}),
    ...(o.maxPassengers !== undefined ? { maxSeats: o.maxPassengers } : {}),
  };
}

export const isTatkalClass = (cls: TrainClass, rules: Pick<TrainTatkalRules, "enabled" | "classes"> = DEFAULT_TATKAL_SETTINGS.train) =>
  rules.enabled && rules.classes.includes(cls) && TATKAL_CLASSES.includes(cls);

/** Tatkal charge per chargeable passenger, in paise. */
export function tatkalChargePaise(cls: TrainClass, _basePaise = 0, rules: Pick<TrainTatkalRules, "enabled" | "classes" | "chargeRupees"> = DEFAULT_TATKAL_SETTINGS.train): number {
  return isTatkalClass(cls, rules) ? Math.round(rules.chargeRupees * 100) : 0;
}

/** When Tatkal opens for a train run (start date at the origin), as an epoch. */
export function tatkalOpensAt(startDate: string, cls: TrainClass, rules: Pick<TrainTatkalRules, "opensDaysBefore" | "acOpenTime" | "nonAcOpenTime"> = DEFAULT_TATKAL_SETTINGS.train): number {
  return istToEpoch(addDays(startDate, -rules.opensDaysBefore), AC_CLASSES.includes(cls) ? rules.acOpenTime : rules.nonAcOpenTime);
}

/** When Tatkal closes for a train run whose origin departure is `originDepartureEpoch`. */
export const tatkalClosesAt = (originDepartureEpoch: number, rules: Pick<TrainTatkalRules, "closeHoursBefore"> = DEFAULT_TATKAL_SETTINGS.train) =>
  originDepartureEpoch - rules.closeHoursBefore * 3_600_000;

/** Splits a class's berths into General and Tatkal. Berths 1…general are General; the rest are Tatkal. */
export function tatkalSplit(classCapacity: number, quotaPercent: number): { general: number; tatkal: number } {
  const tatkal = quotaPercent > 0 && classCapacity > 1 ? Math.min(classCapacity - 1, Math.max(1, Math.round((classCapacity * quotaPercent) / 100))) : 0;
  return { general: classCapacity - tatkal, tatkal };
}

/** Kept for older callers: the Tatkal share of a class at the default percentage. */
export function tatkalCapacity(capacity: number): number {
  return tatkalSplit(capacity, DEFAULT_TATKAL_SETTINGS.train.quotaPercent).tatkal;
}

/** Bus Tatkal window for a trip. */
export function busTatkalWindow(date: string, departureEpoch: number, rules: BusTatkalRules): { opensAtEpoch: number; closesAtEpoch: number } {
  return { opensAtEpoch: istToEpoch(addDays(date, -rules.opensDaysBefore), rules.openTime), closesAtEpoch: departureEpoch - rules.closeHoursBefore * 3_600_000 };
}

/** Booking status shown for a Tatkal quota. */
export type TatkalStatus = "NOT_OPEN" | "AVAILABLE" | "LIMITED_AVAILABILITY" | "WAITLIST" | "SOLD_OUT" | "CLOSED";

export const TATKAL_STATUS_TEXT: Record<TatkalStatus, string> = {
  NOT_OPEN: "Not open yet",
  AVAILABLE: "Available",
  LIMITED_AVAILABILITY: "Few left",
  WAITLIST: "Waitlist",
  SOLD_OUT: "Sold out",
  CLOSED: "Closed",
};

export function tatkalStatusOf(args: { now: number; opensAtEpoch: number; closesAtEpoch: number; open: boolean; free: number; total: number; waitlistOpen: boolean }): TatkalStatus {
  if (!args.open || args.now >= args.closesAtEpoch) return "CLOSED";
  if (args.now < args.opensAtEpoch) return "NOT_OPEN";
  if (args.free > 0) return args.free <= Math.max(2, Math.ceil(args.total * 0.2)) ? "LIMITED_AVAILABILITY" : "AVAILABLE";
  return args.waitlistOpen ? "WAITLIST" : "SOLD_OUT";
}
