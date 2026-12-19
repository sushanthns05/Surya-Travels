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
): FareBreakdown {
  const afterDiscount = Math.max(0, basePaise - discountPaise);
  const convenienceFeePaise =
    rupeesToPaise(fees.convenienceFeeFlatRupees) + Math.round((afterDiscount * fees.convenienceFeePercent) / 100);
  const taxPaise = Math.round((convenienceFeePaise * fees.gstPercentOnFee) / 100);
  const totalPaise = afterDiscount + convenienceFeePaise + taxPaise;
  const lines = [{ label: baseLabel, amountPaise: basePaise }];
  if (discountPaise > 0) lines.push({ label: `Discount${couponCode ? ` (${couponCode})` : ""}`, amountPaise: -discountPaise });
  if (convenienceFeePaise > 0) lines.push({ label: "Convenience fee", amountPaise: convenienceFeePaise });
  if (taxPaise > 0) lines.push({ label: `GST on convenience fee (${fees.gstPercentOnFee}%)`, amountPaise: taxPaise });
  return { basePaise, discountPaise, convenienceFeePaise, taxPaise, totalPaise, couponCode, lines };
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
    return { refundPaise: 0, refundPercent: 0, cancellationChargePaise: refundable, slab: null, hoursBeforeDeparture: hours, allowed: true, reason: "Confirmed Tatkal tickets are not refundable on cancellation." };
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
