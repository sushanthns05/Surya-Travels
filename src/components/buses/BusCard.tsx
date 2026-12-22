import { Link } from "react-router";
import { ArrowRight, Snowflake, Star, Armchair, BedDouble } from "lucide-react";
import { Badge, DemoBadge } from "@/components/common/ui";
import {formatINR, getCity, type BusSearchResult } from "@shared";
import { sayDuration, mark, say, tr, useLang } from "@/i18n";

export const SEAT_TYPE_LABEL: Record<string, string> = {
  SLEEPER: mark("Sleeper"),
  SEATER: mark("Seater"),
  SEMI_SLEEPER: mark("Semi-sleeper"),
  SEATER_SLEEPER: mark("Seater / Sleeper"),
};

export function BusCard({ b }: { b: BusSearchResult }) {
  useLang();
  const href = `/buses/${b.busId}/seats?date=${b.date}&from=${b.fromCityId}&to=${b.toCityId}`;
  const partRoute = !!b.routeFromCityId && (b.routeFromCityId !== b.fromCityId || b.routeToCityId !== b.toCityId);
  return (
    <article className="card overflow-hidden" aria-label={`${b.operatorName} ${b.name}`}>
      <div className="grid grid-cols-1 gap-4 p-4 sm:p-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1.5fr)_auto] xl:items-center">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold">{b.operatorName}</h3>
            {b.isDemo && <DemoBadge />}
          </div>
          <p className="mt-0.5 truncate text-sm text-muted">{b.name}</p>
          {partRoute && (
            <p className="mt-0.5 truncate text-xs text-muted">{tr("Runs {0} → {1}", getCity(b.routeFromCityId!)?.name ?? b.routeFromCityId, getCity(b.routeToCityId!)?.name ?? b.routeToCityId)}</p>
          )}
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={b.acType === "AC" ? "blue" : "neutral"}>{b.acType === "AC" ? <><Snowflake className="size-3" />{" "}{tr("AC")}</> : tr("Non-AC")}</Badge>
            <Badge>{b.seatType === "SLEEPER" ? <BedDouble className="size-3" /> : <Armchair className="size-3" />}{say(SEAT_TYPE_LABEL[b.seatType] ?? "")}</Badge>
            <Badge>{b.fleetNo}</Badge>
            {b.rating && <Badge tone="green"><Star className="size-3" /> {b.rating.average.toFixed(1)} ({b.rating.count})</Badge>}
          </div>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
          <div>
            <p className="text-lg font-bold tabular-nums">{b.departure}</p>
            <p className="truncate text-xs text-muted" title={b.boardingPoints[0]?.name}>{b.boardingPoints[0]?.name}</p>
          </div>
          <div className="text-center text-xs text-muted">{sayDuration(b.durationMin)}<span className="mx-auto mt-1 block h-px w-12 bg-line" aria-hidden /></div>
          <div className="text-right">
            <p className="text-lg font-bold tabular-nums">{b.arrival}</p>
            <p className="truncate text-xs text-muted" title={b.droppingPoints[b.droppingPoints.length - 1]?.name}>{b.droppingPoints[b.droppingPoints.length - 1]?.name}</p>
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 xl:flex-col xl:items-end">
          <div className="xl:text-right">
            <p className="text-xs text-muted">{tr("Starts from")}</p>
            <p className="text-xl font-bold tabular-nums">{formatINR(b.minFarePaise)}</p>
            <p className={b.seatsAvailable < 6 ? "text-xs font-semibold text-amber-700" : "text-xs text-muted"}>
              {b.bookingOpen ? tr("{0} of {1} seats available", b.seatsAvailable, b.totalSeats) : tr("Booking closed")}
            </p>
          </div>
          {b.bookingOpen && b.seatsAvailable > 0 ? (
            <Link to={href} className="inline-flex h-10 items-center gap-1 rounded-lg bg-royal-600 px-4 text-sm font-semibold text-white hover:bg-royal-700">
              {tr("Select seats")}{" "}<ArrowRight className="size-4" />
            </Link>
          ) : (
            <span className="inline-flex h-10 items-center rounded-lg bg-canvas px-4 text-sm font-semibold text-muted">{b.bookingOpen ? tr("Sold out") : tr("Closed")}</span>
          )}
        </div>
      </div>
      {b.amenities.length > 0 && (
        <div className="border-t border-line bg-canvas/60 px-4 py-2 text-xs text-muted sm:px-5">
          {tr("Amenities: {0}", b.amenities.map(say).join(" · "))}
        </div>
      )}
    </article>
  );
}
