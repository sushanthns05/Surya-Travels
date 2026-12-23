/**
 * A suggested first timetable for Surya Airlines, drafted for the owner to review (docs/SURYA_FLIGHTS_DRAFT.md). It is
 * not in use: staff load it from Admin, where every flight arrives closed, and check each one before opening it for booking.
 * It is flown by three aircraft that start and end the day in Bengaluru: two jets and one turboprop.
 */
import type { SuryaFlight } from "./suryaFlights";

type Leg = [number: string, from: string, to: string, depart: string, arrive: string];
export interface DraftAircraft { name: string; seats: number; turnMin: number; legs: Leg[] }
export const SURYA_DRAFT: DraftAircraft[] = [
  { name: "Turboprop", seats: 70, turnMin: 30, legs: [
    ["101", "BLR", "IXE", "06:30", "07:40"], ["102", "IXE", "BLR", "08:10", "09:20"],
    ["111", "BLR", "HBX", "09:55", "11:15"], ["112", "HBX", "BLR", "11:45", "13:05"],
    ["121", "BLR", "IXG", "13:40", "15:10"], ["122", "IXG", "BLR", "15:40", "17:10"],
    ["103", "BLR", "IXE", "17:45", "18:55"], ["104", "IXE", "BLR", "19:25", "20:35"],
  ] },
  { name: "Jet 1", seats: 180, turnMin: 45, legs: [
    ["301", "BLR", "DEL", "06:00", "08:50"], ["302", "DEL", "BLR", "09:40", "12:30"],
    ["401", "BLR", "MAA", "13:20", "14:20"], ["402", "MAA", "BLR", "15:05", "16:10"],
    ["203", "BLR", "BOM", "17:00", "18:50"], ["204", "BOM", "BLR", "19:35", "21:25"],
  ] },
  { name: "Jet 2", seats: 180, turnMin: 45, legs: [
    ["201", "BLR", "BOM", "06:45", "08:35"], ["211", "BOM", "IXE", "09:20", "10:55"],
    ["212", "IXE", "BOM", "11:40", "13:15"], ["202", "BOM", "BLR", "14:00", "15:50"],
    ["501", "BLR", "HYD", "16:40", "17:55"], ["502", "HYD", "BLR", "18:40", "19:55"],
  ] },
];
/** Suggested one-way economy fare in rupees, before tax, by pair of airports. */
export const SURYA_DRAFT_FARES: Record<string, number> = { "BLR-MAA": 2499, "BLR-IXE": 2999, "BLR-HBX": 3199, "BLR-HYD": 3299, "BLR-IXG": 3499, "BOM-IXE": 3999, "BLR-BOM": 4299, "BLR-DEL": 5999 };
/** GST on economy air tickets. Airport charges are not included: staff add them for each airport. */
const GST = 0.05;

export function suryaDraft(firstDate: string, lastDate: string): SuryaFlight[] {
  return SURYA_DRAFT.flatMap((a) => a.legs.map(([number, from, to, departTime, arriveTime]) => {
    const fare = SURYA_DRAFT_FARES[[from, to].sort().join("-")]!;
    return { number, from, to, departTime, arriveTime, arriveDay: 0, days: [0, 1, 2, 3, 4, 5, 6], firstDate, lastDate, aircraft: "", fromTerminal: "", toTerminal: "", cabins: [{ cabin: "economy" as const, seats: a.seats, farePaise: fare * 100, taxPaise: Math.ceil(fare * GST) * 100, infantPaise: 100_000, checkedBags: 1, cabinBags: 1 }], refund: { allowed: true, feePaise: 100_000, untilHours: 24 }, onSale: false };
  })).sort((a, b) => Number(a.number) - Number(b.number));
}
