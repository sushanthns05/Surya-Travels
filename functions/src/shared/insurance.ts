/**
 * Optional travel insurance, sold with a ticket for an insurance company. Each company has its own small premium for
 * each passenger and journey. Surya Travels only passes it on: the company gives the cover and settles claims.
 */
import { z } from "./zod";
import type { FareBreakdown } from "./types";

export const INSURANCE_MIN_PAISE = 25;
export const INSURANCE_MAX_PAISE = 75;
/** Younger children travel without their own ticket, so they are neither charged nor covered. */
export const INSURANCE_MIN_AGE = 5;
export const INSURANCE_MODES = ["train", "bus", "flight"] as const;
export type InsuranceMode = (typeof INSURANCE_MODES)[number];

export interface InsuranceTerms {
  /** The company's master policy with Surya Travels, which covers the passengers on the lists sent to it. */
  policyNo: string;
  /** Sums insured for each passenger, in rupees. 0 when the policy doesn't include it. */
  deathRupees: number;
  disabilityRupees: number;
  hospitalRupees: number;
  claimPhone: string;
  claimEmail: string;
  termsUrl: string;
}
export interface InsuranceCompany extends InsuranceTerms {
  id: string;
  name: string;
  premiumPaise: number;
  modes: InsuranceMode[];
  active: boolean;
}
/** What the customer chose, with the price they were shown. */
export const insuranceChoiceSchema = z.object({
  companyId: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  premiumPaise: z.number().int().min(INSURANCE_MIN_PAISE).max(INSURANCE_MAX_PAISE),
});
export type InsuranceChoice = z.infer<typeof insuranceChoiceSchema>;

/** Kept with a booking as it was sold, whatever the company changes later. */
export interface BookingInsurance extends InsuranceTerms {
  companyId: string;
  company: string;
  premiumPaise: number;
  /** Positions of the insured passengers. */
  passengers: number[];
  /** Journeys covered: 2 for a return flight, otherwise 1. */
  trips: number;
  totalPaise: number;
}

export const isInsurable = (age: number) => age >= INSURANCE_MIN_AGE;
/** Positions of the passengers on a flight who can be insured. */
export const insurableFlyers = (passengers: { type: string; age: number | null }[]): number[] =>
  passengers.flatMap((p, i) => (p.type !== "infant" && isInsurable(p.age ?? 99) ? [i] : []));

/** The fare with the premium on top. Discounts, fees and cancellation refunds are worked out without it. */
export function addInsurance(fare: FareBreakdown, ins: Pick<BookingInsurance, "premiumPaise" | "passengers" | "totalPaise"> | null): FareBreakdown {
  if (!ins) return fare;
  return {
    ...fare,
    insurancePaise: ins.totalPaise,
    totalPaise: fare.totalPaise + ins.totalPaise,
    lines: [...fare.lines, { label: `Travel insurance (${ins.passengers.length} × ₹${(ins.premiumPaise / 100).toFixed(2)})`, amountPaise: ins.totalPaise }],
  };
}

type Insured = { insurance?: BookingInsurance | null; passengers: { allocation?: { status?: string } | null }[] };
/** Premium paid for the passengers at these positions. */
export const premiumFor = (b: Insured, positions: number[]): number =>
  b.insurance ? b.insurance.premiumPaise * b.insurance.trips * b.insurance.passengers.filter((i) => positions.includes(i)).length : 0;
/** Insured passengers who can travel: not cancelled, and not waiting for a berth. */
export const coveredPassengers = (b: Insured): number[] =>
  (b.insurance?.passengers ?? []).filter((i) => !["CAN", "WL"].includes(b.passengers[i]?.allocation?.status ?? ""));

/** Names of the insured passengers who can travel; empty when nobody is insured or the ticket is not valid. */
export const insuredNames = (b: Insured & { status: string; passengers: { name: string }[] }): string[] =>
  b.status === "CONFIRMED" ? coveredPassengers(b).map((i) => b.passengers[i]!.name) : [];

/** The cover in one sentence for tickets and emails: who is insured, by whom, and how to claim. */
export function insuranceText(ins: BookingInsurance, names: string[]): string {
  const rs = (n: number) => `Rs. ${n.toLocaleString("en-IN")}`;
  const cover = [ins.deathRupees && `death ${rs(ins.deathRupees)}`, ins.disabilityRupees && `disability ${rs(ins.disabilityRupees)}`, ins.hospitalRupees && `hospital costs up to ${rs(ins.hospitalRupees)}`].filter(Boolean).join(", ");
  return `Travel insurance by ${ins.company}, policy ${ins.policyNo}, for ${names.join(", ")}. Accident cover for each: ${cover}. Claims: ${[ins.claimPhone, ins.claimEmail].filter(Boolean).join(" or ")}. Terms: ${ins.termsUrl}`;
}
