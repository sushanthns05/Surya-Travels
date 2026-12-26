/** Meals ordered before the journey and paid for in cash or by UPI when they are handed over. Surya takes no payment online. */
import { z } from "./zod";

export interface MealItem {
  id: string;
  name: string;
  description: string;
  veg: boolean;
  pricePaise: number;
  active: boolean;
  /** Stations where it is handed over. */
  stations: string[];
  /** Trains it is offered on; empty = every train that stops at those stations. */
  trainIds: string[];
}

export type MealStatus = "ORDERED" | "DELIVERED" | "NOT_DELIVERED" | "CANCELLED";
export const MEAL_STATUS_LABELS: Record<MealStatus, string> = { ORDERED: "Ordered", DELIVERED: "Delivered", NOT_DELIVERED: "Not delivered", CANCELLED: "Cancelled" };

export interface MealLine {
  id: string;
  name: string;
  veg: boolean;
  qty: number;
  pricePaise: number;
}

export interface MealOrder {
  id: string;
  bookingId: string;
  station: string;
  stationName: string;
  /** Timetable arrival at the station (departure at the first one). */
  dueEpoch: number;
  items: MealLine[];
  totalPaise: number;
  payment: "PAY_ON_DELIVERY";
  status: MealStatus;
  note: string | null;
}

export interface MealStop {
  code: string;
  name: string;
  dueEpoch: number;
  /** Orders can be placed, changed or cancelled until then. */
  closesAt: number;
  items: Pick<MealItem, "id" | "name" | "description" | "veg" | "pricePaise">[];
}

export interface MealOptions {
  allowed: boolean;
  reason: string | null;
  maxItems: number;
  stops: MealStop[];
  orders: MealOrder[];
}

export const mealTotal = (items: Pick<MealLine, "qty" | "pricePaise">[]) => items.reduce((n, i) => n + i.qty * i.pricePaise, 0);

export const mealLinesSchema = z
  .array(z.object({ id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/), qty: z.number().int().min(1).max(20) }))
  .min(1, "Choose at least one item")
  .max(20)
  .refine((l) => new Set(l.map((x) => x.id)).size === l.length, "An item appears twice");
