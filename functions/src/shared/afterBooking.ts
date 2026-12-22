/**
 * Rules for what a customer can do with a train ticket after booking it, and for berths sold after the chart:
 * changing the boarding station, transferring the ticket to a family member, current booking and refund claims.
 * The server decides everything; the website uses these for labels and hints. Settings: Admin → Settings.
 */
import { CHART_LEAD_MS } from "./pricing";
import type { BookingSettings } from "./types";
import type { Quota } from "./tatkal";

// ───────── boarding station ─────────

/** A boarding station chosen after booking. The fare, berth and refund times stay those of the original station. */
export interface BoardingPoint {
  code: string;
  name: string;
  /** HH:MM at that station. */
  departure: string;
  /** Date the train leaves that station. */
  date: string;
  epoch: number;
}

/** Where and when a train passenger actually boards. */
export function boardingOf(j: Record<string, unknown>): BoardingPoint {
  const at = j.boardAt as BoardingPoint | null | undefined;
  return at ?? { code: String(j.from ?? ""), name: String(j.fromName ?? j.from ?? ""), departure: String(j.departure ?? ""), date: String(j.journeyDate ?? ""), epoch: Number(j.departureEpoch ?? 0) };
}

// ───────── ticket transfer ─────────

export const FAMILY_RELATIONS = ["PARENT", "SPOUSE", "CHILD", "SIBLING"] as const;
export type FamilyRelation = (typeof FAMILY_RELATIONS)[number];
export const FAMILY_RELATION_LABELS: Record<FamilyRelation, string> = {
  PARENT: "Father or mother",
  SPOUSE: "Husband or wife",
  CHILD: "Son or daughter",
  SIBLING: "Brother or sister",
};

/** Tickets in these quotas stay with the person they were issued to. */
const NO_TRANSFER: readonly Quota[] = ["TQ", "PT", "HP", "DP", "EQ"];
export const canTransferQuota = (q: string | undefined | null) => !NO_TRANSFER.includes((q ?? "GN") as Quota);

// ───────── current booking ─────────

/** True once the chart is prepared for a journey leaving at this time (4 hours before). */
export const isAfterChart = (departureEpoch: number, now: number) => departureEpoch - now <= CHART_LEAD_MS;
/** When online current booking closes for a journey. */
export const currentBookingClosesAt = (departureEpoch: number, s: Pick<BookingSettings, "currentBookingCloseMinutes">) => departureEpoch - s.currentBookingCloseMinutes * 60_000;

// ───────── refund claims ─────────

export const CLAIM_REASONS = ["TRAIN_CANCELLED", "LONG_DELAY", "NOT_TRAVELLED"] as const;
export type ClaimReason = (typeof CLAIM_REASONS)[number];
export const CLAIM_REASON_LABELS: Record<ClaimReason, string> = {
  TRAIN_CANCELLED: "The train was cancelled",
  LONG_DELAY: "The train was very late, so we did not travel",
  NOT_TRAVELLED: "We could not travel for another reason",
};
/** PENDING until an admin decides. WITHDRAWN by the customer; CLOSED when the ticket was cancelled another way. */
export type ClaimStatus = "PENDING" | "APPROVED" | "REJECTED" | "WITHDRAWN" | "CLOSED";
export const MAX_CLAIMS_PER_BOOKING = 3;

/** The latest claim, as kept on the booking for the customer to see. */
export interface BookingClaim {
  id: string;
  reason: ClaimReason;
  status: ClaimStatus;
  /** Positions of the passengers it covers. */
  passengers: number[];
  at: number;
  decidedAt?: number | null;
  refundPaise?: number | null;
  /** Message from Surya Travels with the decision. */
  note?: string | null;
}
