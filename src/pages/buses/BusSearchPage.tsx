import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Bus, TriangleAlert } from "lucide-react";
import { SearchWidget } from "@/components/booking/SearchWidget";
import { BusCard } from "@/components/buses/BusCard";
import { EmptyState, Skeleton } from "@/components/common/ui";
import { Chip, FilterGroup, FilterPanel, SortBar } from "@/components/common/FilterPanel";
import { SlowServer } from "@/components/common/SlowServer";
import { useAsync } from "@/hooks/useAsync";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { publicApi } from "@/services/api";
import { emptyBusFilters, filterBuses, TIME_BUCKETS, toggle, type BusSort } from "@/utils/filters";
import { formatDateIST, getCity, isValidDateString, type BusSearchResult } from "@shared";
import { say, tr, useLang } from "@/i18n";

export function BusSearchPage() {
  useLang();
  const [params] = useSearchParams();
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const date = params.get("date") ?? "";
  const pax = Math.min(6, Math.max(1, Number(params.get("pax") ?? 1) || 1));
  const valid = !!getCity(from) && !!getCity(to) && isValidDateString(date) && from !== to;
  useDocumentTitle(valid ? tr("Buses {0} → {1}", getCity(from)?.name ?? "", getCity(to)?.name ?? "") : tr("Search buses"));

  const { data, loading, error, reload } = useAsync(
    () => (valid ? publicApi<{ results: BusSearchResult[]; simulated: boolean }>("searchBuses", { fromCityId: from, toCityId: to, date }) : Promise.resolve(null)),
    [from, to, date, valid],
  );
  const [filters, setFilters] = useState(emptyBusFilters);
  const [sort, setSort] = useState<BusSort>("departure");
  const all = useMemo(() => data?.results ?? [], [data]);
  const results = useMemo(() => filterBuses(all, filters, sort, pax), [all, filters, sort, pax]);
  const operators = useMemo(() => [...new Set(all.map((b) => b.operatorName))].sort(), [all]);
  const amenities = useMemo(() => [...new Set(all.flatMap((b) => b.amenities))].sort(), [all]);
  const maxFare = useMemo(() => Math.ceil(Math.max(0, ...all.map((b) => b.minFarePaise)) / 100), [all]);
  const hasRatings = all.some((b) => b.rating);
  const active = filters.ac.length + filters.seat.length + filters.departure.length + filters.arrival.length + filters.operators.length + filters.amenities.length + (filters.maxFareRupees !== null ? 1 : 0);

  return (
    <div className="container-page py-6">
      <SearchWidget compact initialMode="bus" initial={{ from, to, date, pax }} key={`${from}${to}${date}${pax}`} />
      {!valid ? (
        <div className="mt-8"><EmptyState icon={<Bus className="size-6" />} title={tr("Search for buses")}>{tr("Choose your cities and travel date above.")}</EmptyState></div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <FilterPanel activeCount={active} onReset={() => setFilters(emptyBusFilters())}>
            <FilterGroup title={tr("Bus type")}>
              <Chip active={filters.ac.includes("AC")} onClick={() => setFilters((f) => ({ ...f, ac: toggle(f.ac, "AC") }))}>{tr("AC")}</Chip>
              <Chip active={filters.ac.includes("NON_AC")} onClick={() => setFilters((f) => ({ ...f, ac: toggle(f.ac, "NON_AC") }))}>{tr("Non-AC")}</Chip>
              <Chip active={filters.seat.includes("SLEEPER")} onClick={() => setFilters((f) => ({ ...f, seat: toggle(f.seat, "SLEEPER") }))}>{tr("Sleeper")}</Chip>
              <Chip active={filters.seat.includes("SEATER")} onClick={() => setFilters((f) => ({ ...f, seat: toggle(f.seat, "SEATER") }))}>{tr("Seater")}</Chip>
            </FilterGroup>
            <FilterGroup title={tr("Departure time")}>
              {TIME_BUCKETS.map((b) => <Chip key={b.value} active={filters.departure.includes(b.value)} onClick={() => setFilters((f) => ({ ...f, departure: toggle(f.departure, b.value) }))}>{say(b.label)}</Chip>)}
            </FilterGroup>
            <FilterGroup title={tr("Arrival time")}>
              {TIME_BUCKETS.map((b) => <Chip key={b.value} active={filters.arrival.includes(b.value)} onClick={() => setFilters((f) => ({ ...f, arrival: toggle(f.arrival, b.value) }))}>{say(b.label)}</Chip>)}
            </FilterGroup>
            <div>
              <label htmlFor="bus-fare" className="mb-2 flex justify-between text-xs font-semibold uppercase tracking-wide text-muted">
                {tr("Max fare {0}", <span className="normal-case text-ink">{filters.maxFareRupees !== null ? `₹${filters.maxFareRupees}` : tr("Any")}</span>)}
              </label>
              <input id="bus-fare" type="range" min={0} max={maxFare || 3000} step={50} value={filters.maxFareRupees ?? (maxFare || 3000)} onChange={(e) => setFilters((f) => ({ ...f, maxFareRupees: Number(e.target.value) >= maxFare ? null : Number(e.target.value) }))} className="w-full accent-royal-600" />
            </div>
            {operators.length > 1 && (
              <FilterGroup title={tr("Operator")}>
                {operators.map((o) => <Chip key={o} active={filters.operators.includes(o)} onClick={() => setFilters((f) => ({ ...f, operators: toggle(f.operators, o) }))}>{o}</Chip>)}
              </FilterGroup>
            )}
            {amenities.length > 0 && (
              <FilterGroup title={tr("Amenities")}>
                {amenities.map((a) => <Chip key={a} active={filters.amenities.includes(a)} onClick={() => setFilters((f) => ({ ...f, amenities: toggle(f.amenities, a) }))}>{say(a)}</Chip>)}
              </FilterGroup>
            )}
          </FilterPanel>
          <section aria-live="polite">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg font-bold">{getCity(from)?.name} → {getCity(to)?.name}</h1>
                <p className="text-sm text-muted">{tr("{0} · {1} passenger{2} · {3}", formatDateIST(date), pax, pax > 1 ? "s" : "", loading ? tr("Searching…") : tr("{0} of {1} buses", results.length, all.length))}</p>
              </div>
              <SortBar
                value={sort}
                onChange={setSort}
                options={[
                  { value: "departure", label: tr("Earliest departure") },
                  { value: "fare", label: tr("Lowest fare") },
                  { value: "duration", label: tr("Shortest journey") },
                  ...(hasRatings ? [{ value: "rating" as const, label: tr("Highest rating") }] : []),
                ]}
              />
            </div>
            {loading ? (
              <div className="space-y-4"><SlowServer key={`${from}${to}${date}`} onRetry={() => void reload()} />{[0, 1, 2].map((i) => <Skeleton key={i} className="h-40 w-full rounded-xl" />)}</div>
            ) : error ? (
              <EmptyState icon={<TriangleAlert className="size-6" />} title={tr("We couldn't load buses")} action={<button className="text-sm font-semibold text-royal-700" onClick={() => void reload()}>{tr("Try again")}</button>}>{error}</EmptyState>
            ) : results.length === 0 ? (
              <EmptyState icon={<Bus className="size-6" />} title={all.length ? tr("No buses match your filters") : tr("No buses found on this route")} action={active ? <button className="text-sm font-semibold text-royal-700" onClick={() => setFilters(emptyBusFilters())}>{tr("Clear filters")}</button> : undefined}>
                {all.length ? tr("Try removing some filters{0}.", pax > 1 ? tr(" — we only show buses with at least {0} free seats", pax) : "") : tr("Try another date or a nearby city.")}
              </EmptyState>
            ) : (
              <div className="space-y-4">{results.map((b) => <BusCard key={b.busId} b={b} />)}</div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
