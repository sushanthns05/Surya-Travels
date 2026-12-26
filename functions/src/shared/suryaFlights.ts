/**
 * Surya Airlines: Surya's own flights. The timetable, seats and fares are what staff enter in Admin, Aviation; nothing
 * is filled in for them. Other airlines' flights never come from here.
 */
import { z } from "./zod";
import { CABINS, type Cabin } from "./flights";
import { daysBetween, todayIST } from "./time";

export const SURYA_AIRLINE = { iata: "SURYA", name: "Surya Airlines" } as const;
export const suryaFlightName = (n: string) => `SURYA ${n}`;
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const iata = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Choose an airport from the list");
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time such as 06:30");
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date").refine((d) => new Date(`${d}T00:00:00Z`).toJSON()?.startsWith(d) ?? false, "Choose a date");
/** Whole rupees, kept in paise. */
const rupees = (max: number) => z.number().int().min(0).max(max * 100).refine((n) => n % 100 === 0, "Use whole rupees");
export const suryaNumber = z.string().trim().regex(/^[1-9]\d{0,3}$/, "Use a number from 1 to 9999");

export const suryaCabinSchema = z.object({
  cabin: z.enum(CABINS),
  seats: z.number().int().min(1).max(600),
  /** Per adult or child, without tax. */
  farePaise: rupees(1_000_000).refine((n) => n > 0, "Enter the fare"),
  taxPaise: rupees(500_000),
  infantPaise: rupees(500_000),
  checkedBags: z.number().int().min(0).max(5),
  cabinBags: z.number().int().min(0).max(3),
});
export const suryaFlightSchema = z
  .object({
    number: suryaNumber,
    from: iata,
    to: iata,
    departTime: clock,
    arriveTime: clock,
    /** Days between the date of departure and the date of arrival, each on its own airport's calendar. */
    arriveDay: z.number().int().min(-1).max(2),
    days: z.array(z.number().int().min(0).max(6)).min(1, "Choose at least one day").max(7).transform((d) => [...new Set(d)].sort()),
    firstDate: date,
    lastDate: date,
    aircraft: z.string().trim().max(60).default(""),
    fromTerminal: z.string().trim().max(10).default(""),
    toTerminal: z.string().trim().max(10).default(""),
    cabins: z.array(suryaCabinSchema).min(1, "Add at least one cabin").max(4),
    refund: z.object({ allowed: z.boolean(), feePaise: rupees(500_000), untilHours: z.number().int().min(0).max(720) }),
    onSale: z.boolean(),
  })
  .superRefine((f, ctx) => {
    if (f.from === f.to) ctx.addIssue({ code: "custom", path: ["to"], message: "Origin and destination must be different" });
    if (f.lastDate < f.firstDate) ctx.addIssue({ code: "custom", path: ["lastDate"], message: "The last date is before the first date" });
    if (new Set(f.cabins.map((c) => c.cabin)).size !== f.cabins.length) ctx.addIssue({ code: "custom", path: ["cabins"], message: "Each cabin can be added once" });
  });
export type SuryaFlight = z.infer<typeof suryaFlightSchema>;

/** Surya Airlines' first day of flying. */
export const SURYA_OPENS = "2026-12-25";
/**
 * DGCA's free cancellation (in force since 26 March 2026): the full amount back within 48 hours of booking, unless the
 * trip was then less than 7 days away, or 15 days for a trip abroad.
 */
export const FREE_CANCEL_HOURS = 48;
export const hasFreeCancel = (bookedAt: number, departDate: string, abroad: boolean) => daysBetween(todayIST(bookedAt), departDate) >= (abroad ? 15 : 7);

export const draftDatesSchema = z.object({ region: z.enum(["India", "Asia", "Europe", "Africa", "Americas", "Oceania"]), firstDate: date, lastDate: date }).refine((d) => d.lastDate >= d.firstDate, { path: ["lastDate"], message: "The last date is before the first date" });

export const DEPARTURE_STEPS = ["SCHEDULED", "BOARDING", "LEFT_GATE", "TOOK_OFF", "LANDED", "ARRIVED"] as const;
export type DepartureStep = (typeof DEPARTURE_STEPS)[number];
export const STEP_LABELS: Record<DepartureStep, string> = { SCHEDULED: "Scheduled", BOARDING: "Boarding", LEFT_GATE: "Left the gate", TOOK_OFF: "Took off", LANDED: "Landed", ARRIVED: "At the gate" };
export const departureUpdateSchema = z.object({
  number: suryaNumber,
  date,
  step: z.enum(DEPARTURE_STEPS),
  delayMin: z.number().int().min(0).max(2880),
  fromTerminal: z.string().trim().max(10),
  fromGate: z.string().trim().max(10),
  toTerminal: z.string().trim().max(10),
  toGate: z.string().trim().max(10),
  belt: z.string().trim().max(10),
  registration: z.string().trim().toUpperCase().max(10),
});
export type DepartureUpdate = z.infer<typeof departureUpdateSchema>;
/** One reading from a positioning device on board, sent by staff. */
export const positionReportSchema = z.object({
  number: suryaNumber,
  date,
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  altitudeFt: z.number().min(-1500).max(60_000).nullable(),
  speedKt: z.number().min(0).max(800).nullable(),
  heading: z.number().min(0).max(360).nullable(),
});
export interface SuryaDepartureRow {
  number: string;
  date: string;
  from: string;
  to: string;
  departEpoch: number;
  arriveEpoch: number;
  zone: string;
  cabins: { cabin: Cabin; seats: number; sold: number; held: number }[];
  bookings: number;
  update: DepartureUpdate;
  times: Partial<Record<DepartureStep, number>>;
  cancelled: { at: number; reason: string } | null;
  position: { lat: number; lon: number; at: number } | null;
}
