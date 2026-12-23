/** Searches and single offers, with prices in rupees. Offers go only to the person who asked: each can be booked once. */
import type { CallContext } from "../lib/context";
import { fail } from "../lib/errors";
import { demoPaymentsEnabled } from "../lib/settings";
import { addDays, todayIST } from "../shared";
import type { FlightOffer, FlightSearch } from "../shared/flights";
import { duffel } from "./booking/duffel";
import { ProviderError, type FlightBookingProvider } from "./booking/provider";
import { airport, ensureReference } from "./reference/service";
import { flightSettings, rateFor, toPaise, type FlightSettings } from "./settings";

let override: FlightBookingProvider | null | undefined;
/** Tests replace the supplier. */
export const setFlightProvider = (p: FlightBookingProvider | null | undefined) => { override = p; };
export const flightProvider = (): FlightBookingProvider | null => (override !== undefined ? override : duffel());

export function providerFor(ctx: Pick<CallContext, "role"> | null): FlightBookingProvider {
  const p = flightProvider();
  // Test-mode results are a practice airline, not real flights: never for customers of the live site.
  if (!p || (!p.live && !demoPaymentsEnabled() && ctx && !ctx.role)) return fail("failed-precondition", "The flight booking provider is not configured yet.");
  return p;
}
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
  const p = providerFor(ctx);
  // Yesterday in India can still be today further west.
  const today = addDays(todayIST(ctx.now), -1);
  for (const s of q.slices) {
    if (!airport(s.from) || !airport(s.to)) fail("invalid-argument", "Choose an airport from the list");
    if (s.date < today) fail("invalid-argument", "Date cannot be in the past");
    if (s.date > addDays(today, 360)) fail("invalid-argument", "Airlines sell flights up to about 11 months ahead");
  }
  const [offers, settings] = await Promise.all([ask(p.search(q)), flightSettings()]);
  return { offers: offers.filter((o) => o.expiresAt > ctx.now).map((o) => inRupees(o, settings, ctx.now)).slice(0, 250), searchedAt: ctx.now, source: p.id, testMode: !p.live };
}
/** The offer as it is now, straight from the airline: always read again before checkout and before ordering. */
export async function getFlightOffer(ctx: CallContext, id: string) {
  const o = await ask(providerFor(ctx).getOffer(id));
  if (o.expiresAt <= ctx.now) fail("failed-precondition", "This fare has expired. Please search again.");
  return { offer: inRupees(o, await flightSettings(), ctx.now), now: ctx.now };
}
