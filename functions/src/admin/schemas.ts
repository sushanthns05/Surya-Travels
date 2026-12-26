import { z } from "../shared/zod";
import { INSURANCE_MAX_PAISE, INSURANCE_MIN_PAISE, INSURANCE_MODES, MAX_CONCESSION_PCT, TRAIN_CLASSES, dateSchema, timeSchema, registrationProblem, getLayout, getStation, getCity } from "../shared";

const slugId = z.string().trim().regex(/^[a-z0-9][a-z0-9-]{1,63}$/, "Use lowercase letters, digits and hyphens (2–64 chars)");
const days = z.array(z.number().int().min(0).max(6)).min(1, "Select at least one running day").max(7);
const stationCode = z.string().trim().toUpperCase().refine((c) => !!getStation(c), "Unknown station code");
const cityId = z.string().trim().refine((c) => !!getCity(c), "Unknown city");

export const trainStopSchema = z.object({
  code: stationCode,
  arrival: timeSchema.nullable(),
  departure: timeSchema.nullable(),
  dayOffset: z.number().int().min(0).max(4),
  distanceKm: z.number().min(0).max(5000),
});

const classConfig = z.object({ fareRupees: z.number().min(10).max(50000), capacity: z.number().int().min(1).max(2000) });

export const trainSchema = z
  .object({
    id: slugId.optional(),
    number: z.string().trim().regex(/^\d{5,6}$/, "Train number must be 5 or 6 digits"),
    name: z.string().trim().min(3).max(80),
    type: z.string().trim().min(2).max(30).default("Express"),
    stops: z.array(trainStopSchema).min(2, "A train needs at least an origin and a destination"),
    runningDays: days,
    classes: z.partialRecord(z.enum(TRAIN_CLASSES), classConfig).refine((c) => Object.keys(c).length > 0, "Configure at least one class"),
    active: z.boolean().default(true),
    routeId: z.string().max(64).nullable().optional(),
  })
  .superRefine((t, ctx) => {
    const codes = t.stops.map((s) => s.code);
    if (new Set(codes).size !== codes.length) ctx.addIssue({ code: "custom", path: ["stops"], message: "Duplicate station in stops" });
    if (t.stops[0].departure === null) ctx.addIssue({ code: "custom", path: ["stops", 0, "departure"], message: "Origin needs a departure time" });
    if (t.stops[t.stops.length - 1].arrival === null) ctx.addIssue({ code: "custom", path: ["stops", t.stops.length - 1, "arrival"], message: "Destination needs an arrival time" });
    for (let i = 1; i < t.stops.length; i++) {
      if (t.stops[i].distanceKm <= t.stops[i - 1].distanceKm) ctx.addIssue({ code: "custom", path: ["stops", i, "distanceKm"], message: "Distance must increase along the route" });
      if (t.stops[i].dayOffset < t.stops[i - 1].dayOffset) ctx.addIssue({ code: "custom", path: ["stops", i, "dayOffset"], message: "Day offset cannot decrease" });
      if (i < t.stops.length - 1 && (!t.stops[i].arrival || !t.stops[i].departure)) ctx.addIssue({ code: "custom", path: ["stops", i], message: "Intermediate stops need arrival and departure times" });
    }
  });

const pointSchema = z.object({
  id: z.string().trim().min(1).max(20),
  name: z.string().trim().min(2).max(80),
  time: timeSchema,
  dayOffset: z.number().int().min(0).max(2).default(0),
  address: z.string().trim().max(200).optional(),
});

export const busSchema = z.object({
  id: slugId.optional(),
  operatorId: z.string().min(1).max(64),
  fleetNo: z.string().trim().min(2).max(20),
  name: z.string().trim().min(3).max(100),
  acType: z.enum(["AC", "NON_AC"]),
  seatType: z.enum(["SLEEPER", "SEATER", "SEMI_SLEEPER", "SEATER_SLEEPER"]),
  layoutKey: z.string().refine((k) => !!getLayout(k), "Unknown seat layout"),
  fromCityId: cityId,
  toCityId: cityId,
  routeId: z.string().max(64).nullable().optional(),
  departureTime: timeSchema,
  durationMin: z.number().int().min(15).max(3 * 1440),
  boardingPoints: z.array(pointSchema).min(1).max(15),
  droppingPoints: z.array(pointSchema).min(1).max(15),
  amenities: z.array(z.string().trim().min(2).max(30)).max(20).default([]),
  runningDays: days,
  fares: z.object({ seater: z.number().min(50).max(20000).optional(), sleeper: z.number().min(50).max(20000).optional(), upper: z.number().min(50).max(20000).optional() }),
  ladiesSeats: z.array(z.string().max(8)).max(20).default([]),
  active: z.boolean().default(true),
}).refine((b) => b.fromCityId !== b.toCityId, { message: "Origin and destination must differ", path: ["toCityId"] });

export const operatorSchema = z.object({
  id: slugId.optional(),
  name: z.string().trim().min(2).max(80),
  contactEmail: z.string().email().max(120).optional().or(z.literal("")),
  contactPhone: z.string().max(20).optional().or(z.literal("")),
  active: z.boolean().default(true),
});

export const routeSchema = z.object({
  id: slugId.optional(),
  mode: z.enum(["train", "bus"]),
  name: z.string().trim().min(3).max(80),
  source: z.string().trim().min(2).max(40),
  destination: z.string().trim().min(2).max(40),
  stops: z.array(z.string().trim().min(2).max(40)).min(2).max(40),
  distanceKm: z.number().min(1).max(5000),
  durationMin: z.number().int().min(10).max(5 * 1440),
  active: z.boolean().default(true),
});

export const scheduleSchema = z.object({
  mode: z.enum(["train", "bus"]),
  entityId: z.string().min(1).max(64),
  date: dateSchema, // bus: journey date; train: train start date
  bookingOpen: z.boolean(),
  cancelled: z.boolean().default(false),
  note: z.string().max(200).optional(),
  capacity: z.partialRecord(z.enum(TRAIN_CLASSES), z.number().int().min(0).max(2000)).optional(),
});

export const couponSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/),
  description: z.string().trim().min(3).max(140),
  type: z.enum(["PERCENT", "FLAT"]),
  value: z.number().positive().max(100000),
  maxDiscountRupees: z.number().positive().nullable().default(null),
  minAmountRupees: z.number().min(0).default(0),
  modes: z.array(z.enum(["train", "bus"])).min(1),
  validFrom: dateSchema,
  validTo: dateSchema,
  usageLimit: z.number().int().positive().nullable().default(null),
  perUserLimit: z.number().int().min(1).max(100).default(1),
  active: z.boolean().default(true),
}).refine((c) => c.type !== "PERCENT" || c.value <= 100, { message: "Percentage cannot exceed 100", path: ["value"] })
  .refine((c) => c.validFrom <= c.validTo, { message: "Valid-to must be after valid-from", path: ["validTo"] });

export const announcementSchema = z.object({
  id: z.string().max(64).optional(),
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().max(600).default(""),
  kind: z.enum(["info", "warning", "promo"]).default("info"),
  active: z.boolean().default(true),
  order: z.number().int().min(0).max(1000).default(0),
});

export const faqSchema = z.object({
  id: z.string().max(64).optional(),
  question: z.string().trim().min(5).max(200),
  answer: z.string().trim().min(5).max(2000),
  category: z.string().trim().max(40).default("General"),
  order: z.number().int().min(0).max(1000).default(0),
  active: z.boolean().default(true),
});

export const publicSettingsSchema = z.object({
  contact: z.object({ email: z.string().max(120), phone: z.string().max(30), address: z.string().max(300) }),
  support: z.object({ hours: z.string().max(120), email: z.string().max(120), phone: z.string().max(30) }),
  companyName: z.string().max(120),
  policies: z.object({ terms: z.string().max(20000), cancellation: z.string().max(20000), privacy: z.string().max(20000) }),
});

const words = (max: number) => z.string().trim().max(max);
const needed = (max: number, what: string) => words(max).min(1, `Enter ${what}`);

/** The About page. An empty text shows Surya's standard one. Photos arrive already made small by the editor. */
export const aboutSchema = z.object({
  tagline: words(120),
  intro: words(600),
  vision: words(1000),
  mission: words(1000),
  commitment: words(1500),
  story: z.array(z.object({ when: needed(60, "when it happened"), title: needed(80, "a heading"), text: words(500) })).min(1, "Keep at least one step in the story").max(15),
  leaders: z
    .array(
      z.object({
        name: needed(80, "the person's name"),
        role: needed(120, "the person's position"),
        photo: z.union([z.literal(""), z.literal("founder"), z.string().max(110_000, "The photo is too big").regex(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/, "Choose a JPG, PNG or WebP photo")]),
      }),
    )
    .min(1, "Keep at least one leader")
    .max(12),
  services: z.object({ trains: words(300), buses: words(300), flights: words(300), tracking: words(300), language: words(300), help: words(300) }),
  company: z
    .array(z.object({ label: needed(60, "what the detail is"), value: needed(200, "the detail") }))
    .max(15)
    .superRefine((rows, ctx) => {
      const problem = registrationProblem(rows);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
    }),
});

const concessionPct = z.number().int().min(0).max(MAX_CONCESSION_PCT);

export const operationsSettingsSchema = z.object({
  fees: z.object({
    convenienceFeeFlatRupees: z.number().min(0).max(1000),
    convenienceFeePercent: z.number().min(0).max(20),
    gstPercentOnFee: z.number().min(0).max(28),
    holdMinutes: z.number().int().min(2).max(30),
    paymentWindowMinutes: z.number().int().min(5).max(60),
    maxTrainPassengers: z.number().int().min(1).max(6),
    maxBusSeats: z.number().int().min(1).max(10),
    bookingWindowDays: z.number().int().min(1).max(365),
  }),
  cancellation: z.object({
    train: z.array(z.object({ hoursBefore: z.number().min(0), refundPercent: z.number().min(0).max(100) })).min(1),
    bus: z.array(z.object({ hoursBefore: z.number().min(0), refundPercent: z.number().min(0).max(100) })).min(1),
    trainFlatChargeRupees: z.partialRecord(z.enum(TRAIN_CLASSES), z.number().min(0).max(2000)),
  }),
  smartFare: z
    .object({
      enabled: z.boolean(),
      advance: z.array(z.object({ withinDays: z.number().int().min(0).max(365), pct: z.number().min(0).max(100) })).max(10),
      weekendPct: z.number().min(0).max(100),
      distance: z.array(z.object({ fromKm: z.number().min(0).max(5000), pct: z.number().min(0).max(100) })).max(10),
      maxPct: z.number().min(0).max(200),
    })
    .optional(),
  // Rules left out keep their current value.
  booking: z
    .object({
      segmentWise: z.boolean(),
      requireIdProof: z.boolean(),
      boardingChange: z.boolean(),
      ticketTransfer: z.boolean(),
      transferHoursBefore: z.number().int().min(4).max(240),
      currentBooking: z.boolean(),
      currentBookingCloseMinutes: z.number().int().min(5).max(180),
      refundClaims: z.boolean(),
      claimWindowDays: z.number().int().min(1).max(30),
      claimMinDelayMinutes: z.number().int().min(30).max(1440),
      alternateTrain: z.boolean(),
      alternateMaxHours: z.number().int().min(1).max(48),
      connections: z.boolean(),
      connectionMinMinutes: z.number().int().min(30).max(360),
      waitlistChance: z.boolean(),
      meals: z.boolean(),
      mealCutoffMinutes: z.number().int().min(30).max(1440),
      mealMaxPerPassenger: z.number().int().min(1).max(10),
      pushAlerts: z.boolean(),
      delayAlertMinutes: z.number().int().min(5).max(180),
    })
    .partial()
    .optional(),
  // Percent off the train fare for passengers who qualify. Left out: unchanged.
  concessions: z.object({ DISABILITY: concessionPct, SENIOR: concessionPct, CHILD: concessionPct, WOMAN: concessionPct }).partial().optional(),
});

const stationList = (max: number) => z.array(z.string().trim().toUpperCase().max(10)).max(max).transform((l) => [...new Set(l)]);
export const coachOrderSchema = z.object({ trainId: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/), order: z.array(z.string().trim().toUpperCase().max(4)).max(30), reversesAt: stationList(10).default([]) });

export const mealItemSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(200).default(""),
  veg: z.boolean(),
  pricePaise: z.number().int().min(100).max(500_000),
  active: z.boolean(),
  stations: stationList(400).refine((l) => l.length > 0, "Choose at least one station"),
  trainIds: z.array(z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/)).max(200).default([]),
});

const coverRupees = z.number().int().min(0).max(100_000_000).default(0);
/** A company can be saved unfinished, but is only offered to customers once its policy and claims contact are there. */
export const insuranceCompanySchema = z
  .object({
    id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/).optional(),
    name: z.string().trim().min(2, "Enter the company's name").max(80),
    premiumPaise: z.number().int().min(INSURANCE_MIN_PAISE, "The premium must be between ₹0.25 and ₹0.75").max(INSURANCE_MAX_PAISE, "The premium must be between ₹0.25 and ₹0.75"),
    modes: z.array(z.enum(INSURANCE_MODES)).min(1, "Choose at least one kind of journey"),
    policyNo: z.string().trim().max(60).default(""),
    deathRupees: coverRupees,
    disabilityRupees: coverRupees,
    hospitalRupees: coverRupees,
    claimPhone: z.string().trim().regex(/^$|^\+?[0-9][0-9 -]{5,18}$/, "Enter a phone number").default(""),
    claimEmail: z.string().trim().toLowerCase().max(254).regex(/^$|^\S+@\S+\.\S+$/, "Enter an email address").default(""),
    termsUrl: z.string().trim().max(500).regex(/^$|^https:\/\/\S+$/, "Enter a link that starts with https://").default(""),
    active: z.boolean(),
  })
  .superRefine((c, ctx) => {
    if (!c.active) return;
    const need = (missing: boolean, path: string, message: string) => { if (missing) ctx.addIssue({ code: "custom", path: [path], message }); };
    need(!c.policyNo, "policyNo", "Enter the policy number before you offer this company");
    need(!c.deathRupees, "deathRupees", "Enter the sum insured before you offer this company");
    need(!c.claimPhone, "claimPhone", "Enter the claims phone number before you offer this company");
    need(!c.termsUrl, "termsUrl", "Add the link to the policy terms before you offer this company");
  });

export const supportTicketUpdateSchema = z.object({
  ticketId: z.string().min(1).max(64),
  status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]),
  reply: z.string().trim().max(2000).optional(),
});

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour)");
export const tatkalSettingsSchema = z.object({
  train: z.object({
    enabled: z.boolean(),
    quotaPercent: z.number().min(0).max(50),
    classes: z.array(z.enum(["2A", "3A", "3E", "SL", "CC", "EC", "2S"])).max(7),
    opensDaysBefore: z.number().int().min(0).max(10),
    acOpenTime: hhmm,
    nonAcOpenTime: hhmm,
    closeHoursBefore: z.number().min(4.5).max(48),
    chargeRupees: z.number().min(0).max(2000),
    maxPassengers: z.number().int().min(1).max(6),
    holdMinutes: z.number().int().min(2).max(30),
    waitlistLimit: z.number().int().min(0).max(200),
  }),
  bus: z.object({
    enabled: z.boolean(),
    quotaPercent: z.number().min(0).max(50),
    opensDaysBefore: z.number().int().min(0).max(10),
    openTime: hhmm,
    closeHoursBefore: z.number().min(0).max(48),
    chargeRupees: z.number().min(0).max(2000),
    maxSeats: z.number().int().min(1).max(10),
    holdMinutes: z.number().int().min(2).max(30),
  }),
});

const heldQuotaSchema = z.object({
  enabled: z.boolean(),
  berths: z.partialRecord(z.enum(TRAIN_CLASSES), z.number().int().min(0).max(500)),
  maxPassengers: z.number().int().min(1).max(6),
});
export const quotaSettingsSchema = z.object({
  quotas: z.object({ HP: heldQuotaSchema, SS: heldQuotaSchema, LD: heldQuotaSchema, EQ: heldQuotaSchema, DP: heldQuotaSchema, PT: heldQuotaSchema }),
  premium: z.object({ startPct: z.number().min(0).max(500), maxPct: z.number().min(0).max(500) }),
});

export const tatkalOverrideSchema = z.object({
  mode: z.enum(["train", "bus"]),
  id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  override: z
    .object({
      enabled: z.boolean().optional(),
      quotaPercent: z.number().min(0).max(50).optional(),
      chargeRupees: z.number().min(0).max(2000).optional(),
      maxPassengers: z.number().int().min(1).max(10).optional(),
      seatIds: z.array(z.string().min(1).max(8)).max(60).optional(),
    })
    .nullable(),
});
