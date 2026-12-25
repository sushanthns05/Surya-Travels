/** Finding a seat: availability calendar, other ways to travel, connecting trains and the chance a waitlisted ticket is confirmed. */
import type { AvailabilityStatus, BusSearchResult, TrainClass, TrainSearchResult } from "./types";

export const CALENDAR_DAYS = 30;
export interface CalendarDay {
  /** Date of boarding. */
  date: string;
  /** NOT_RUNNING: no such train that day. NOT_OPEN_YET: beyond the booking window. */
  status: AvailabilityStatus | "NOT_RUNNING";
  count: number;
  farePaise?: number;
}
export interface AvailabilityCalendar {
  classCode: TrainClass;
  /** First date shown. */
  start: string;
  days: CalendarDay[];
  /** Last date that can be booked today. */
  lastBookable: string;
}

/** Other Surya trains and buses with room for the whole party. */
export interface Alternatives {
  trains: TrainSearchResult[];
  buses: BusSearchResult[];
}

/** Two trains with one change. Each is booked as its own ticket. */
export interface Connection {
  via: string;
  viaName: string;
  legs: [TrainSearchResult, TrainSearchResult];
  /** Time between arriving at the change and leaving it. */
  changeMin: number;
  durationMin: number;
}
/** Longest wait offered between two trains. */
export const MAX_CHANGE_MINUTES = 8 * 60;

// ───────── chance that a waitlisted ticket is confirmed ─────────

/** Outcomes at chart time by waitlist position when booked: [confirmed berth, RAC, all passengers]. */
export type WaitlistOutcomes = Record<string, [number, number, number]>;
export interface WaitlistChance {
  /** Percent of past passengers who had a confirmed berth when the chart was prepared, to the nearest 5. */
  pct: number;
  /** Passengers it is based on. */
  sample: number;
  /** TRAIN: this train and class. CLASS: this class on all Surya trains, when this train has too few. */
  basis: "TRAIN" | "CLASS";
}
/** Fewer past passengers than this say nothing useful, so nothing is shown. */
export const MIN_CHANCE_SAMPLE = 20;

/** Chance for someone booking at this position, from past passengers booked at about the same position. Null when there are too few. */
export function chanceFrom(outcomes: WaitlistOutcomes | undefined, position: number): { pct: number; sample: number } | null {
  const near = Math.max(2, Math.round(position / 4));
  let confirmed = 0;
  let sample = 0;
  for (const [pos, [cnf, , all]] of Object.entries(outcomes ?? {})) {
    if (Math.abs(Number(pos) - position) > near) continue;
    confirmed += cnf;
    sample += all;
  }
  return sample < MIN_CHANCE_SAMPLE ? null : { pct: Math.round((confirmed / sample) * 20) * 5, sample };
}

export function waitlistChance(train: WaitlistOutcomes | undefined, all: WaitlistOutcomes | undefined, position: number): WaitlistChance | null {
  const own = chanceFrom(train, position);
  if (own) return { ...own, basis: "TRAIN" };
  const wide = chanceFrom(all, position);
  return wide ? { ...wide, basis: "CLASS" } : null;
}

/** Position in the General waiting list when booked ("WL 7" → 7); null for anything else. */
export function bookedPosition(a: { label?: string; bookingLabel?: string } | null | undefined): number | null {
  const m = /^WL (\d+)$/.exec(a?.bookingLabel ?? a?.label ?? "");
  return m ? Number(m[1]) : null;
}

/**
 * The status a passenger was booked with, as shown next to the current one. On a ticket that moved to another train, a
 * booked berth ("CNF / S5 / 42 / MB") was on the train it no longer uses, so it gives way to the berth they have now.
 */
export function bookedAs(a: { status?: string; label?: string; bookingLabel?: string } | null | undefined, moved: boolean): string | null {
  if (!a?.bookingLabel) return a?.label ?? null;
  if (!moved || !a.bookingLabel.includes(" / ")) return a.bookingLabel;
  return a.status === "CAN" ? "CNF" : (a.label ?? null);
}

/**
 * The train a ticket was booked on before it moved to another: a waitlisted ticket when its chart was prepared, with
 * the customer's consent, or any ticket when the timetable changed (reason TIMETABLE).
 */
export interface MovedFrom {
  trainId: string;
  trainNumber: string;
  trainName: string;
  startDate: string;
  departureEpoch: number;
  at: number;
  reason?: "TIMETABLE";
  /** Departure from the passenger's station as booked (timetable changes). */
  departure?: string;
  journeyDate?: string;
}
