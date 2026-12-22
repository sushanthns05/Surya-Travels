/**
 * Fare concessions on train tickets. Admins set the percentages (Admin → Settings); every one starts at 0%.
 * The server works them out from the passengers' ages, genders and quota, and shows them as lines in the fare.
 * The website never sends an amount.
 */
import type { Quota } from "./tatkal";
import { SENIOR_AGE } from "./quotas";

export const CONCESSION_KINDS = ["DISABILITY", "SENIOR", "CHILD", "WOMAN"] as const;
export type ConcessionKind = (typeof CONCESSION_KINDS)[number];
export const CONCESSION_NAMES: Record<ConcessionKind, string> = { DISABILITY: "Disability", SENIOR: "Senior citizen", CHILD: "Child", WOMAN: "Women's" };
/** Percent taken off the fare of each passenger who qualifies. */
export type ConcessionSettings = Record<ConcessionKind, number>;
export const DEFAULT_CONCESSIONS: ConcessionSettings = { DISABILITY: 0, SENIOR: 0, CHILD: 0, WOMAN: 0 };
export const MAX_CONCESSION_PCT = 75;
/** Children from this age pay (under-5s already travel free)… */
const CHILD_FROM = 5;
/** …and count as children below this age. */
export const CHILD_CONCESSION_AGE = 12;

/** A concession given to one passenger of a ticket. Kept with the fare, so refunds follow what each person paid. */
export interface PassengerConcession {
  passenger: number;
  kind: ConcessionKind;
  pct: number;
  amountPaise: number;
}

interface Person {
  age: number;
  gender?: string;
}

/** Tatkal fares never carry a concession. */
export const concessionQuota = (q: Quota | undefined | null) => q !== "TQ" && q !== "PT";

function kindsFor(p: Person, quota: Quota): ConcessionKind[] {
  return CONCESSION_KINDS.filter((k) =>
    k === "DISABILITY" ? quota === "HP" : k === "SENIOR" ? p.age >= SENIOR_AGE : k === "CHILD" ? p.age >= CHILD_FROM && p.age < CHILD_CONCESSION_AGE : p.gender === "F" && p.age >= CHILD_CONCESSION_AGE,
  );
}

/** The concession of each passenger on a ticket: only the largest one they qualify for, in whole rupees. */
export function concessionsFor(passengers: Person[], quota: Quota | undefined, farePaise: number, s: ConcessionSettings): PassengerConcession[] {
  if (!concessionQuota(quota)) return [];
  return passengers.flatMap((p, passenger) => {
    if (p.age < CHILD_FROM) return [];
    const kind = kindsFor(p, quota ?? "GN").reduce<ConcessionKind | null>((best, k) => (s[k] > (best ? s[best] : 0) ? k : best), null);
    if (!kind) return [];
    const pct = Math.min(MAX_CONCESSION_PCT, s[kind]);
    const amountPaise = Math.floor((farePaise * pct) / 10_000) * 100;
    return amountPaise > 0 ? [{ passenger, kind, pct, amountPaise }] : [];
  });
}

/** One fare line for each kind, e.g. "Senior citizen concession 40% (2)". */
export function concessionLines(list: PassengerConcession[]): { label: string; amountPaise: number }[] {
  return CONCESSION_KINDS.flatMap((k) => {
    const of = list.filter((c) => c.kind === k);
    return of.length ? [{ label: `${CONCESSION_NAMES[k]} concession ${of[0]!.pct}% (${of.length} passenger${of.length === 1 ? "" : "s"})`, amountPaise: -of.reduce((n, c) => n + c.amountPaise, 0) }] : [];
  });
}

export const concessionTotal = (list: PassengerConcession[]) => list.reduce((n, c) => n + c.amountPaise, 0);
