import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { clsx } from "clsx";
import { Train, TriangleAlert } from "lucide-react";
import { SearchWidget } from "@/components/booking/SearchWidget";
import { TrainCard } from "@/components/trains/TrainCard";
import { Alert, EmptyState, Skeleton } from "@/components/common/ui";
import { Chip, FilterGroup, FilterPanel, SortBar } from "@/components/common/FilterPanel";
import { useAsync, useLiveRefresh } from "@/hooks/useAsync";
import { useTatkalLive } from "@/services/tatkalLive";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { publicApi } from "@/services/api";
import { emptyTrainFilters, filterTrains, TIME_BUCKETS, toggle, type TrainSort } from "@/utils/filters";
import { formatDateIST, getStation, isValidDateString, TRAIN_CLASSES, type Quota, type TrainClass, type TrainSearchResult } from "@shared";

export function TrainSearchPage() {
  const [params, setParams] = useSearchParams();
  const quota: Quota = params.get("quota") === "TQ" ? "TQ" : "GN";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const date = params.get("date") ?? "";
  const cls = (params.get("class") ?? "") as TrainClass | "";
  const valid = !!getStation(from) && !!getStation(to) && isValidDateString(date) && from !== to;
  useDocumentTitle(valid ? `Trains ${from} → ${to}` : "Search trains");

  const { data, loading, error, reload, refresh } = useAsync(
    () => (valid ? publicApi<{ results: TrainSearchResult[]; simulated: boolean; nearby?: { from: string; to: string; trains: number }[] }>("searchTrains", { from, to, date }) : Promise.resolve(null)),
    [from, to, date, valid],
  );
  // Seats are sold continuously: keep availability current without a page reload.
  const updatedAt = useLiveRefresh(refresh, 60_000, valid && !loading && !error);
  // On Tatkal, availability moves by the second: follow the listed trains live (Socket.IO).
  const liveRuns = useMemo(() => (data?.results ?? []).filter((t) => t.classes.some((c) => c.tatkal)).slice(0, 40).map((t) => ({ mode: "train" as const, id: t.trainId, date: t.startDate })), [data]);
  const sinceLive = useRef(0);
  useTatkalLive(liveRuns, (e) => {
    if (e === "booking:updated" || Date.now() - sinceLive.current < 3000) return;
    sinceLive.current = Date.now();
    void refresh();
  }, quota === "TQ" && liveRuns.length > 0);
  const [filters, setFilters] = useState(() => ({ ...emptyTrainFilters(), classes: cls ? [cls] : [] }));
  const [sort, setSort] = useState<TrainSort>("departure");
  const results = useMemo(() => filterTrains(data?.results ?? [], filters, sort), [data, filters, sort]);
  const maxFare = useMemo(() => Math.ceil(Math.max(0, ...(data?.results ?? []).flatMap((t) => t.classes.map((c) => c.farePaise))) / 100), [data]);
  const active = filters.departure.length + filters.arrival.length + filters.classes.length + (filters.maxFareRupees !== null ? 1 : 0) + (filters.maxDurationHours !== null ? 1 : 0) + (filters.availableOnly ? 1 : 0);

  return (
    <div className="container-page py-6">
      <SearchWidget compact initialMode="train" initial={{ from, to, date, cls, quota }} key={`${from}${to}${date}${cls}${quota}`} />
      {!valid ? (
        <div className="mt-8"><EmptyState icon={<Train className="size-6" />} title="Search for trains">Choose your stations and journey date above to see available trains.</EmptyState></div>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-[17rem_1fr]">
          <FilterPanel activeCount={active} onReset={() => setFilters(emptyTrainFilters())}>
            <FilterGroup title="Travel class">
              {TRAIN_CLASSES.map((c) => <Chip key={c} active={filters.classes.includes(c)} onClick={() => setFilters((f) => ({ ...f, classes: toggle(f.classes, c) }))}>{c}</Chip>)}
            </FilterGroup>
            <FilterGroup title="Departure time">
              {TIME_BUCKETS.map((b) => <Chip key={b.value} active={filters.departure.includes(b.value)} onClick={() => setFilters((f) => ({ ...f, departure: toggle(f.departure, b.value) }))}>{b.label}</Chip>)}
            </FilterGroup>
            <FilterGroup title="Arrival time">
              {TIME_BUCKETS.map((b) => <Chip key={b.value} active={filters.arrival.includes(b.value)} onClick={() => setFilters((f) => ({ ...f, arrival: toggle(f.arrival, b.value) }))}>{b.label}</Chip>)}
            </FilterGroup>
            <div>
              <label htmlFor="fare-range" className="mb-2 flex justify-between text-xs font-semibold uppercase tracking-wide text-muted">
                Max fare <span className="normal-case text-ink">{filters.maxFareRupees !== null ? `₹${filters.maxFareRupees}` : "Any"}</span>
              </label>
              <input id="fare-range" type="range" min={0} max={maxFare || 5000} step={50} value={filters.maxFareRupees ?? (maxFare || 5000)} onChange={(e) => setFilters((f) => ({ ...f, maxFareRupees: Number(e.target.value) >= maxFare ? null : Number(e.target.value) }))} className="w-full accent-royal-600" />
            </div>
            <FilterGroup title="Journey duration">
              {[null, 4, 8, 12, 24].map((h) => <Chip key={String(h)} active={filters.maxDurationHours === h} onClick={() => setFilters((f) => ({ ...f, maxDurationHours: h }))}>{h === null ? "Any" : `Under ${h}h`}</Chip>)}
            </FilterGroup>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-royal-600" checked={filters.availableOnly} onChange={(e) => setFilters((f) => ({ ...f, availableOnly: e.target.checked }))} />
              Only show confirmed availability
            </label>
          </FilterPanel>
          <section aria-live="polite">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg font-bold">{getStation(from)?.city} → {getStation(to)?.city}</h1>
                <p className="text-sm text-muted">{formatDateIST(date)} · {loading ? "Searching…" : `${results.length} of ${data?.results.length ?? 0} trains`}</p>
              </div>
              <div className="flex items-center gap-1 rounded-lg border border-line bg-white p-1" role="radiogroup" aria-label="Quota">
                {(["GN", "TQ"] as const).map((qv) => (
                  <button key={qv} role="radio" aria-checked={quota === qv} onClick={() => setParams((p) => { if (qv === "TQ") p.set("quota", "TQ"); else p.delete("quota"); return p; })} className={clsx("rounded-md px-3 py-1 text-sm font-semibold", quota === qv ? "bg-navy-900 text-white" : "text-muted hover:text-ink")}>
                    {qv === "GN" ? "General" : "Tatkal"}
                  </button>
                ))}
              </div>
              <SortBar value={sort} onChange={setSort} options={[{ value: "departure", label: "Departure time" }, { value: "arrival", label: "Arrival time" }, { value: "fare", label: "Lowest fare" }, { value: "duration", label: "Shortest duration" }]} />
            </div>
            {quota === "TQ" && (
              <Alert kind="info" className="mb-4" title="Tatkal quota">
                About a quarter of each class is kept for Tatkal. Tatkal opens the day before the train leaves its starting station (each class shows its opening time), and closes some hours before departure, when unsold Tatkal berths go to General. Fares include the Tatkal charge. Availability on this page updates live. Confirmed Tatkal tickets are not refundable.
              </Alert>
            )}
            {loading ? (
              <div className="space-y-4">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-48 w-full rounded-xl" />)}</div>
            ) : error ? (
              <EmptyState icon={<TriangleAlert className="size-6" />} title="We couldn't load trains" action={<button className="text-sm font-semibold text-royal-700" onClick={() => void reload()}>Try again</button>}>{error}</EmptyState>
            ) : results.length === 0 ? (
              <EmptyState icon={<Train className="size-6" />} title={data?.results.length ? "No trains match your filters" : "No trains found on this route"} action={active ? <button className="text-sm font-semibold text-royal-700" onClick={() => setFilters(emptyTrainFilters())}>Clear filters</button> : undefined}>
                {data?.results.length ? (
                  "Try removing some filters."
                ) : data?.nearby?.length ? (
                  <span className="block space-y-2">
                    <span className="block">No Surya train stops at both {getStation(from)?.name} ({from}) and {getStation(to)?.name} ({to}) on this date. Trains do run between these nearby stations:</span>
                    {data.nearby.map((n) => (
                      <Link
                        key={`${n.from}-${n.to}`}
                        className="block font-semibold text-royal-700 hover:underline"
                        to={`/trains/search?${new URLSearchParams({ from: n.from, to: n.to, date, ...(cls ? { class: cls } : {}), ...(quota === "TQ" ? { quota } : {}) }).toString()}`}
                      >
                        {getStation(n.from)?.name} ({n.from}) → {getStation(n.to)?.name} ({n.to}) · {n.trains} train{n.trains === 1 ? "" : "s"}
                      </Link>
                    ))}
                  </span>
                ) : (
                  "Try a different date, or a nearby station."
                )}
              </EmptyState>
            ) : (
              <div className="space-y-4">
                {updatedAt && (
                  <p className="flex items-center gap-1.5 text-xs text-muted" aria-live="polite">
                    <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-green-500 opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-green-600" /></span>
                    Live availability · updated {new Date(updatedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}
                  </p>
                )}
                {results.map((t) => <TrainCard key={`${t.trainId}-${t.from}`} t={t} preferredClass={filters.classes[0]} quota={quota} />)}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
