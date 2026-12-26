/**
 * The customer's master list: themselves and their family, saved once and ticked while booking. Kept in
 * users/{uid}/savedPassengers, which only the customer can read.
 */
import { z } from "./zod";
import { FAMILY_RELATION_LABELS, FAMILY_RELATIONS } from "./afterBooking";
import { BERTH_PREFERENCES } from "./berths";
import { dateSchema, idProofSchema } from "./schemas";
import { ageOn, todayIST } from "./time";

export const MASTER_LIST_MAX = 20;
export const MASTER_RELATIONS = ["SELF", ...FAMILY_RELATIONS, "OTHER"] as const;
export type MasterRelation = (typeof MASTER_RELATIONS)[number];
export const MASTER_RELATION_LABELS: Record<MasterRelation, string> = { SELF: "Myself", ...FAMILY_RELATION_LABELS, OTHER: "Someone else" };

/** Age on the day of travel. A baby under one year is booked as 1. */
export const travelAge = (p: { age: number; bornOn?: string | null }, date: string): number => (p.bornOn ? Math.max(1, ageOn(p.bornOn, date)) : p.age);

export const masterPersonSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    /** Used when there is no date of birth. Otherwise it is worked out from it. */
    age: z.number().int().min(1).max(120),
    bornOn: dateSchema.refine((d) => d <= todayIST() && ageOn(d, todayIST()) <= 120, "Enter a valid date of birth").nullable().optional(),
    gender: z.enum(["M", "F", "O"]),
    relation: z.enum(MASTER_RELATIONS).nullable().optional(),
    berthPreference: z.enum(BERTH_PREFERENCES).optional(),
    nationality: z.string().trim().min(2).max(40).optional(),
    /** Only the type and the last 4 characters, as on a booking. Never the full number. */
    idProof: idProofSchema.nullable().optional(),
  })
  .strict()
  .transform((p) => (p.bornOn ? { ...p, age: travelAge(p, todayIST()) } : p));
export type MasterPerson = z.infer<typeof masterPersonSchema>;
