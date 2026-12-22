import { Link } from "react-router";
import { clsx } from "clsx";
import { ArrowRight } from "lucide-react";
import {formatINR, getStation, isHeldQuota, QUOTA_NAMES, runningDaysLabel, TRAIN_CLASS_NAMES, type PublicHeldQuota, type ClassAvailability, type Quota, type TrainSearchResult } from "@shared";
import { sayDuration, dateLocale, say, sayDays, tr, useLang } from "@/i18n";

const opensLabel = (epoch: number) =>
  new Intl.DateTimeFormat(dateLocale(), { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }).format(epoch);

export function availabilityText(c: Pick<ClassAvailability, "status" | "count"> & { opensAtEpoch?: number }, quota: Quota = "GN"): string {
  const tq = quota === "TQ" ? "TQ " : "";
  switch (c.status) {
    case "NOT_OPEN_YET":
      return c.opensAtEpoch ? tr("OPENS {0}", opensLabel(c.opensAtEpoch)) : tr("NOT OPEN YET");
    case "AVAILABLE":
      return tr("AVAILABLE {0}", c.count);
    case "RAC":
      return `RAC ${c.count}`;
    case "WAITLIST":
      return `${tq}WL ${c.count}`;
    case "BOOKING_CLOSED":
      return tr("BOOKING CLOSED");
    default:
      return tr("NOT AVAILABLE");
  }
}

export function availabilityColor(status: ClassAvailability["status"]): string {
  return status === "AVAILABLE" ? "text-green-700" : status === "RAC" || status === "WAITLIST" ? "text-amber-700" : status === "NOT_OPEN_YET" ? "text-royal-700" : "text-red-700";
}

/** The availability a class shows for the chosen quota; null when the class doesn't have that quota. */
export function quotaView(c: ClassAvailability, quota: Quota) {
  if (quota === "GN") return { status: c.status, count: c.count, farePaise: c.farePaise, opensAtEpoch: undefined as number | undefined };
  if (isHeldQuota(quota)) {
    const q = c.quotas?.[quota as PublicHeldQuota];
    return q ? { status: q.status, count: q.count, farePaise: q.farePaise, opensAtEpoch: q.opensAtEpoch } : null;
  }
  return c.tatkal ? { status: c.tatkal.status, count: c.tatkal.count, farePaise: c.tatkal.farePaise, opensAtEpoch: c.tatkal.opensAtEpoch } : null;
}

/** Demand shown under a class, worked out only from real bookings on this train and date. */
export function DemandHint({ c, status, count, quota }: { c: ClassAvailability; status: ClassAvailability["status"]; count: number; quota: Quota }) {
  useLang();
  if (c.currentBooking && quota === "GN") return <p className="text-[11px] font-semibold text-royal-700">{tr("Current booking")}</p>;
  if (c.chartPrepared) return <p className="text-[11px] font-medium text-muted">{tr("Chart prepared")}</p>;
  if (status === "AVAILABLE" && count <= 10) return <p className="text-[11px] font-semibold text-red-600">{tr("Only {0} left", count)}</p>;
  if (status === "AVAILABLE" && quota === "GN" && (c.bookedPct ?? 0) >= 75) return <p className="text-[11px] font-semibold text-orange-600">{tr("Filling fast · {0}% booked", c.bookedPct)}</p>;
  if (status === "WAITLIST" && quota === "GN" && c.chance) return <p className="text-[11px] font-medium text-amber-700">{tr("About {0}% got a berth before", c.chance.pct)}</p>;
  if (status === "RAC" || status === "WAITLIST") return <p className="text-[11px] font-medium text-amber-700">{tr("All berths booked")}</p>;
  return null;
}

export const isBookableStatus = (s: ClassAvailability["status"]) => s === "AVAILABLE" || s === "RAC" || s === "WAITLIST";

export function TrainCard({ t, preferredClass, quota = "GN" }: { t: TrainSearchResult; preferredClass?: string; quota?: Quota }) {
  useLang();
  const q = (cls?: string) => {
    const p = new URLSearchParams({ from: t.from, to: t.to, date: t.journeyDate });
    if (cls) p.set("class", cls);
    if (quota !== "GN") p.set("quota", quota);
    return `/trains/${t.trainId}?${p}`;
  };
  return (
    <article className={`card overflow-hidden${t.featured ? " ring-2 ring-amber-400/70" : ""}`} aria-label={`${t.number} ${t.name}`}>
      <div className="flex flex-col gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="font-semibold">
              <span className="mr-2 rounded bg-navy-50 px-1.5 py-0.5 text-xs font-bold text-navy-900">{t.number}</span>
              {t.name}
              {t.featured && <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 px-2 py-0.5 align-middle text-[11px] font-bold text-white shadow-sm">{tr("★ Featured")}</span>}
            </h3>
            <p className="mt-1 text-xs text-muted">{tr("{0} · Runs {1} · {2} km", t.type, sayDays(runningDaysLabel(t.runningDays)), t.distanceKm)}</p>
          </div>

        </div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
          <div>
            <p className="text-xl font-bold tabular-nums">{t.departure}</p>
            <p className="truncate text-sm text-muted" title={getStation(t.from)?.name}>{getStation(t.from)?.name ?? t.from} ({t.from})</p>
          </div>
          <div className="flex flex-col items-center text-xs text-muted">
            <span>{sayDuration(t.durationMin)}</span>
            <span className="my-1 h-px w-16 bg-line sm:w-28" aria-hidden />
          </div>
          <div className="text-right">
            <p className="text-xl font-bold tabular-nums">{t.arrival}</p>
            <p className="truncate text-sm text-muted" title={getStation(t.to)?.name}>{getStation(t.to)?.name ?? t.to} ({t.to})</p>
          </div>
        </div>
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          {t.classes.map((c) => {
            const v = quotaView(c, quota);
            if (!v)
              return (
                <div key={c.classCode} className="min-w-[8.5rem] shrink-0 rounded-lg border border-dashed border-line px-3 py-2 text-muted">
                  <span className="text-sm font-bold">{c.classCode}</span>
                  <p className="mt-0.5 text-xs">{tr("No {0} quota", say(QUOTA_NAMES[quota]))}</p>
                </div>
              );
            return (
              <Link
                key={c.classCode}
                to={q(c.classCode)}
                className={clsx(
                  "min-w-[8.5rem] shrink-0 rounded-lg border px-3 py-2 transition-colors hover:border-royal-600/50 hover:bg-royal-50/40",
                  preferredClass === c.classCode ? "border-royal-600 bg-royal-50/50" : "border-line",
                )}
                aria-label={`${say(TRAIN_CLASS_NAMES[c.classCode])}${quota !== "GN" ? ` ${say(QUOTA_NAMES[quota])}` : ""}: ${availabilityText(v, quota)}, ${formatINR(v.farePaise)}`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-sm font-bold">{c.classCode}</span>
                  <span className="text-sm font-semibold tabular-nums">{formatINR(v.farePaise)}</span>
                </div>
                <p className={clsx("mt-0.5 text-xs font-semibold", availabilityColor(v.status))}>{availabilityText(v, quota)}</p>
                <DemandHint c={c} status={v.status} count={v.count} quota={quota} />
              </Link>
            );
          })}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-line bg-canvas/60 px-4 py-2.5 sm:px-5">
        <p className="text-xs text-muted">{tr("Live seat availability · refreshes automatically")}</p>
        <div className="flex gap-2">
          <Link to={q()} className="hidden h-9 items-center rounded-lg px-3 text-sm font-semibold text-navy-900 hover:bg-white sm:inline-flex">{tr("View details")}</Link>
          <Link to={q(preferredClass || t.classes.find((c) => { const v = quotaView(c, quota); return v && isBookableStatus(v.status); })?.classCode)} className="inline-flex h-9 items-center gap-1 rounded-lg bg-royal-600 px-3 text-sm font-semibold text-white hover:bg-royal-700">
            {tr("Book now")}{" "}<ArrowRight className="size-4" />
          </Link>
        </div>
      </div>
    </article>
  );
}
