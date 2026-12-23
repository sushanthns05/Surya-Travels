/**
 * India: a suggested first timetable for Surya Airlines, drafted for the owner to review (docs/SURYA_FLIGHTS_DRAFT.md). It is
 * not in use: staff load it from Admin, where every flight arrives closed, and check each one before opening it for booking.
 * The rest of the world is in suryaDraftWorld.ts. India is flown by three aircraft that start and end the day in Bengaluru: two jets and one turboprop.
 */
import type { SuryaFlight } from "./suryaFlights";
import { WORLD_FLIGHTS, WORLD_PLACES, type WorldRow } from "./suryaDraftWorld";
import { addDays } from "./time";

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

export const DRAFT_REGIONS = ["India", "Asia", "Europe", "Africa", "Americas", "Oceania"] as const;
export type DraftRegion = (typeof DRAFT_REGIONS)[number];
/** The clocks in North America change on 14 March 2027, and this timetable is planned in winter time. */
export const DRAFT_LAST_DATE = "2027-03-13";
/** Flights in India have numbers below 1000; each region of the world has its own thousand. */
export const regionOf = (number: string): DraftRegion => DRAFT_REGIONS[Math.min(5, Math.floor(Number(number) / 1000))]!;
const INDIA: Record<string, string> = { IXE: "Mangaluru, India", HBX: "Hubballi, India", IXG: "Belagavi, India", BOM: "Mumbai, India", DEL: "Delhi, India", MAA: "Chennai, India", HYD: "Hyderabad, India" };
export const suryaPlace = (iata: string) => WORLD_PLACES[iata] ?? INDIA[iata] ?? iata;

/**
 * Countries left out on 23 December 2026. Pakistan bans Indian aircraft. For the others the European aviation safety
 * agency (EASA) advises airlines not to fly there at all, or not low enough to land.
 */
export const DRAFT_HELD: Record<string, string> = { AF: "Afghanistan", IQ: "Iraq", IR: "Iran", LB: "Lebanon", LY: "Libya", ML: "Mali", PK: "Pakistan", RU: "Russia", SD: "Sudan", SO: "Somalia", SY: "Syria", UA: "Ukraine", YE: "Yemen" };
/** Countries without an airport for airliners. */
export const DRAFT_NO_AIRPORT: Record<string, string> = { AD: "Andorra", LI: "Liechtenstein", MC: "Monaco", SM: "San Marino" };

const SEATS = { T: 70, N: 180, W: 270 };
function world([number, from, to, departTime, arriveTime, arriveDay, days, startsLater, kind, fare]: WorldRow, firstDate: string, lastDate: string): SuryaFlight {
  // India's GST is on journeys that start in India: 5% in economy, 18% in business. Other countries' taxes are not known here.
  const cabin = (name: "economy" | "business", seats: number, rupees: number, gst: number) => ({ cabin: name, seats, farePaise: rupees * 100, taxPaise: from === "BLR" ? Math.ceil(rupees * gst) * 100 : 0, infantPaise: Math.max(1500, Math.round(rupees / 1000) * 100) * 100, checkedBags: name === "business" ? 2 : 1, cabinBags: 1 });
  // A return flight starts when the first aircraft has got there.
  const shift = (d: string) => (d ? addDays(d, startsLater) : d);
  return { number, from, to, departTime, arriveTime, arriveDay, days: [...days].map(Number), firstDate: shift(firstDate), lastDate: shift(lastDate), aircraft: "", fromTerminal: "", toTerminal: "", cabins: [cabin("economy", SEATS[kind], fare, GST), ...(kind === "W" ? [cabin("business", 30, fare * 3, 0.18)] : [])], refund: { allowed: true, feePaise: 500_000, untilHours: 24 }, onSale: false };
}

export function suryaDraft(firstDate: string, lastDate: string, region?: DraftRegion): SuryaFlight[] {
  const all = [...india(firstDate, lastDate), ...WORLD_FLIGHTS.map((r) => world(r, firstDate, lastDate))];
  return region ? all.filter((f) => regionOf(f.number) === region) : all;
}
function india(firstDate: string, lastDate: string): SuryaFlight[] {
  return SURYA_DRAFT.flatMap((a) => a.legs.map(([number, from, to, departTime, arriveTime]) => {
    const fare = SURYA_DRAFT_FARES[[from, to].sort().join("-")]!;
    return { number, from, to, departTime, arriveTime, arriveDay: 0, days: [0, 1, 2, 3, 4, 5, 6], firstDate, lastDate, aircraft: "", fromTerminal: "", toTerminal: "", cabins: [{ cabin: "economy" as const, seats: a.seats, farePaise: fare * 100, taxPaise: Math.ceil(fare * GST) * 100, infantPaise: 100_000, checkedBags: 1, cabinBags: 1 }], refund: { allowed: true, feePaise: 100_000, untilHours: 24 }, onSale: false };
  })).sort((a, b) => Number(a.number) - Number(b.number));
}
