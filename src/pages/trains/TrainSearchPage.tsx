import { useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Train, TriangleAlert } from "lucide-react";
import { SearchWidget } from "@/components/booking/SearchWidget";
import { QuotaPicker } from "@/components/booking/QuotaPicker";
import { quotaFromUrl } from "@/hooks/useQuotas";
import { TrainCard } from "@/components/trains/TrainCard";
import { ConnectionCard } from "@/components/trains/OtherWays";
import { Alert, EmptyState, Skeleton } from "@/components/common/ui";
import { Chip, FilterGroup, FilterPanel, SortBar } from "@/components/common/FilterPanel";
import { SlowServer } from "@/components/common/SlowServer";
import { useAsync, useLiveRefresh } from "@/hooks/useAsync";
import { useTatkalLive } from "@/services/tatkalLive";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { publicApi } from "@/services/api";
import { emptyTrainFilters, filterTrains, TIME_BUCKETS, toggle, type TrainSort } from "@/utils/filters";
import { formatDateIST, getStation, HELD_QUOTA_HELP, isHeldQuota, isValidDateString, QUOTA_NAMES, TRAIN_CLASSES, type Connection, type TrainClass, type TrainSearchResult } from "@shared";
import { say, tr, useLang } from "@/i18n";

export function TrainSearchPage() {
  useLang();
  const [params, setParams] = useSearchParams();
  const quota = quotaFromUrl(params.get("quota"));
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const date = params.get("date") ?? "";
  const cls = (params.get("class") ?? "") as TrainClass | "";
  const valid = !!getStation(from) && !!getStation(to) && isValidDateString(date) && from !== to;
  useDocumentTitle(valid ? tr("Trains {0} → {1}", from, to) : tr("Search trains"));

  const { data, loading, error, reload, refresh } = useAsync(
    () => (valid ? publicApi<{ results: TrainSearchResult[]; simulated: boolean; nearby?: { from: string; to: string; trains: number }[]; connections?: Connection[] }>("searchTrains", { from, to, date }) : Promise.resolve(null)),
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
  }, (quota === "TQ" || quota === "PT") && liveRuns.length > 0);
  const [filters, setFilters] = useState(() => ({ ...emptyTrainFilters(), classes: cls ? [cls] : [] }));
  const [sort, setSort] = useState<TrainSort>("departure");
  const results = useMemo(() => filterTrains(data?.results ?? [], filters, sort), [data, filters, sort]);
  const maxFare = useMemo(() => Math.ceil(Math.max(0, ...(data?.results ?? []).flatMap((t) => t.classes.map((c) => c.farePaise))) / 100), [data]);
  const active = filters.departure.length + filters.arrival.length + filters.classes.length + (filters.maxFareRupees !== null ? 1 : 0) + (filters.maxDurationHours !== null ? 1 : 0) + (filters.availableOnly ? 1 : 0);

  return (
    <div className="container-page py-6">
      <SearchWidget compact initialMode="train" initial={{ from, to, date, cls, quota }} key={`${from}${to}${date}${cls}${quota}`} />
      {!valid ? (
        <div className="mt-8"><EmptyState icon={<Train className="size-6" />} title={tr("Search for trains")}>{tr("Choose your stations and journey date above to see available trains.")}</EmptyState></div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <FilterPanel activeCount={active} onReset={() => setFilters(emptyTrainFilters())}>
            <FilterGroup title={tr("Travel class")}>
              {TRAIN_CLASSES.map((c) => <Chip key={c} active={filters.classes.includes(c)} onClick={() => setFilters((f) => ({ ...f, classes: toggle(f.classes, c) }))}>{c}</Chip>)}
            </FilterGroup>
            <FilterGroup title={tr("Departure time")}>
              {TIME_BUCKETS.map((b) => <Chip key={b.value} active={filters.departure.includes(b.value)} onClick={() => setFilters((f) => ({ ...f, departure: toggle(f.departure, b.value) }))}>{say(b.label)}</Chip>)}
            </FilterGroup>
            <FilterGroup title={tr("Arrival time")}>
              {TIME_BUCKETS.map((b) => <Chip key={b.value} active={filters.arrival.includes(b.value)} onClick={() => setFilters((f) => ({ ...f, arrival: toggle(f.arrival, b.value) }))}>{say(b.label)}</Chip>)}
            </FilterGroup>
            <div>
              <label htmlFor="fare-range" className="mb-2 flex justify-between text-xs font-semibold uppercase tracking-wide text-muted">
                {tr("Max fare {0}", <span className="normal-case text-ink">{filters.maxFareRupees !== null ? `₹${filters.maxFareRupees}` : tr("Any")}</span>)}
              </label>
              <input id="fare-range" type="range" min={0} max={maxFare || 5000} step={50} value={filters.maxFareRupees ?? (maxFare || 5000)} onChange={(e) => setFilters((f) => ({ ...f, maxFareRupees: Number(e.target.value) >= maxFare ? null : Number(e.target.value) }))} className="w-full accent-royal-600" />
            </div>
            <FilterGroup title={tr("Journey duration")}>
              {[null, 4, 8, 12, 24].map((h) => <Chip key={String(h)} active={filters.maxDurationHours === h} onClick={() => setFilters((f) => ({ ...f, maxDurationHours: h }))}>{h === null ? tr("Any") : tr("Under {0}h", h)}</Chip>)}
            </FilterGroup>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-royal-600" checked={filters.availableOnly} onChange={(e) => setFilters((f) => ({ ...f, availableOnly: e.target.checked }))} />
              {tr("Only show confirmed availability")}
            </label>
          </FilterPanel>
          <section aria-live="polite" className="min-w-0">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-lg font-bold">{getStation(from)?.city} → {getStation(to)?.city}</h1>
                <p className="text-sm text-muted">{formatDateIST(date)} · {loading ? tr("Searching…") : tr("{0} of {1} trains", results.length, data?.results.length ?? 0)}</p>
              </div>
              <QuotaPicker value={quota} onChange={(qv) => setParams((p) => { if (qv === "GN") p.delete("quota"); else p.set("quota", qv); return p; })} />
              <SortBar value={sort} onChange={setSort} options={[{ value: "departure", label: tr("Departure time") }, { value: "arrival", label: tr("Arrival time") }, { value: "fare", label: tr("Lowest fare") }, { value: "duration", label: tr("Shortest duration") }]} />
            </div>
            {quota === "TQ" && (
              <Alert kind="info" className="mb-4" title={tr("Tatkal quota")}>
                {tr("About a quarter of each class is kept for Tatkal. Tatkal opens the day before the train leaves its starting station (each class shows its opening time), and closes some hours before departure, when unsold Tatkal berths go to General. Fares include the Tatkal charge. Availability on this page updates live. Confirmed Tatkal tickets are not refundable.")}
              </Alert>
            )}
            {isHeldQuota(quota) && <Alert kind="info" className="mb-4" title={tr("{0} quota", say(QUOTA_NAMES[quota]))}>{tr("{0} Only confirmed berths are sold in this quota; when it is full, choose General.", say(HELD_QUOTA_HELP[quota]))}</Alert>}
            {loading ? (
              <div className="space-y-4"><SlowServer key={`${from}${to}${date}`} onRetry={() => void reload()} />{[0, 1, 2].map((i) => <Skeleton key={i} className="h-48 w-full rounded-xl" />)}</div>
            ) : error ? (
              <EmptyState icon={<TriangleAlert className="size-6" />} title={tr("We couldn't load trains")} action={<button className="text-sm font-semibold text-royal-700" onClick={() => void reload()}>{tr("Try again")}</button>}>{error}</EmptyState>
            ) : results.length === 0 ? (
              <>
              {!data?.results.length && !!data?.connections?.length && (
                <div className="mb-6 space-y-4">
                  <Alert kind="info" title={tr("No direct train, but you can change once")}>{tr("Each train is a separate ticket with its own PNR, so check both have seats before you book the first. We leave a safe time to change, but a very late first train can still make you miss the second.")}</Alert>
                  {data.connections.map((c) => <ConnectionCard key={c.legs.map((l) => l.trainId).join()} c={c} preferredClass={filters.classes[0]} />)}
                </div>
              )}
              <EmptyState icon={<Train className="size-6" />} title={data?.results.length ? tr("No trains match your filters") : data?.connections?.length ? tr("No direct trains on this date") : tr("No trains found on this route")} action={active ? <button className="text-sm font-semibold text-royal-700" onClick={() => setFilters(emptyTrainFilters())}>{tr("Clear filters")}</button> : undefined}>
                {data?.results.length ? (
                  tr("Try removing some filters.")
                ) : data?.nearby?.length ? (
                  <span className="block space-y-2">
                    <span className="block">{tr("No Surya train stops at both {0} ({1}) and {2} ({3}) on this date. Trains do run between these nearby stations:", getStation(from)?.name, from, getStation(to)?.name, to)}</span>
                    {data.nearby.map((n) => (
                      <Link
                        key={`${n.from}-${n.to}`}
                        className="block font-semibold text-royal-700 hover:underline"
                        to={`/trains/search?${new URLSearchParams({ from: n.from, to: n.to, date, ...(cls ? { class: cls } : {}), ...(quota !== "GN" ? { quota } : {}) }).toString()}`}
                      >
                        {tr("{0} ({1}) → {2} ({3}) · {4} train{5}", getStation(n.from)?.name, n.from, getStation(n.to)?.name, n.to, n.trains, n.trains === 1 ? "" : "s")}
                      </Link>
                    ))}
                  </span>
                ) : (
                  tr("Try a different date, or a nearby station.")
                )}
              </EmptyState>
              </>
            ) : (
              <div className="space-y-4">
                {updatedAt && (
                  <p className="flex items-center gap-1.5 text-xs text-muted" aria-live="polite">
                    {tr("{0}Live availability · updated {1}", <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-green-500 opacity-60" /><span className="relative inline-flex size-2 rounded-full bg-green-600" /></span>, new Date(updatedAt).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }))}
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
