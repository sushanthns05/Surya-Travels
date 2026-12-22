/** Berth preferences and "book only if" rules, shared by the booking form and the server's berth allocation. */
import type { TrainClass } from "./types";

export const BERTH_PREFERENCES = ["NO_PREF", "LOWER", "MIDDLE", "UPPER", "SIDE_LOWER", "SIDE_UPPER", "WINDOW", "AISLE"] as const;
export type BerthPreference = (typeof BERTH_PREFERENCES)[number];

/** Classes with seats instead of berths. */
export const CHAIR_CLASSES: readonly TrainClass[] = ["CC", "EC", "2S"];

/** Preferences that exist in a class (no middle berth in 2A, no lower berth in a chair car). */
export function berthPreferencesFor(cls: TrainClass): BerthPreference[] {
  if (CHAIR_CLASSES.includes(cls)) return ["NO_PREF", "WINDOW", "AISLE"];
  if (cls === "1A") return ["NO_PREF", "LOWER", "UPPER"];
  if (cls === "2A") return ["NO_PREF", "LOWER", "UPPER", "SIDE_LOWER", "SIDE_UPPER"];
  return ["NO_PREF", "LOWER", "MIDDLE", "UPPER", "SIDE_LOWER", "SIDE_UPPER"];
}

/**
 * What the customer insists on. When it can't be met nothing is booked.
 * CONFIRMED: every passenger gets a confirmed berth. SAME_COACH: all confirmed in one coach.
 * ONE_LOWER: all confirmed, with at least one lower (or side lower) berth.
 */
export const BERTH_RULES = ["NONE", "CONFIRMED", "SAME_COACH", "ONE_LOWER"] as const;
export type BerthRule = (typeof BERTH_RULES)[number];

export const BERTH_RULE_LABELS: Record<BerthRule, string> = {
  NONE: "Book anyway (RAC or waitlist is fine)",
  CONFIRMED: "Only if everyone gets a confirmed berth",
  SAME_COACH: "Only if everyone is confirmed in the same coach",
  ONE_LOWER: "Only if confirmed with at least one lower berth",
};

export function berthRulesFor(cls: TrainClass): BerthRule[] {
  return CHAIR_CLASSES.includes(cls) ? ["NONE", "CONFIRMED", "SAME_COACH"] : [...BERTH_RULES];
}

export const isLowerBerth = (berthType: string | undefined) => berthType === "LB" || berthType === "SL";

/** Berth types that meet a preference: the first is what was asked for, the second the nearest alternative. */
const MATCHES: Partial<Record<BerthPreference, [string, string?]>> = {
  LOWER: ["LB", "SL"],
  MIDDLE: ["MB"],
  UPPER: ["UB", "SU"],
  SIDE_LOWER: ["SL", "LB"],
  SIDE_UPPER: ["SU", "UB"],
  WINDOW: ["WS"],
  AISLE: ["AS"],
};

/** 0 = the preference is met (or there is none), 30 = nearest alternative, 100 = not met. */
export function preferencePenalty(pref: string | undefined, cls: TrainClass, berthType: string): number {
  const p = (pref ?? "NO_PREF") as BerthPreference;
  if (p === "NO_PREF" || !berthPreferencesFor(cls).includes(p)) return 0;
  const [first, second] = MATCHES[p] ?? [];
  return berthType === first ? 0 : berthType === second ? 30 : 100;
}
