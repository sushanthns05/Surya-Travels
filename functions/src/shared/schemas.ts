import { z } from "zod";
import { TRAIN_CLASSES, ADMIN_ROLES } from "./types";
import { isValidDateString, isValidTime } from "./time";
import { BERTH_PREFERENCES, BERTH_RULES } from "./berths";
import { QUOTAS } from "./tatkal";
import { insuranceChoiceSchema } from "./insurance";

export const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/;

/** Normalises "+91 98450 12345" / "098450 12345" to "9845012345". */
export function normalizeIndianPhone(input: string): string {
  let digits = input.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

export const phoneSchema = z
  .string()
  .transform(normalizeIndianPhone)
  .refine((v) => INDIAN_MOBILE_RE.test(v), "Enter a valid 10-digit Indian mobile number");

export const emailSchema = z.string().trim().toLowerCase().email("Enter a valid email address").max(254);

export const dateSchema = z.string().refine(isValidDateString, "Invalid date (expected YYYY-MM-DD)");
export const timeSchema = z.string().refine(isValidTime, "Invalid time (expected HH:MM)");

export const nameSchema = z
  .string()
  .trim()
  .min(2, "Name must be at least 2 characters")
  .max(60, "Name is too long")
  .regex(/^[A-Za-z][A-Za-z .'-]*$/, "Use letters, spaces, dots, apostrophes or hyphens only");

export const passengerSchema = z.object({
  name: nameSchema,
  age: z.coerce.number().int("Age must be a whole number").min(1, "Age must be at least 1").max(120, "Enter a valid age"),
  gender: z.enum(["M", "F", "O"], { errorMap: () => ({ message: "Select a gender" }) }),
  berthPreference: z.enum(BERTH_PREFERENCES).optional().default("NO_PREF"),
  nationality: z.string().trim().min(2).max(40).optional().default("Indian"),
  seatId: z.string().max(8).optional(),
});

export const contactSchema = z.object({
  phone: phoneSchema,
  email: emailSchema,
});

/**
 * Photo ID of one passenger, checked against the original on board. Only the type and the last 4 characters are
 * ever asked for or stored: a private company may not collect full Aadhaar numbers (Aadhaar Act, section 8A).
 */
export const ID_PROOF_TYPES = ["AADHAAR", "PAN", "VOTER_ID", "PASSPORT", "DRIVING_LICENCE"] as const;
export type IdProofType = (typeof ID_PROOF_TYPES)[number];
export const ID_PROOF_LABELS: Record<IdProofType, string> = {
  AADHAAR: "Aadhaar",
  PAN: "PAN card",
  VOTER_ID: "Voter ID",
  PASSPORT: "Passport",
  DRIVING_LICENCE: "Driving licence",
};
export const idProofSchema = z
  .object({
    type: z.enum(ID_PROOF_TYPES, { errorMap: () => ({ message: "Choose a photo ID" }) }),
    last4: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4}$/, "Enter only the last 4 characters of the ID"),
  })
  .refine((v) => v.type !== "AADHAAR" || /^\d{4}$/.test(v.last4), { message: "Enter the last 4 digits of the Aadhaar number", path: ["last4"] });
export type IdProof = z.infer<typeof idProofSchema>;

export const idempotencyKeySchema = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, "Invalid idempotency key");
export const couponCodeSchema = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, "Invalid coupon code");

export const trainClassSchema = z.enum(TRAIN_CLASSES);
export const trainQuotaSchema = z.enum(QUOTAS);

export const trainBookingInputSchema = z.object({
  mode: z.literal("train"),
  trainId: z.string().min(1).max(64),
  date: dateSchema, // journey date at boarding station
  from: z.string().min(2).max(6),
  to: z.string().min(2).max(6),
  classCode: trainClassSchema,
  quota: trainQuotaSchema.default("GN"),
  /** The total the customer was shown. Premium Tatkal fares move, so the server never charges more than this. */
  quotedTotalPaise: z.number().int().min(0).optional(),
  passengers: z.array(passengerSchema).min(1, "Add at least one passenger").max(6, "Maximum 6 passengers per booking"),
  contact: contactSchema,
  /** "Book only if…": when it can't be met, nothing is booked. */
  berthRule: z.enum(BERTH_RULES).optional().default("NONE"),
  idProof: idProofSchema.optional().nullable(),
  /** If everyone is still waitlisted when the chart is prepared, move the ticket to another train instead of cancelling it. */
  alternateOk: z.boolean().optional(),
  couponCode: couponCodeSchema.optional().nullable(),
  insurance: insuranceChoiceSchema.optional().nullable(),
  idempotencyKey: idempotencyKeySchema,
});

export const busBookingInputSchema = z.object({
  mode: z.literal("bus"),
  holdId: z.string().min(8).max(64),
  quota: z.enum(["GN", "TQ"]).optional(),
  boardingPointId: z.string().min(1).max(40),
  droppingPointId: z.string().min(1).max(40),
  passengers: z.array(passengerSchema.extend({ seatId: z.string().min(1).max(8) })).min(1).max(6, "Maximum 6 seats per booking"),
  contact: contactSchema,
  idProof: idProofSchema.optional().nullable(),
  couponCode: couponCodeSchema.optional().nullable(),
  insurance: insuranceChoiceSchema.optional().nullable(),
  idempotencyKey: idempotencyKeySchema,
});

export const bookingInputSchema = z.discriminatedUnion("mode", [trainBookingInputSchema, busBookingInputSchema]);
export type TrainBookingInput = z.infer<typeof trainBookingInputSchema>;
export type BusBookingInput = z.infer<typeof busBookingInputSchema>;
export type BookingInput = z.infer<typeof bookingInputSchema>;

export const registerSchema = z
  .object({
    fullName: nameSchema,
    email: emailSchema,
    phone: phoneSchema,
    password: z
      .string()
      .min(8, "Password must be at least 8 characters")
      .regex(/[A-Za-z]/, "Password must contain a letter")
      .regex(/\d/, "Password must contain a number"),
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, { message: "Passwords do not match", path: ["confirmPassword"] });

export const adminRoleSchema = z.enum(ADMIN_ROLES as [string, ...string[]]);

/** Flattens a ZodError into { field: message } for forms. */
export function zodFieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".") || "_form";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
