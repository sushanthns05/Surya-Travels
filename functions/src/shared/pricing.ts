import type {
  CancellationRules,
  CancellationSlab,
  Coupon,
  FareBreakdown,
  FeeSettings,
  Train,
  TrainClass,
  TransportMode,
} from "./types";
import { todayIST } from "./time";
import { concessionLines, concessionTotal, type PassengerConcession } from "./concessions";

/** Fixed reservation charge per passenger, in rupees (simulated). */
export const RESERVATION_CHARGE_RUPEES: Record<TrainClass, number> = {
  "1A": 60,
  "2A": 50,
  "3A": 40,
  "3E": 40,
  SL: 20,
  CC: 40,
  EC: 60,
  "2S": 15,
};

/** Children below this age travel free without a berth (simulated rule). */
export const CHILD_FREE_AGE = 5;

export const rupeesToPaise = (r: number) => Math.round(r * 100);

export function formatINR(paise: number, opts: { decimals?: boolean } = {}): string {
  const rupees = paise / 100;
  const decimals = opts.decimals ?? !Number.isInteger(rupees);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: decimals ? 2 : 0,
    maximumFractionDigits: decimals ? 2 : 0,
  }).format(rupees);
}

/** Per-adult fare for a segment of a train, pro-rated by distance. */
export function trainSegmentFarePaise(train: Pick<Train, "stops" | "classes">, classCode: TrainClass, fromCode: string, toCode: string): number {
  const cls = train.classes[classCode];
  if (!cls) throw new Error(`Class ${classCode} not offered`);
  const from = train.stops.find((s) => s.code === fromCode);
  const to = train.stops.find((s) => s.code === toCode);
  if (!from || !to || to.distanceKm <= from.distanceKm) throw new Error("Invalid segment");
  const total = train.stops[train.stops.length - 1].distanceKm || 1;
  const fraction = (to.distanceKm - from.distanceKm) / total;
  // Short segments still pay at least 25% of the full fare (minimum distance charge).
  const fare = Math.max(cls.fareRupees * fraction, cls.fareRupees * 0.25);
  return rupeesToPaise(Math.round(fare) + RESERVATION_CHARGE_RUPEES[classCode]);
}

export function chargeablePassengers(ages: number[]): number {
  return ages.filter((a) => a >= CHILD_FREE_AGE).length;
}

export interface CouponEvaluation {
  ok: boolean;
  discountPaise: number;
  reason?: string;
}

export function evaluateCoupon(
  coupon: Coupon | null | undefined,
  ctx: { mode: TransportMode; basePaise: number; now?: number; userRedemptions: number },
): CouponEvaluation {
  if (!coupon) return { ok: false, discountPaise: 0, reason: "Coupon not found." };
  if (!coupon.active) return { ok: false, discountPaise: 0, reason: "This coupon is no longer active." };
  const today = todayIST(ctx.now);
  if (today < coupon.validFrom) return { ok: false, discountPaise: 0, reason: "This coupon is not valid yet." };
  if (today > coupon.validTo) return { ok: false, discountPaise: 0, reason: "This coupon has expired." };
  if (!coupon.modes.includes(ctx.mode)) return { ok: false, discountPaise: 0, reason: `This coupon is not valid for ${ctx.mode} bookings.` };
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit)
    return { ok: false, discountPaise: 0, reason: "This coupon has reached its usage limit." };
  if (ctx.userRedemptions >= coupon.perUserLimit)
    return { ok: false, discountPaise: 0, reason: "You have already used this coupon the maximum number of times." };
  if (ctx.basePaise < rupeesToPaise(coupon.minAmountRupees))
    return { ok: false, discountPaise: 0, reason: `Minimum booking amount for this coupon is ${formatINR(rupeesToPaise(coupon.minAmountRupees))}.` };
  let discount =
    coupon.type === "PERCENT" ? Math.round((ctx.basePaise * coupon.value) / 100) : rupeesToPaise(coupon.value);
  if (coupon.maxDiscountRupees !== null) discount = Math.min(discount, rupeesToPaise(coupon.maxDiscountRupees));
  discount = Math.min(discount, ctx.basePaise);
  return { ok: true, discountPaise: discount };
}

export function computeTotals(
  basePaise: number,
  fees: Pick<FeeSettings, "convenienceFeeFlatRupees" | "convenienceFeePercent" | "gstPercentOnFee">,
  discountPaise = 0,
  couponCode: string | null = null,
  baseLabel = "Base fare",
  concessions: PassengerConcession[] = [],
): FareBreakdown {
  // `discountPaise` is the coupon's part; the stored discount includes the concessions as well.
  const couponPaise = discountPaise;
  discountPaise += concessionTotal(concessions);
  const afterDiscount = Math.max(0, basePaise - discountPaise);
  const convenienceFeePaise =
    rupeesToPaise(fees.convenienceFeeFlatRupees) + Math.round((afterDiscount * fees.convenienceFeePercent) / 100);
  const taxPaise = Math.round((convenienceFeePaise * fees.gstPercentOnFee) / 100);
  const totalPaise = afterDiscount + convenienceFeePaise + taxPaise;
  const lines = [{ label: baseLabel, amountPaise: basePaise }];
  lines.push(...concessionLines(concessions));
  if (couponPaise > 0) lines.push({ label: `Discount${couponCode ? ` (${couponCode})` : ""}`, amountPaise: -couponPaise });
  if (convenienceFeePaise > 0) lines.push({ label: "Convenience fee", amountPaise: convenienceFeePaise });
  if (taxPaise > 0) lines.push({ label: `GST on convenience fee (${fees.gstPercentOnFee}%)`, amountPaise: taxPaise });
  return { basePaise, discountPaise, convenienceFeePaise, taxPaise, totalPaise, couponCode, lines, ...(concessions.length ? { concessions } : {}) };
}

export interface RefundQuote {
  refundPaise: number;
  refundPercent: number;
  cancellationChargePaise: number;
  slab: CancellationSlab | null;
  hoursBeforeDeparture: number;
  allowed: boolean;
  reason?: string;
}

/**
 * Refund on cancellation. Convenience fee and GST are non-refundable; refund is a percentage of
 * (base − discount) minus any flat per-passenger train cancellation charge.
 */
/**
 * Each passenger's part of an amount paid for the whole ticket. Under-5s travel free; the parts always add up exactly.
 * With concessions, everyone's part follows their own fare after the concession.
 */
export function passengerShares(netPaise: number, ages: number[], fare?: { basePaise: number; concessions?: PassengerConcession[] }): number[] {
  const paying = chargeablePassengers(ages);
  if (paying && fare?.concessions?.length) {
    const own = fare.basePaise / paying;
    const weights = ages.map((a, i) => (a < CHILD_FREE_AGE ? 0 : Math.max(0, own - (fare.concessions!.find((c) => c.passenger === i)?.amountPaise ?? 0))));
    const total = weights.reduce((n, w) => n + w, 0);
    if (total > 0) {
      const parts = weights.map((w) => Math.floor((netPaise * w) / total));
      let left = netPaise - parts.reduce((n, p) => n + p, 0);
      return parts.map((p, i) => p + (weights[i]! > 0 && left-- > 0 ? 1 : 0));
    }
  }
  const each = paying ? Math.floor(netPaise / paying) : 0;
  let extra = paying ? netPaise - each * paying : 0;
  return ages.map((a) => (a < CHILD_FREE_AGE ? 0 : each + (extra-- > 0 ? 1 : 0)));
}

/** Clerkage per passenger when an RAC or waitlisted train ticket is cancelled or not confirmed at chart time. */
export const WAITLIST_CLERKAGE_RUPEES = 60;
/** Charts are prepared 4 hours before departure; after that RAC/WL no longer moves and no WL is sold. */
export const CHART_LEAD_MS = 4 * 3_600_000;

export function computeRefund(
  rules: CancellationRules,
  args: {
    mode: TransportMode;
    basePaise: number;
    discountPaise: number;
    departureEpoch: number;
    now: number;
    classCode?: TrainClass;
    chargeablePassengers?: number;
    /** True for a Tatkal booking with at least one confirmed passenger: no refund on cancellation. */
    tatkalConfirmed?: boolean;
    /** True when no passenger holds a confirmed berth (all RAC or waitlisted): only clerkage is charged. */
    waitlisted?: boolean;
  },
): RefundQuote {
  const hours = (args.departureEpoch - args.now) / 3_600_000;
  if (hours <= 0) {
    return { refundPaise: 0, refundPercent: 0, cancellationChargePaise: 0, slab: null, hoursBeforeDeparture: hours, allowed: false, reason: "The journey has already departed." };
  }
  if (args.mode === "train" && args.waitlisted) {
    const refundable = Math.max(0, args.basePaise - args.discountPaise);
    if (hours < 0.5)
      return { refundPaise: 0, refundPercent: 0, cancellationChargePaise: 0, slab: null, hoursBeforeDeparture: hours, allowed: false, reason: "RAC and waitlisted tickets can be cancelled until 30 minutes before departure." };
    const charge = Math.min(refundable, rupeesToPaise(WAITLIST_CLERKAGE_RUPEES) * (args.chargeablePassengers ?? 1));
    return { refundPaise: refundable - charge, refundPercent: refundable ? Math.round(((refundable - charge) / refundable) * 100) : 0, cancellationChargePaise: charge, slab: null, hoursBeforeDeparture: hours, allowed: true };
  }
  if (args.tatkalConfirmed) {
    const refundable = Math.max(0, args.basePaise - args.discountPaise);
    return { refundPaise: 0, refundPercent: 0, cancellationChargePaise: refundable, slab: null, hoursBeforeDeparture: hours, allowed: true, reason: "Confirmed Tatkal and Premium Tatkal tickets are not refundable on cancellation." };
  }
  const slabs = [...rules[args.mode]].sort((a, b) => b.hoursBefore - a.hoursBefore);
  const slab = slabs.find((s) => hours >= s.hoursBefore) ?? null;
  const pct = slab?.refundPercent ?? 0;
  const refundable = Math.max(0, args.basePaise - args.discountPaise);
  let refund = Math.round((refundable * pct) / 100);
  let flat = 0;
  if (args.mode === "train" && args.classCode && pct > 0) {
    flat = rupeesToPaise(rules.trainFlatChargeRupees[args.classCode] ?? 0) * (args.chargeablePassengers ?? 1);
    refund = Math.max(0, refund - flat);
  }
  return {
    refundPaise: refund,
    refundPercent: pct,
    cancellationChargePaise: refundable - refund,
    slab,
    hoursBeforeDeparture: hours,
    allowed: true,
  };
}

export type TicketStatus = "CNF" | "RAC" | "WL" | "CHILD_NO_BERTH" | "CAN";

/**
 * Refund for cancelling some or all passengers of a train ticket. Each passenger is charged by their own status:
 * confirmed ones by the cancellation rules (nothing back on Tatkal), RAC and waitlisted ones only the clerkage.
 */
export function computeTrainRefund(
  rules: CancellationRules,
  args: {
    basePaise: number;
    discountPaise: number;
    departureEpoch: number;
    now: number;
    classCode?: TrainClass;
    tatkal: boolean;
    passengers: { age: number; status?: TicketStatus }[];
    concessions?: PassengerConcession[];
    /** Positions of the passengers being cancelled. */
    selected: number[];
  },
): RefundQuote {
  const shares = passengerShares(Math.max(0, args.basePaise - args.discountPaise), args.passengers.map((p) => p.age), args);
  const paying = args.selected.filter((i) => (args.passengers[i]?.age ?? 0) >= CHILD_FREE_AGE && args.passengers[i]!.status !== "CAN");
  const queued = paying.filter((i) => args.passengers[i]!.status === "RAC" || args.passengers[i]!.status === "WL");
  const confirmed = paying.filter((i) => !queued.includes(i));
  const quote = (who: number[], waitlisted: boolean) =>
    computeRefund(rules, {
      mode: "train",
      basePaise: who.reduce((n, i) => n + shares[i]!, 0),
      discountPaise: 0,
      departureEpoch: args.departureEpoch,
      now: args.now,
      classCode: args.classCode,
      chargeablePassengers: who.length,
      waitlisted,
      tatkalConfirmed: !waitlisted && args.tatkal && who.length > 0,
    });
  if (!queued.length) return quote(confirmed, false);
  const q = quote(queued, true);
  if (!confirmed.length) return q;
  const c = quote(confirmed, false);
  if (!c.allowed) return c;
  // Both kinds: too late to refund the waiting passengers still lets the confirmed ones cancel.
  const total = [...confirmed, ...queued].reduce((n, i) => n + shares[i]!, 0);
  const refundPaise = c.refundPaise + q.refundPaise;
  return { ...c, refundPaise, refundPercent: total ? Math.round((refundPaise / total) * 100) : 0, cancellationChargePaise: total - refundPaise, slab: null, reason: c.reason };
}
