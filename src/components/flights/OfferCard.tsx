import { useState } from "react";
import { clsx } from "clsx";
import { BriefcaseBusiness, ChevronDown, Luggage, Plane } from "lucide-react";
import { Badge, Button, Money } from "@/components/common/ui";
import { formatINR } from "@shared";
import { layovers, stopsOf, type FlightOffer, type OfferCondition, type OfferSlice } from "@shared/flights";
import { dateLocale, sayDuration, tr } from "@/i18n";
import { AirlineLogo } from "./bits";
import { cabinName } from "./FlightSearchForm";

export const localTime = (l: string) => l.slice(11, 16);
export const localDay = (l: string) => new Date(`${l.slice(0, 10)}T00:00:00Z`).toLocaleDateString(dateLocale(), { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" });
const plusDays = (a: string, b: string) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86_400_000);
export const stopsText = (n: number) => (n === 0 ? tr("Non-stop") : n === 1 ? tr("1 stop") : tr("{0} stops", n));

export function OfferPrice({ offer, className }: { offer: FlightOffer; className?: string }) {
  if (offer.inr) return <Money paise={offer.inr.totalPaise} className={className} />;
  // No exchange rate yet: the airline's own price, unchanged.
  return <span className={clsx("tabular-nums", className)}>{offer.total.currency} {offer.total.amount}</span>;
}
export function conditionText(c: OfferCondition, yes: string, no: string, unknown: string): string {
  if (c.allowed === null) return unknown;
  if (!c.allowed) return no;
  return c.penalty && Number(c.penalty.amount) > 0 ? tr("{0}, fee {1}", yes, c.penalty.currency === "INR" ? formatINR(Math.round(Number(c.penalty.amount) * 100)) : `${c.penalty.currency} ${c.penalty.amount}`) : yes;
}
export const refundText = (o: FlightOffer) => conditionText(o.refund, tr("Refundable"), tr("Not refundable"), tr("Refunds: ask the airline"));
export const freeCancelText = (o: FlightOffer) => (o.freeCancelHours ? tr("Free cancellation within {0} hours of booking", o.freeCancelHours) : null);
export const changeText = (o: FlightOffer) => conditionText(o.change, tr("Changes allowed"), tr("No changes"), tr("Changes: ask the airline"));
export const bagText = (n: number | null) => (n === null ? tr("Ask the airline") : n === 0 ? tr("Not included") : String(n));

export function SliceRow({ slice }: { slice: OfferSlice }) {
  const a = slice.segments[0]!;
  const z = slice.segments[slice.segments.length - 1]!;
  const days = plusDays(a.departLocal, z.arriveLocal);
  return (
    <div className="@container"><div className="grid grid-cols-[auto_1fr_auto] items-center gap-3 @md:gap-5">
      <div>
        <p className="text-lg font-bold tabular-nums">{localTime(a.departLocal)}</p>
        <p className="text-xs text-muted"><span className="block @md:inline">{slice.from.iata}<span className="hidden @md:inline"> · </span></span><span className="block @md:inline">{localDay(a.departLocal)}</span></p>
      </div>
      <div className="text-center text-xs text-muted">
        <p>{sayDuration(slice.durationMin)}</p>
        <div className="relative my-1 h-px bg-line"><Plane className="absolute left-1/2 top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-white text-royal-600" aria-hidden /></div>
        <p>{stopsText(stopsOf(slice))}{stopsOf(slice) > 0 && ` · ${layovers(slice).map((l) => l.at.iata).join(", ")}`}</p>
      </div>
      <div className="text-right">
        <p className="text-lg font-bold tabular-nums">{localTime(z.arriveLocal)}{days > 0 && <sup className="ml-0.5 text-xs font-semibold text-amber-700">+{days}</sup>}</p>
        <p className="text-xs text-muted"><span className="block @md:inline">{slice.to.iata}<span className="hidden @md:inline"> · </span></span><span className="block @md:inline">{localDay(z.arriveLocal)}</span></p>
      </div>
    </div></div>
  );
}

export function SliceDetails({ slice }: { slice: OfferSlice }) {
  const waits = layovers(slice);
  return (
    <ol className="space-y-3 text-sm">
      {slice.segments.map((g, i) => (
        <li key={g.id}>
          <div className="flex gap-3">
            <AirlineLogo carrier={g.marketing} size="size-7" />
            <div className="min-w-0">
              <p className="font-semibold">{g.flightNumber} · {g.marketing.name}{g.aircraft && <span className="font-normal text-muted"> · {g.aircraft}</span>}</p>
              {g.operating.name && g.operating.name !== g.marketing.name && <p className="text-xs text-muted">{tr("Operated by {0}", g.operating.name)}</p>}
              <p>{localTime(g.departLocal)} {g.from.name} ({g.from.iata}){g.from.terminal && `, ${tr("terminal {0}", g.from.terminal)}`}</p>
              <p>{localTime(g.arriveLocal)} {g.to.name} ({g.to.iata}){g.to.terminal && `, ${tr("terminal {0}", g.to.terminal)}`}</p>
              <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                <span>{sayDuration(g.durationMin)}{g.cabin && ` · ${cabinName(g.cabin)}`}</span>
                <span className="inline-flex items-center gap-1"><Luggage className="size-3.5" aria-hidden />{tr("Checked bags: {0}", bagText(g.checkedBags))}</span>
                <span className="inline-flex items-center gap-1"><BriefcaseBusiness className="size-3.5" aria-hidden />{tr("Cabin bags: {0}", bagText(g.cabinBags))}</span>
              </p>
            </div>
          </div>
          {waits[i] && <p className={clsx("ml-10 mt-2 rounded-md px-2 py-1 text-xs", waits[i]!.changeAirport ? "bg-red-50 text-red-800" : "bg-canvas text-muted")}>{waits[i]!.changeAirport ? tr("Change airport: {0} wait, next flight from {1}", sayDuration(waits[i]!.minutes), waits[i]!.at.name) : tr("{0} wait at {1}", sayDuration(waits[i]!.minutes), waits[i]!.at.name)}</p>}
        </li>
      ))}
    </ol>
  );
}

export function OfferCard({ offer, onSelect, busy, compared, onCompare }: { offer: FlightOffer; onSelect: () => void; busy: boolean; compared: boolean; onCompare: () => void }) {
  const [open, setOpen] = useState(false);
  const brands = [...new Set(offer.slices.map((s) => s.fareBrand).filter(Boolean))];
  return (
    <article className="card p-4 sm:p-5" aria-label={`${offer.owner.name} ${offer.slices.flatMap((s) => s.segments.map((g) => g.flightNumber)).join(", ")}`}>
      <div className="grid gap-4 lg:grid-cols-[11rem_1fr_11rem] lg:items-center">
        <div className="flex items-center gap-3">
          <AirlineLogo carrier={offer.owner} />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{offer.owner.name}</p>
            <p className="truncate text-xs text-muted">{offer.slices[0]!.segments.map((g) => g.flightNumber).join(", ")}</p>
          </div>
        </div>
        <div className="space-y-4">{offer.slices.map((s) => <SliceRow key={s.id} slice={s} />)}</div>
        <div className="flex items-end justify-between gap-3 lg:flex-col lg:items-end">
          <div className="lg:text-right">
            <OfferPrice offer={offer} className="text-xl font-bold" />
            <p className="text-xs text-muted">{offer.inr?.taxPaise != null ? tr("Total, with {0} taxes", <Money paise={offer.inr.taxPaise} />) : tr("Total with taxes")}</p>
          </div>
          <Button onClick={onSelect} loading={busy}>{tr("Select")}</Button>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        {brands.map((b) => <Badge key={b} tone="blue">{b}</Badge>)}
        <Badge tone={offer.refund.allowed ? "green" : "neutral"}>{refundText(offer)}</Badge>
        {freeCancelText(offer) && <Badge tone="green">{freeCancelText(offer)}</Badge>}
        <Badge>{changeText(offer)}</Badge>
        <label className="ml-auto flex items-center gap-1.5 text-xs font-medium text-muted"><input type="checkbox" checked={compared} onChange={onCompare} className="size-4 accent-royal-600" />{tr("Compare")}</label>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex items-center gap-1 text-xs font-semibold text-royal-700">{tr("Flight details")}<ChevronDown className={clsx("size-4 transition-transform", open && "rotate-180")} aria-hidden /></button>
      </div>
      {open && <div className="mt-4 grid gap-6 border-t border-line pt-4 md:grid-cols-2">{offer.slices.map((s) => <SliceDetails key={s.id} slice={s} />)}</div>}
    </article>
  );
}
