/** Searches and single offers, with prices in rupees. Offers go only to the person who asked: each can be booked once. */
import type { CallContext } from "../lib/context";
import { fail } from "../lib/errors";
import { enforceRateLimit } from "../lib/rateLimit";
import { demoPaymentsEnabled } from "../lib/settings";
import { addDays, todayIST } from "../shared";
import type { FlightOffer, FlightSearch } from "../shared/flights";
import { duffel } from "./booking/duffel";
import { ProviderError, type FlightBookingProvider } from "./booking/provider";
import { airport, ensureReference } from "./reference/service";
import { otherDates, SURYA_ID, suryaProvider } from "./surya/provider";
import { hasSuryaFlights } from "./surya/timetable";
import { flightSettings, rateFor, toPaise, type FlightSettings } from "./settings";

let override: FlightBookingProvider | null | undefined;
/** Tests replace the outside supplier. */
export const setFlightProvider = (p: FlightBookingProvider | null | undefined) => { override = p; };
export const flightProvider = (): FlightBookingProvider | null => (override !== undefined ? override : duffel());

/** Surya's own flights, or the outside supplier, by the id kept with a booking. */
export const providerById = (id: string): FlightBookingProvider | null => (id === SURYA_ID ? suryaProvider() : flightProvider());
const ownOffer = (offerId: string) => offerId.startsWith("sa_");
/** Whoever made this offer. */
export const providerOfOffer = (ctx: Pick<CallContext, "role"> | null, offerId: string) => (ownOffer(offerId) ? suryaProvider() : providerFor(ctx));
export function providerFor(ctx: Pick<CallContext, "role"> | null): FlightBookingProvider {
  return usableFor(ctx) ?? fail("failed-precondition", "The flight booking provider is not configured yet.");
}
function usableFor(ctx: Pick<CallContext, "role"> | null): FlightBookingProvider | null {
  const p = flightProvider();
  // Test-mode results are a practice airline, not real flights: never for customers of the live site.
  return !p || (!p.live && !demoPaymentsEnabled() && ctx && !ctx.role) ? null : p;
}
/**
 * An outside airline connection counts or charges for every question, so one caller gets few of them in ten minutes.
 * Surya's own flights cost nothing to look up and have only the ordinary limit of the operation.
 */
const outside = (ctx: CallContext, what: string, limit: number) => enforceRateLimit(`outside-${what}:${ctx.uid ?? `ip:${ctx.ip ?? "unknown"}`}`, limit, 600, ctx.now);
/** Supplier errors in words a customer can act on. */
export async function ask<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    if (e instanceof ProviderError) return fail(e.code === "http_429" ? "resource-exhausted" : "failed-precondition", e.message, { provider: e.code });
    throw e;
  }
}

export function inRupees(o: FlightOffer, s: FlightSettings, now: number): FlightOffer {
  // Surya sets its own fares in rupees: no margin, fee or exchange rate on top.
  if (o.provider === SURYA_ID) {
    const paise = (p: { amount: string } | null) => Math.round(Number(p?.amount ?? 0) * 100);
    return { ...o, inr: { totalPaise: paise(o.total), basePaise: paise(o.base), taxPaise: paise(o.tax), serviceFeePaise: 0, rate: 1, rateSetAt: null } };
  }
  const r = rateFor(s, o.total.currency, now);
  if (!r) return { ...o, inr: null };
  const fee = s.serviceFeePaise * o.passengers.length;
  const fare = toPaise(o.total.amount, r.rate, s.marginPercent);
  const taxPaise = o.tax && o.tax.currency === o.total.currency ? Math.min(fare, toPaise(o.tax.amount, r.rate, s.marginPercent)) : null;
  return {
    ...o,
    inr: { totalPaise: fare + fee, taxPaise, basePaise: taxPaise === null ? null : fare - taxPaise, serviceFeePaise: fee, rate: r.rate, rateSetAt: r.setAt },
    services: o.services.map((x) => {
      const sr = rateFor(s, x.price.currency, now);
      return { ...x, pricePaise: sr ? toPaise(x.price.amount, sr.rate, s.marginPercent) : null };
    }),
  };
}

export async function searchFlights(ctx: CallContext, q: FlightSearch) {
  await ensureReference();
  const own = await hasSuryaFlights(ctx.now);
  // With flights of its own, Surya can answer without an outside supplier.
  const p = own && !usableFor(ctx) ? null : providerFor(ctx);
  // Yesterday in India can still be today further west.
  const today = addDays(todayIST(ctx.now), -1);
  for (const s of q.slices) {
    if (!airport(s.from) || !airport(s.to)) fail("invalid-argument", "Choose an airport from the list");
    if (s.date < today) fail("invalid-argument", "Date cannot be in the past");
    if (s.date > addDays(today, 360)) fail("invalid-argument", "Airlines sell flights up to about 11 months ahead");
  }
  let missing = !p;
  const [mine, others, settings] = await Promise.all([
    own ? suryaProvider().search(q) : [],
    p ? outside(ctx, "search", 20).then(() => ask(p.search(q))).catch((e) => { if (!own) throw e; missing = true; return []; }) : [],
    flightSettings(),
  ]);
  const offers = [...mine, ...others].filter((o) => o.expiresAt > ctx.now).map((o) => inRupees(o, settings, ctx.now)).slice(0, 250);
  return { offers, otherDates: own && !offers.length ? await otherDates(q, ctx.now) : [], searchedAt: ctx.now, source: p?.id ?? SURYA_ID, testMode: !!p && !p.live, onlySurya: missing };
}
/** The offer as it is now, straight from the airline: always read again before checkout and before ordering. */
export async function getFlightOffer(ctx: CallContext, id: string) {
  if (!ownOffer(id)) await outside(ctx, "offer", 60);
  const o = await ask(providerOfOffer(ctx, id).getOffer(id));
  if (o.expiresAt <= ctx.now) fail("failed-precondition", "This fare has expired. Please search again.");
  return { offer: inRupees(o, await flightSettings(), ctx.now), now: ctx.now };
}
