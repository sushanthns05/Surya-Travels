import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { clsx } from "clsx";
import { BellRing, Bus, Clock, History, MapPin, RefreshCw, Search, TrainFront, TriangleAlert } from "lucide-react";
import { Alert, DemoBadge, EmptyState, Spinner } from "@/components/common/ui";
import { useAsync } from "@/hooks/useAsync";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { publicApi } from "@/services/api";
import { addDays, computeRunState, formatDateIST, getStation, todayIST, type RunStop } from "@shared";
import { dateLocale, tr, useLang } from "@/i18n";

interface RunningStatus {
  service: { id: string; number: string; name: string; type: string; isDemo: boolean; runningDays: number[] };
  startDate: string;
  runsOnDate: boolean;
  cancelled: boolean;
  delay: { minutes: number; fromStation: string; fromName: string | null; note: string | null; reportedAt: number } | null;
  stops: RunStop[];
  serverNow: number;
  source: "TIMETABLE" | "TIMETABLE_AND_OPERATIONS";
}

const IST = "Asia/Kolkata";
const fmtTime = (e: number | null) => (e === null ? "—" : new Intl.DateTimeFormat(dateLocale(), { timeZone: IST, hour: "2-digit", minute: "2-digit", hour12: false }).format(e));
const fmtDay = (e: number) => new Intl.DateTimeFormat(dateLocale(), { timeZone: IST, day: "numeric", month: "short" }).format(e);
const fmtClock = (e: number) => new Intl.DateTimeFormat(dateLocale(), { timeZone: IST, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(e);

/** "40 min" / "1 h 05 min" */
function fmtDelay(min: number): string {
  const h = Math.floor(min / 60);
  return h ? tr("{0} h {1} min", h, String(min % 60).padStart(2, "0")) : tr("{0} min", min);
}

const lateMin = (exp: number | null, sch: number | null) => (exp !== null && sch !== null && exp > sch ? Math.round((exp - sch) / 60000) : 0);

/** Expected time with the timetable time and a late tag underneath, like a station display board. */
function TimeCell({ label, exp, sch, fallback }: { label: string; exp: number | null; sch: number | null; fallback: string }) {
  useLang();
  const late = lateMin(exp, sch);
  return (
    <div className="hidden text-sm sm:block">
      <p className="text-xs text-muted">{label}</p>
      <p className={clsx("font-semibold tabular-nums", late && "text-red-700")}>{exp === null ? fallback : fmtTime(exp)}</p>
      {late > 0 && (
        <p className="text-xs tabular-nums">
          <span className="text-muted">{tr("Sch {0}", <span className="line-through">{fmtTime(sch)}</span>)}</span>{" "}
          <span className="font-semibold text-red-700">{tr("+{0} late", fmtDelay(late))}</span>
        </p>
      )}
    </div>
  );
}

function fmtCountdown(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  return d ? `${d}d ${h}h` : h ? `${h}h ${mm}m` : tr("{0} min", mm);
}

/** Ticks every second using the server's clock offset, so the position moves with real IST time. */
function useServerClock(serverNow: number | undefined) {
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (serverNow) setOffset(serverNow - Date.now());
  }, [serverNow]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return now + offset;
}

// ───────────── recently tracked trains (this device only) ─────────────

interface RecentTrain { id: string; number: string; name: string }
const RECENT_KEY = "st.recentTrains";
function loadRecent(): RecentTrain[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? v.slice(0, 6) : [];
  } catch {
    return [];
  }
}
function rememberTrain(t: RecentTrain) {
  const list = [t, ...loadRecent().filter((x) => x.id !== t.id)].slice(0, 6);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* storage unavailable */
  }
}

// ───────────── /train-status ─────────────

export function TrainStatusLookupPage() {
  useLang();
  useDocumentTitle(tr("Live train status"));
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [recent] = useState(loadRecent);
  useEffect(() => {
    const t = window.setTimeout(() => setTerm(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);
  const { data, loading, error } = useAsync(
    () => (term.length >= 2 ? publicApi<{ trains: { id: string; number: string; name: string; from: string; to: string; isDemo: boolean }[] }>("findTrains", { q: term }) : Promise.resolve(null)),
    [term],
  );
  return (
    <div className="container-page max-w-3xl py-8">
      <h1 className="text-2xl font-bold">{tr("Live train status")}</h1>
      <p className="mt-1 text-sm text-muted">{tr("Find a Surya Travels train by number or name to see where it is now and its expected time at every station.")}</p>
      <p className="mt-1 text-xs text-muted">{tr("Travelling by bus? {0} · Looking for an empty berth? {1}", <Link to="/bus-status" className="font-semibold text-royal-700">{tr("Live bus status")}</Link>, <Link to="/vacant-berths" className="font-semibold text-royal-700">{tr("Vacant berths")}</Link>)}</p>
      <div className="relative mt-5">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("e.g. 14118 or Mysuru")} className="input h-12 pl-10" aria-label={tr("Train number or name")} />
      </div>
      <div className="mt-5">
        {term.length < 2 ? (
          recent.length ? (
            <div>
              <p className="mb-2 flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-muted"><History className="size-3.5" />{" "}{tr("Recently tracked")}</p>
              <div className="flex flex-wrap gap-2">
                {recent.map((t) => (
                  <Link key={t.id} to={`/trains/${t.id}/running`} className="rounded-full border border-line bg-white px-3 py-1.5 text-sm hover:border-royal-600/50">
                    <b className="mr-1">{t.number}</b>{t.name}
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted">{tr("Type at least 2 characters.")}</p>
          )
        ) : loading ? (
          <Spinner label={tr("Searching trains")} className="py-10" />
        ) : error ? (
          <Alert kind="error">{error}</Alert>
        ) : !data?.trains.length ? (
          <EmptyState icon={<TrainFront className="size-6" />} title={tr("No trains found")}>{tr("Check the train number or try part of the name.")}</EmptyState>
        ) : (
          <ul className="card divide-y divide-line">
            {data.trains.map((t) => (
              <li key={t.id}>
                <Link to={`/trains/${t.id}/running`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-canvas">
                  <span>
                    <span className="mr-2 rounded bg-navy-50 px-1.5 py-0.5 text-xs font-bold text-navy-900">{t.number}</span>
                    <span className="font-medium">{t.name}</span>
                    <span className="block text-xs text-muted">{getStation(t.from)?.name ?? t.from} → {getStation(t.to)?.name ?? t.to}</span>
                  </span>
                  <span className="text-sm font-semibold text-royal-700">{tr("Track →")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ───────────── /trains/:trainId/running ─────────────

export function TrainRunningPage({ mode = "train" }: { mode?: "train" | "bus" }) {
  useLang();
  const { trainId = "", busId = "" } = useParams();
  const id = mode === "train" ? trainId : busId;
  const noun = mode === "train" ? tr("train") : tr("bus");
  /** Train stations show their code; bus points show whether they are boarding or dropping points. */
  const tag = (s: RunStop) => (mode === "train" ? s.code : s.city);
  const [params, setParams] = useSearchParams();
  const date = params.get("date") ?? undefined;
  const [refreshKey, setRefreshKey] = useState(0);
  const { data, loading, error } = useAsync(
    () => (mode === "train" ? publicApi<RunningStatus>("getTrainRunningStatus", { trainId: id, startDate: date }) : publicApi<RunningStatus>("getBusRunningStatus", { busId: id, date })),
    [mode, id, date, refreshKey],
  );
  useDocumentTitle(data ? tr("{0} live status", data.service.number) : tr("Live status"));

  // Re-fetch every minute so delays reported by operations show up without a reload.
  useEffect(() => {
    const t = window.setInterval(() => setRefreshKey((k) => k + 1), 60_000);
    return () => window.clearInterval(t);
  }, []);

  const now = useServerClock(data?.serverNow);
  const [myStation, setMyStation] = useState(() => params.get("station") ?? "");
  const listRef = useRef<HTMLOListElement>(null);
  const scrolledFor = useRef("");
  useEffect(() => {
    if (data && mode === "train") rememberTrain({ id: data.service.id, number: data.service.number, name: data.service.name });
  }, [data, mode]);
  const state = useMemo(() => (data && data.stops.length ? computeRunState(data.stops, now, data.cancelled) : null), [data, now]);
  const focusIndex = state ? (state.phase === "NOT_STARTED" ? 0 : state.lastIndex) : -1;
  const runDate = data?.startDate;
  useEffect(() => {
    // Bring the train's current position into view whenever it reaches a new station (like a live tracker).
    if (focusIndex < 0 || !listRef.current) return;
    const key = `${runDate}:${focusIndex}`;
    if (scrolledFor.current === key) return;
    scrolledFor.current = key;
    listRef.current.querySelector<HTMLElement>(`[data-stop="${focusIndex}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [focusIndex, runDate]);

  if (loading && !data) return <Spinner label={tr("Loading running status")} className="py-24" />;
  if (error || !data)
    return (
      <div className="container-page py-10">
        <EmptyState icon={<TriangleAlert className="size-6" />} title={tr("Couldn't load running status")} action={<Link to={mode === "train" ? "/train-status" : "/bus-status"} className="text-sm font-semibold text-royal-700">{tr("Find another {0}", noun)}</Link>}>{error}</EmptyState>
      </div>
    );

  const today = todayIST(now);
  const setDate = (d: string) => setParams((p) => { p.set("date", d); return p; });
  const stops = data.stops;
  const first = stops[0];
  const last = stops[stops.length - 1];

  let headline = "";
  let detail = "";
  if (state) {
    switch (state.phase) {
      case "CANCELLED":
        headline = tr("This run is cancelled");
        detail = tr("Surya operations have cancelled this {0} for the selected date.", noun);
        break;
      case "NOT_STARTED":
        headline = tr("Yet to start from {0}", first.name);
        detail = tr("Scheduled departure {0} on {1} · starts in {2}", fmtTime(first.expDep), fmtDay(first.expDep!), fmtCountdown(first.expDep! - now));
        break;
      case "AT_STATION": {
        const s = stops[state.lastIndex];
        headline = tr("At {0} ({1})", s.name, tag(s));
        detail = s.expDep ? tr("Departs {0} · in {1}", fmtTime(s.expDep), fmtCountdown(s.expDep - now)) : tr("Arrived {0}", fmtTime(s.expArr));
        break;
      }
      case "BETWEEN": {
        const a = stops[state.lastIndex];
        const b = stops[state.nextIndex];
        headline = tr("Running between {0} and {1}", a.name, b.name);
        detail = tr("Departed {0} at {1} · {2} km to {3} · expected {4} (in {5})", mode === "train" ? a.code : a.name, fmtTime(a.expDep), state.kmToNext, mode === "train" ? b.code : b.name, fmtTime(b.expArr), fmtCountdown(b.expArr! - now));
        break;
      }
      case "COMPLETED":
        headline = tr("Reached {0}", last.name);
        detail = tr("Arrived {0} on {1}", fmtTime(last.expArr), fmtDay(last.expArr!));
        break;
    }
  }
  const pct = state && state.kmTotal ? Math.round((state.kmCovered / state.kmTotal) * 100) : 0;
  const mine = stops.find((s) => s.code === myStation);
  const mineIdx = mine ? stops.indexOf(mine) : -1;
  const mineState = mine && state ? state.stopStates[mineIdx] : null;

  return (
    <div className="container-page max-w-4xl py-6">
      <Link to={mode === "train" ? "/train-status" : "/bus-status"} className="mb-4 inline-flex text-sm font-medium text-muted hover:text-ink">{tr("← Find another {0}", noun)}</Link>
      <section className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold"><span className="mr-2 rounded bg-navy-50 px-2 py-0.5 text-sm text-navy-900">{data.service.number}</span>{data.service.name}</h1>
            <p className="mt-1 text-sm text-muted">{data.service.type} · {first ? `${first.name} → ${last.name}` : ""}</p>
          </div>
          {data.service.isDemo && <DemoBadge label={tr("Surya demo service")} />}
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-2">
          {[-1, 0, 1].map((o) => {
            const d = addDays(today, o);
            return (
              <button key={o} onClick={() => setDate(d)} className={clsx("rounded-lg border px-3 py-1.5 text-sm font-semibold", data.startDate === d ? "border-royal-600 bg-royal-50 text-royal-700" : "border-line text-muted hover:text-ink")}>
                {o === -1 ? tr("Yesterday") : o === 0 ? tr("Today") : tr("Tomorrow")}
              </button>
            );
          })}
          <label className="ml-1 text-xs text-muted">
            {tr("Start date")}
            <input type="date" className="input ml-2 h-9 w-auto" value={data.startDate} onChange={(e) => e.target.value && setDate(e.target.value)} />
          </label>
          <button onClick={() => setRefreshKey((k) => k + 1)} className="ml-auto inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-semibold text-royal-700 hover:bg-royal-50" aria-label={tr("Refresh status")}>
            <RefreshCw className={clsx("size-4", loading && "animate-spin")} />{" "}{tr("Refresh")}
          </button>
        </div>
      </section>

      {!data.runsOnDate ? (
        <Alert kind="warning" className="mt-4">{tr("This {0} does not run from its origin on {1}. Pick another date.", noun, formatDateIST(data.startDate))}</Alert>
      ) : state && (
        <>
          <section className={clsx("mt-4 rounded-xl border p-5", state.phase === "CANCELLED" ? "border-red-200 bg-red-50" : "border-royal-600/20 bg-royal-50/60")} aria-live="polite">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                {data.delay && state.phase !== "CANCELLED" && state.phase !== "COMPLETED" && (
                  <p className="mb-1 inline-flex items-center rounded-md bg-red-600 px-2.5 py-1 text-sm font-bold text-white">{tr("Delayed by {0}", fmtDelay(data.delay.minutes))}</p>
                )}
                <p className="text-lg font-bold text-navy-900">{headline}</p>
                <p className="mt-1 text-sm text-ink/80">{detail}</p>
              </div>
              <div className="text-right text-xs text-muted">
                <p className="flex items-center justify-end gap-1"><Clock className="size-3.5" /> {tr("{0} IST", fmtClock(now))}</p>
                <p>{tr("Run starting {0}", formatDateIST(data.startDate))}</p>
              </div>
            </div>
            {data.delay ? (
              <p className="mt-3 inline-flex rounded-full bg-red-100 px-3 py-1 text-xs font-semibold text-red-800">
                {tr("Running {0} late from {1}{2}", fmtDelay(data.delay.minutes), data.delay.fromName ?? data.delay.fromStation, data.delay.note ? ` · ${data.delay.note}` : "")}
              </p>
            ) : state.phase !== "CANCELLED" && (
              <p className="mt-3 inline-flex rounded-full bg-green-100 px-3 py-1 text-xs font-semibold text-green-800">{tr("No delay reported · following timetable")}</p>
            )}
            {state.phase !== "CANCELLED" && (
              <div className="mt-4">
                <div className="flex justify-between text-xs text-muted"><span>{tr("{0} km covered", state.kmCovered)}</span><span>{tr("{0} km", state.kmTotal)}</span></div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-white" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={tr("Journey progress")}>
                  <div className="h-full rounded-full bg-royal-600 transition-[width] duration-1000" style={{ width: `${pct}%` }} />
                </div>
              </div>
            )}
          </section>

          <section className="card mt-4 p-5" aria-labelledby="mine-h">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-56 flex-1">
                <label id="mine-h" htmlFor="mine" className="label flex items-center gap-1"><BellRing className="size-3.5" /> {mode === "train" ? tr("My station") : tr("My stop")}</label>
                <select id="mine" className="input h-10" value={myStation} onChange={(e) => { setMyStation(e.target.value); setParams((p) => { if (e.target.value) p.set("station", e.target.value); else p.delete("station"); return p; }, { replace: true }); }}>
                  <option value="">{tr("Choose where you board or get off")}</option>
                  {stops.map((s) => <option key={s.code} value={s.code}>{s.name} ({tag(s)})</option>)}
                </select>
              </div>
              {mine && state && state.phase !== "CANCELLED" && (
                <div className="flex-[2] rounded-lg bg-canvas px-4 py-2 text-sm">
                  {mineState === "UPCOMING" ? (
                    <>
                      <p className="font-semibold">
                        {tr("Expected at {0} {1} · in {2}", mode === "train" ? mine.code : mine.name, fmtTime(mine.expArr ?? mine.expDep), fmtCountdown((mine.expArr ?? mine.expDep)! - now))}
                      </p>
                      <p className="text-xs text-muted">
                        {mineIdx === 0 ? tr("First stop") : tr("{0} km away from the {1}", Math.max(0, Math.round(mine.distanceKm - state.kmCovered)), noun)}
                        {lateMin(mine.expArr ?? mine.expDep, mine.schArr ?? mine.schDep) ? tr(" · {0} late (scheduled {1})", fmtDelay(lateMin(mine.expArr ?? mine.expDep, mine.schArr ?? mine.schDep)), fmtTime(mine.schArr ?? mine.schDep)) : tr(" · on time")}
                      </p>
                    </>
                  ) : mineState === "ARRIVED" ? (
                    <p className="font-semibold text-green-700">{tr("The {0} is at {1} now{2}", noun, mine.name, mine.expDep ? tr(" · departs {0}", fmtTime(mine.expDep)) : "")}</p>
                  ) : (
                    <p className="font-semibold text-muted">{tr("The {0} has left {1} ({2})", noun, mine.name, fmtTime(mine.expDep ?? mine.expArr))}</p>
                  )}
                </div>
              )}
            </div>
          </section>

          <section className="card mt-4 overflow-hidden" aria-labelledby="stops-h">
            <h2 id="stops-h" className="border-b border-line px-5 py-3 font-semibold">{mode === "train" ? tr("Stations & expected times") : tr("Boarding & dropping points")}</h2>
            <ol ref={listRef}>
              {stops.map((s, i) => {
                const st = state.stopStates[i];
                const here = state.phase === "AT_STATION" && state.lastIndex === i;
                const lateArr = s.expArr !== null && s.schArr !== null && s.expArr > s.schArr;
                const lateDep = s.expDep !== null && s.schDep !== null && s.expDep > s.schDep;
                return (
                  <li key={s.code} data-stop={i}>
                    <div className={clsx("grid grid-cols-[1.5rem_1fr_auto] gap-3 px-5 py-3 sm:grid-cols-[1.5rem_1fr_8.5rem_8.5rem_4rem]", here && "bg-royal-50", s.code === myStation && !here && "bg-sun-50")}>
                      <div className="relative flex justify-center">
                        <span className={clsx("absolute top-0 h-full w-0.5", i === 0 ? "top-1/2 h-1/2" : i === stops.length - 1 ? "h-1/2" : "", st === "UPCOMING" ? "bg-line" : "bg-royal-600")} aria-hidden />
                        <span className={clsx("relative mt-1.5 size-3 rounded-full border-2", here ? "border-royal-600 bg-white ring-4 ring-royal-600/20" : st === "UPCOMING" ? "border-line bg-white" : "border-royal-600 bg-royal-600")} aria-hidden />
                      </div>
                      <div>
                        <p className="font-medium">{s.name} <span className="text-xs text-muted">({tag(s)})</span></p>
                        <p className="text-xs text-muted">
                          {tr("Day {0} · {1} km{2} · {3}", s.day, s.distanceKm, s.schArr !== null && s.schDep !== null ? tr(" · {0} min halt", Math.round((s.schDep - s.schArr) / 60000)) : "", <span className={clsx("font-semibold", here ? "text-royal-700" : st === "UPCOMING" ? "text-muted" : "text-ink")}>{here ? (mode === "train" ? tr("Train is here") : tr("Bus is here")) : st === "DEPARTED" ? tr("Departed") : st === "ARRIVED" ? tr("Arrived") : tr("Upcoming")}</span>)}
                          {(lateArr || lateDep) && <span className="ml-1 rounded bg-red-100 px-1 font-semibold text-red-800">{tr("+{0} late", fmtDelay(lateMin(s.expArr ?? s.expDep, s.schArr ?? s.schDep)))}</span>}
                        </p>
                        <p className="mt-1 text-xs sm:hidden">
                          {tr("Arr {0}{1} · Dep {2}", <b className={clsx(lateArr && "text-red-700")}>{fmtTime(s.expArr)}</b>, lateArr && <span className="text-muted">{tr("(sch {0})", fmtTime(s.schArr))}</span>, <b className={clsx(lateDep && "text-red-700")}>{fmtTime(s.expDep)}</b>)}
                          {lateDep && <span className="text-muted">{tr("(sch {0})", fmtTime(s.schDep))}</span>}
                          {(lateArr || lateDep) && <span className="font-semibold text-red-700">{tr("· +{0} late", fmtDelay(lateMin(s.expArr ?? s.expDep, s.schArr ?? s.schDep)))}</span>}
                        </p>
                      </div>
                      <TimeCell label={tr("Arrival")} exp={s.expArr} sch={s.schArr} fallback={tr("Starts")} />
                      <TimeCell label={tr("Departure")} exp={s.expDep} sch={s.schDep} fallback={tr("Ends")} />
                      <p className="text-right text-xs text-muted sm:pt-4">{fmtDay((s.expArr ?? s.expDep)!)}</p>
                    </div>
                    {state.phase === "BETWEEN" && state.lastIndex === i && (
                      <div className="grid grid-cols-[1.5rem_1fr] gap-3 bg-royal-50 px-5 py-2">
                        <div className="flex justify-center"><span className="flex size-6 items-center justify-center rounded-full bg-royal-600 text-white shadow ring-4 ring-royal-600/20"><TrainFront className="size-3.5" aria-hidden /></span></div>
                        <div>
                          <p className="text-xs font-semibold text-royal-700">
                            {tr("{0} is here · {1} km to {2} · arriving {3}", mode === "train" ? tr("Train") : tr("Bus"), state.kmToNext, stops[i + 1].name, fmtTime(stops[i + 1].expArr))}
                          </p>
                          <div className="relative mt-1.5 h-1.5 rounded-full bg-white" aria-hidden>
                            <div className="absolute inset-y-0 left-0 rounded-full bg-royal-600 transition-[width] duration-1000" style={{ width: `${Math.round(state.fraction * 100)}%` }} />
                            <TrainFront className="absolute -top-1.5 size-4 -translate-x-1/2 text-royal-700 transition-[left] duration-1000" style={{ left: `${Math.round(state.fraction * 100)}%` }} />
                          </div>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </section>
        </>
      )}

      <p className="mt-4 flex items-start gap-2 text-xs text-muted">
        <MapPin className="mt-0.5 size-3.5 shrink-0" />
        {tr("Position and expected times are calculated live from the Surya Travels timetable and any delay reported by Surya operations, against the current IST time. No GPS feed is connected yet.")}
      </p>
    </div>
  );
}

// ───────────── /bus-status ─────────────

export function BusStatusLookupPage() {
  useLang();
  useDocumentTitle(tr("Live bus status"));
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => setTerm(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);
  const { data, loading, error } = useAsync(
    () => (term.length >= 2 ? publicApi<{ buses: { id: string; fleetNo: string; name: string; from: string; to: string; departureTime: string }[] }>("findBuses", { q: term }) : Promise.resolve(null)),
    [term],
  );
  return (
    <div className="container-page max-w-3xl py-8">
      <h1 className="text-2xl font-bold">{tr("Live bus status")}</h1>
      <p className="mt-1 text-sm text-muted">{tr("Search by fleet number (on your ticket) or by city to see where a Surya bus is now and its expected time at every boarding and dropping point.")}</p>
      <div className="relative mt-5">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("e.g. ST-B0012 or Mysuru")} className="input h-12 pl-10" aria-label={tr("Fleet number or city")} />
      </div>
      <p className="mt-2 text-xs text-muted">{tr("Looking for a train? {0}", <Link to="/train-status" className="font-semibold text-royal-700">{tr("Live train status")}</Link>)}</p>
      <div className="mt-5">
        {term.length < 2 ? (
          <p className="text-sm text-muted">{tr("Type at least 2 characters.")}</p>
        ) : loading ? (
          <Spinner label={tr("Searching buses")} className="py-10" />
        ) : error ? (
          <Alert kind="error">{error}</Alert>
        ) : !data?.buses.length ? (
          <EmptyState icon={<Bus className="size-6" />} title={tr("No buses found")}>{tr("Check the fleet number or try a city name.")}</EmptyState>
        ) : (
          <ul className="card divide-y divide-line">
            {data.buses.map((b) => (
              <li key={b.id}>
                <Link to={`/buses/${b.id}/running`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-canvas">
                  <span>
                    <span className="mr-2 rounded bg-navy-50 px-1.5 py-0.5 text-xs font-bold text-navy-900">{b.fleetNo}</span>
                    <span className="font-medium">{b.from} → {b.to}</span> <span className="text-sm text-muted">{tr("· departs {0}", b.departureTime)}</span>
                    <span className="block text-xs text-muted">{b.name}</span>
                  </span>
                  <span className="text-sm font-semibold text-royal-700">{tr("Track →")}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
