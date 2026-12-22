/**
 * Surya Travels booking quotas besides General and Tatkal. Each one keeps some berths of a class back from General
 * sale on every run; what is left when Tatkal closes for the run goes to General, waiting passengers first. All of
 * them are off until a Super Admin switches them on (Admin → Quotas), where the berths per class are also set.
 *
 * These quotas sell confirmed berths only: when one is full the customer books General instead, so there is no
 * separate waiting list. They give no fare discount.
 */
import { CHAIR_CLASSES } from "./berths";
import type { TrainClass } from "./types";

/** In the order berths are set aside when a class is too small for all of them. */
export const HELD_QUOTAS = ["HP", "SS", "LD", "EQ", "DP", "PT"] as const;
export type HeldQuota = (typeof HELD_QUOTAS)[number];
/** Quotas customers can book themselves. The others (duty pass, emergency) are issued by admins at the counter. */
export const PUBLIC_HELD_QUOTAS = ["PT", "LD", "SS", "HP"] as const;
export type PublicHeldQuota = (typeof PUBLIC_HELD_QUOTAS)[number];

export const HELD_QUOTA_NAMES: Record<HeldQuota, string> = {
  HP: "Disability",
  SS: "Senior Citizen",
  LD: "Ladies",
  EQ: "Emergency",
  DP: "Duty Pass",
  PT: "Premium Tatkal",
};

/** Who may use a quota, in words the customer sees. */
export const HELD_QUOTA_HELP: Record<HeldQuota, string> = {
  HP: "For a passenger with a disability, who may bring one companion. Enter the passenger with the disability first. Staff check the original certificate on board.",
  SS: "For passengers aged 60 or over. Lower berths are given first. Staff check proof of age on board.",
  LD: "For women, and children under 12 travelling with them.",
  EQ: "Emergency travel approved by Surya Travels. Issued by admins only.",
  DP: "Staff travelling on a duty pass. Issued by admins only.",
  PT: "Opens and closes with Tatkal. The fare rises as berths are sold. Confirmed tickets are not refundable.",
};

export const isHeldQuota = (q: string | undefined | null): q is HeldQuota => (HELD_QUOTAS as readonly string[]).includes(q ?? "");
export const isStaffQuota = (q: string | undefined | null) => q === "EQ" || q === "DP";

export const SENIOR_AGE = 60;
/** Below this age a passenger counts as a child in the Ladies quota. */
export const LADIES_CHILD_AGE = 12;

export type BerthsPerClass = Partial<Record<TrainClass, number>>;
export interface HeldQuotaRules {
  enabled: boolean;
  /** Berths kept on each train run, by class. */
  berths: BerthsPerClass;
  maxPassengers: number;
}
export interface QuotaSettings {
  quotas: Record<HeldQuota, HeldQuotaRules>;
  /** Premium Tatkal: percent added to the fare for the first berth, rising towards the maximum as berths sell. */
  premium: { startPct: number; maxPct: number };
}

export const DEFAULT_QUOTA_SETTINGS: QuotaSettings = {
  quotas: {
    HP: { enabled: false, maxPassengers: 2, berths: { "2A": 2, "3A": 2, "3E": 2, SL: 4, CC: 2, "2S": 4 } },
    SS: { enabled: false, maxPassengers: 2, berths: { "1A": 2, "2A": 4, "3A": 4, "3E": 4, SL: 6 } },
    LD: { enabled: false, maxPassengers: 4, berths: { "2A": 2, "3A": 4, "3E": 4, SL: 6, CC: 4, "2S": 10 } },
    EQ: { enabled: false, maxPassengers: 6, berths: { "1A": 2, "2A": 2, "3A": 4, "3E": 4, SL: 6, CC: 2, EC: 2, "2S": 4 } },
    DP: { enabled: false, maxPassengers: 6, berths: { "2A": 2, "3A": 2, "3E": 2, SL: 4 } },
    PT: { enabled: false, maxPassengers: 4, berths: { "2A": 4, "3A": 12, "3E": 12, SL: 20, CC: 6, EC: 4, "2S": 20 } },
  },
  premium: { startPct: 30, maxPct: 100 },
};

export function mergeQuotaSettings(stored: { quotas?: Partial<Record<HeldQuota, Partial<HeldQuotaRules>>>; premium?: Partial<QuotaSettings["premium"]> } | undefined): QuotaSettings {
  const d = DEFAULT_QUOTA_SETTINGS;
  return {
    quotas: Object.fromEntries(HELD_QUOTAS.map((q) => [q, { ...d.quotas[q], ...(stored?.quotas?.[q] ?? {}) }])) as QuotaSettings["quotas"],
    premium: { ...d.premium, ...(stored?.premium ?? {}) },
  };
}

export type QuotaCounts = Record<HeldQuota, number>;
export const quotaCounts = (c: Partial<QuotaCounts> = {}): QuotaCounts => Object.fromEntries(HELD_QUOTAS.map((q) => [q, c[q] ?? 0])) as QuotaCounts;
export const heldTotal = (c: Partial<QuotaCounts> | undefined) => HELD_QUOTAS.reduce((n, q) => n + (c?.[q] ?? 0), 0);

/** Senior Citizen berths are about lower berths, so seated classes don't have the quota. */
export const quotaOffered = (s: QuotaSettings, q: HeldQuota, cls: TrainClass) =>
  s.quotas[q].enabled && (s.quotas[q].berths[cls] ?? 0) > 0 && !(q === "SS" && CHAIR_CLASSES.includes(cls));

/** Berths each quota keeps in a class with `capacity` General berths. Together they never take more than half. */
export function quotaTargets(s: QuotaSettings, cls: TrainClass, capacity: number, premium: boolean): QuotaCounts {
  let room = Math.floor(capacity / 2);
  const out = quotaCounts();
  for (const q of HELD_QUOTAS) {
    if (!quotaOffered(s, q, cls) || (q === "PT" && !premium)) continue;
    out[q] = Math.min(room, s.quotas[q].berths[cls] ?? 0);
    room -= out[q];
  }
  return out;
}

/** Percent added to the fare for the next Premium Tatkal booking. */
export function premiumPct(rules: QuotaSettings["premium"], sold: number, total: number): number {
  const share = total > 0 ? Math.min(1, Math.max(0, sold / total)) : 0;
  return Math.round(rules.startPct + Math.max(0, rules.maxPct - rules.startPct) * share);
}
/** The amount that percentage adds to a fare, in whole rupees (as paise). */
export const premiumChargePaise = (farePaise: number, pct: number) => Math.round((farePaise * pct) / 10_000) * 100;

/** Why these passengers can't use a quota, or null when they can. Used by the forms and enforced by the server. */
export function quotaPassengerError(q: string | undefined | null, passengers: { age: number; gender: string }[], maxPassengers: number): string | null {
  if (!isHeldQuota(q)) return null;
  if (passengers.length > maxPassengers) return `At most ${maxPassengers} passenger${maxPassengers === 1 ? "" : "s"} per ${HELD_QUOTA_NAMES[q]} booking.`;
  if (q === "LD" && passengers.some((p) => p.age >= LADIES_CHILD_AGE && p.gender !== "F")) return `The Ladies quota is only for women, and children under ${LADIES_CHILD_AGE} travelling with them.`;
  if (q === "SS" && passengers.some((p) => p.age < SENIOR_AGE)) return `Every passenger must be ${SENIOR_AGE} or over in the Senior Citizen quota.`;
  return null;
}
