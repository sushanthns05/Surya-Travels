/**
 * Surya Smart Fare: train fares rise automatically with the distance travelled and as the departure day
 * gets closer (weekend departures cost a little more). Computed only on the server, for search results,
 * checkout quotes and bookings alike, so the customer always pays the price they were shown.
 */
import { dayOfWeek, daysBetween, todayIST } from "./time";

export interface SmartFareRules {
  enabled: boolean;
  /** Extra percent by days left until departure: the first tier with daysLeft <= withinDays applies. */
  advance: { withinDays: number; pct: number }[];
  /** Extra percent for departures on Friday, Saturday or Sunday (IST). */
  weekendPct: number;
  /** Extra percent by segment distance: the highest tier with km >= fromKm applies. */
  distance: { fromKm: number; pct: number }[];
  /** Upper limit for the combined increase. */
  maxPct: number;
}

export const DEFAULT_SMART_FARE_RULES: SmartFareRules = {
  enabled: true,
  advance: [
    { withinDays: 0, pct: 25 },
    { withinDays: 2, pct: 20 },
    { withinDays: 6, pct: 15 },
    { withinDays: 13, pct: 10 },
    { withinDays: 29, pct: 5 },
  ],
  weekendPct: 5,
  distance: [
    { fromKm: 300, pct: 3 },
    { fromKm: 600, pct: 6 },
    { fromKm: 1000, pct: 10 },
  ],
  maxPct: 40,
};

export interface SmartFareResult {
  farePaise: number;
  /** Total increase applied, in percent (0 when none). */
  pct: number;
  /** Plain-language reasons, e.g. "Travel in 3 days (+15%)". */
  reasons: string[];
}

/**
 * Applies the Smart Fare increase to a per-passenger fare.
 * @param departureDate IST date (YYYY-MM-DD) the passenger boards
 */
export function smartFare(basePaise: number, q: { km: number; departureDate: string; now: number }, rules: SmartFareRules = DEFAULT_SMART_FARE_RULES): SmartFareResult {
  if (!rules.enabled) return { farePaise: basePaise, pct: 0, reasons: [] };
  const reasons: string[] = [];
  let pct = 0;

  const daysLeft = Math.max(0, daysBetween(todayIST(q.now), q.departureDate));
  const tier = [...rules.advance].sort((a, b) => a.withinDays - b.withinDays).find((t) => daysLeft <= t.withinDays);
  if (tier && tier.pct > 0) {
    pct += tier.pct;
    reasons.push(`${daysLeft === 0 ? "Travel today" : daysLeft === 1 ? "Travel tomorrow" : `Travel in ${daysLeft} days`} (+${tier.pct}%)`);
  }
  if (rules.weekendPct > 0 && [0, 5, 6].includes(dayOfWeek(q.departureDate))) {
    pct += rules.weekendPct;
    reasons.push(`Weekend departure (+${rules.weekendPct}%)`);
  }
  const dist = [...rules.distance].sort((a, b) => b.fromKm - a.fromKm).find((t) => q.km >= t.fromKm);
  if (dist && dist.pct > 0) {
    pct += dist.pct;
    reasons.push(`Long distance, ${Math.round(q.km)} km (+${dist.pct}%)`);
  }

  pct = Math.min(pct, rules.maxPct);
  if (pct <= 0) return { farePaise: basePaise, pct: 0, reasons: [] };
  // Whole rupees.
  const farePaise = Math.round((basePaise * (1 + pct / 100)) / 100) * 100;
  return { farePaise, pct, reasons };
}
