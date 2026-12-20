import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { AlertTriangle, ChevronDown, ChevronUp, Clock, Gauge, MapPin, RefreshCw, Satellite, Share2, Timer, Train } from "lucide-react";
import { formatLeft, useNow } from "@/components/booking/TatkalCountdown";
import { sectionMotion, type SectionPhase } from "@shared";
import { Badge, Button, Spinner } from "@/components/common/ui";
import { TrackingMap, type MapMarker } from "@/components/tracking/TrackingMap";
import { DayStrip } from "@/components/tracking/DayStrip";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { publicUrl } from "@/native/platform";
import {
  createTrackingSocket,
  formatTimeIST,
  relativeAge,
  todayDateInput,
  trackingApi,
  type TrainLiveStatus,
  type TrainSearchSuggestion,
} from "@/services/tracking";

const REFRESH_SEC = 20;

/**
 * Where the train is right now, moved on every second between server updates: along the current section by the
 * clock (timetable), or onward from the last GPS fix at the train's GPS speed (for up to 90 s, never past the
 * next station). The server's next update always corrects it.
 */
function useLivePosition(status: TrainLiveStatus | null, now: number) {
  return useMemo(() => {
    if (!status || status.estimatedLatitude === null || status.estimatedLongitude === null) return null;
    const stops = status.stops;
    const ci = stops.findIndex((x) => x.status === "CURRENT");
    const serverNext = status.nextStation ? stops.findIndex((x) => x.code === status.nextStation!.code) : -1;
    const base = {
      lat: status.estimatedLatitude,
      lng: status.estimatedLongitude,
      km: status.distanceCoveredKm,
      speed: status.speedKmh ?? null,
      halted: status.speedKmh === 0,
      departsAt: null as number | null,
      phase: null as SectionPhase | null,
      ghat: false,
      fromIndex: ci,
      nextIndex: serverNext >= 0 ? serverNext : ci >= 0 && ci + 1 < stops.length ? ci + 1 : -1,
    };
    const between = (i: number, km: number) => {
      const a = stops[i]!;
      const z = stops[i + 1]!;
      const span = z.distanceKm - a.distanceKm;
      const f = span > 0 ? Math.min(1, Math.max(0, (km - a.distanceKm) / span)) : 0;
      return { lat: a.lat! + (z.lat! - a.lat!) * f, lng: a.lng! + (z.lng! - a.lng!) * f };
    };
    const hasCoords = (i: number) => stops[i]?.lat !== null && stops[i]?.lat !== undefined && stops[i]?.lng !== null && stops[i]?.lng !== undefined;

    // Live GPS: carry on from the last fix at the train's GPS speed (up to 90 s, never past the next station).
    // Every new fix arrives over the live connection and replaces this straight away, speed included.
    if (status.positionType === "GPS") {
      if (!status.gps || !status.speedKmh || status.distanceCoveredKm === null || ci < 0 || base.nextIndex !== ci + 1 || !hasCoords(ci) || !hasCoords(ci + 1)) return base;
      const secs = Math.min(90, Math.max(0, (now - status.gps.updatedAt) / 1000));
      const km = Math.min(stops[ci + 1]!.distanceKm, status.distanceCoveredKm + (status.speedKmh * secs) / 3600);
      const p0 = between(ci, status.distanceCoveredKm);
      const p1 = between(ci, km);
      return { ...base, lat: base.lat + p1.lat - p0.lat, lng: base.lng + p1.lng - p0.lng, km };
    }

    // Timetable: work out where the train is from the expected times of every stop, each second. The train leaves
    // a halt at its expected departure and the speed changes the moment it enters a new section, without waiting
    // for the server.
    if (status.status === "NOT_STARTED" || status.status === "COMPLETED" || status.status === "CANCELLED" || ci < 0) return base;
    const arrOf = (i: number) => stops[i]!.actualArrival ?? stops[i]!.expectedArrival ?? stops[i]!.scheduledArrival;
    const depOf = (i: number) => stops[i]!.actualDeparture ?? stops[i]!.expectedDeparture ?? stops[i]!.scheduledDeparture;
    for (let i = ci; i < stops.length; i++) {
      const dep = depOf(i);
      if (dep === null) return i === ci ? base : { ...base, lat: stops[i]!.lat ?? base.lat, lng: stops[i]!.lng ?? base.lng, km: stops[i]!.distanceKm, speed: 0, halted: true, fromIndex: i, nextIndex: -1 };
      if (now < dep) {
        // Halted at stop i until its departure.
        if (i === ci && status.positionType !== "STATION_ESTIMATE") return base;
        if (!hasCoords(i)) return base;
        return { ...base, lat: stops[i]!.lat!, lng: stops[i]!.lng!, km: stops[i]!.distanceKm, speed: 0, halted: true, departsAt: dep, fromIndex: i, nextIndex: i + 1 < stops.length ? i + 1 : -1 };
      }
      if (i + 1 >= stops.length) return base;
      const arr = arrOf(i + 1);
      if (arr === null || arr <= dep) return base;
      if (now < arr) {
        if (!hasCoords(i) || !hasCoords(i + 1)) return base;
        const span = stops[i + 1]!.distanceKm - stops[i]!.distanceKm;
        const m = sectionMotion(span, arr - dep, now - dep);
        const km = stops[i]!.distanceKm + m.km;
        return { ...base, ...between(i, km), km, speed: m.speedKmh, halted: false, departsAt: null, phase: m.phase, ghat: m.ghat, fromIndex: i, nextIndex: i + 1 };
      }
    }
    return base;
  }, [status, now]);
}

export function TrainTrackingSearchPage() {
  useDocumentTitle("Track Train — Search");
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [date, setDate] = useState(todayDateInput());
  const [results, setResults] = useState<TrainSearchSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await trackingApi.searchTrains(query);
        if (active) setResults(res.results);
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : "Could not search trains.");
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="container-page py-8">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-navy-900">Live Train Tracking</h1>
            <p className="text-sm text-muted">Search by train number, name, or station code/city</p>
          </div>
          <Link to="/tracking" className="text-sm font-medium text-navy-900 hover:underline">
            ← Tracking hub
          </Link>
        </div>

        <div className="grid gap-3 rounded-2xl border border-line bg-white p-4 shadow-sm sm:grid-cols-[1fr_11rem]">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search train number, name, or station (e.g. 12007, SBC, Shatabdi)"
            className="rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-navy-900"
          />
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-navy-900"
          />
        </div>

        {error && (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>
        )}

        <div className="mt-5 space-y-2.5">
          {loading && <Spinner label="Searching trains..." className="py-10" />}
          {!loading && results.length === 0 && (
            <div className="rounded-xl border border-line bg-white p-8 text-center text-sm text-muted">
              No matching trains found. Try searching for <strong>12007</strong>, <strong>16515</strong>, or <strong>12951</strong>.
            </div>
          )}
          {!loading &&
            results.map((t) => (
              <button
                key={`${t.trainNumber}-${t.trainId}`}
                type="button"
                onClick={() => navigate(`/tracking/trains/${encodeURIComponent(t.trainNumber)}/${date}`)}
                className="flex w-full items-center justify-between gap-4 rounded-xl border border-line bg-white p-4 text-left shadow-sm transition hover:border-navy-900"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-navy-900 px-2 py-0.5 text-xs font-bold text-white">{t.trainNumber}</span>
                    <span className="truncate font-semibold text-navy-900">{t.trainName}</span>
                    <Badge tone={t.dataMode === "LIVE" ? "green" : "amber"}>{t.dataMode}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted">
                    {t.sourceName} ({t.sourceCode}) → {t.destinationName} ({t.destinationCode}) · Dep {t.scheduledDeparture}
                  </p>
                </div>
                <span className="shrink-0 text-xs font-semibold text-navy-900">Track →</span>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

export function TrainTrackingDetailPage() {
  const { trainNumber = "", journeyDate = todayDateInput() } = useParams();
  const navigate = useNavigate();
  useDocumentTitle(`Train ${trainNumber} Live Status`);
  const [status, setStatus] = useState<TrainLiveStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(REFRESH_SEC);
  const [expandedStop, setExpandedStop] = useState<string | null>(null);
  const now = useNow(1000);
  const timelineRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await trackingApi.getTrainStatus(trainNumber, journeyDate);
      setStatus(data);
      setCountdown(REFRESH_SEC);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load train status.");
    } finally {
      setLoading(false);
    }
  }, [trainNumber, journeyDate]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    const id = setInterval(() => {
      setCountdown((c) => {
        if (c <= 1) {
          void load();
          return REFRESH_SEC;
        }
        return c - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [load]);

  // Socket.IO live updates
  useEffect(() => {
    let active = true;
    let cleanup = () => {};
    void createTrackingSocket().then((socket) => {
      if (!active) {
        socket.disconnect();
        return;
      }
      socket.emit("tracking:subscribe", { type: "train", trainNumber, journeyDate });
      socket.on("train:status", (next: TrainLiveStatus) => {
        if (next.trainNumber === trainNumber && (!next.journeyDate || next.journeyDate === journeyDate)) setStatus(next);
      });
      cleanup = () => {
        socket.emit("tracking:unsubscribe", { type: "train", trainNumber, journeyDate });
        socket.disconnect();
      };
    });
    return () => {
      active = false;
      cleanup();
    };
  }, [trainNumber, journeyDate]);

  const livePos = useLivePosition(status, now);

  // Bring the train's current stop into view in the timeline once loaded.
  const currentCode = status?.stops.find((x) => x.status === "CURRENT")?.code;
  useEffect(() => {
    if (!currentCode || !timelineRef.current) return;
    const el = timelineRef.current.querySelector<HTMLElement>(`[data-stop="${currentCode}"]`);
    if (el) timelineRef.current.scrollTo({ top: Math.max(0, el.offsetTop - 60), behavior: "smooth" });
  }, [currentCode]);

  const markers = useMemo<MapMarker[]>(() => {
    if (!status) return [];
    const list: MapMarker[] = [];
    status.stops.forEach((s, idx) => {
      if (s.lat === null || s.lng === null) return;
      const isFirst = idx === 0;
      const isLast = idx === status.stops.length - 1;
      list.push({
        id: s.code,
        lat: s.lat,
        lng: s.lng,
        label: `${s.name} (${s.code})`,
        sublabel: `Scheduled Arr: ${formatTimeIST(s.scheduledArrival)} · Dep: ${formatTimeIST(s.scheduledDeparture)}`,
        kind: isFirst ? "source" : isLast ? "destination" : "stop",
      });
    });
    if (livePos) {
      list.push({
        id: "train-current",
        lat: livePos.lat,
        lng: livePos.lng,
        badge: livePos.halted ? "Halted" : livePos.speed ? `${livePos.speed} km/h` : undefined,
        pulse: status.positionType === "GPS",
        label: `${status.trainNumber} ${status.trainName}`,
        sublabel:
          status.positionType === "GPS"
            ? "Live GPS position"
            : status.positionType === "SECTION_ESTIMATE"
            ? `Estimated on section: ${status.currentSection ?? ""}`
            : `Estimated near ${status.currentStationName ?? status.currentStationCode ?? ""}`,
        kind: "train",
      });
    }
    return list;
  }, [status, livePos]);

  const sharePage = async () => {
    const url = publicUrl(window.location.pathname + window.location.search);
    if (navigator.share) {
      await navigator.share({ title: `Train ${trainNumber} Live Status`, url }).catch(() => {});
    } else {
      await navigator.clipboard.writeText(url).catch(() => {});
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  if (loading) return <Spinner label="Loading train running status..." className="py-24" />;

  if (error || !status) {
    return (
      <div className="container-page py-12">
        <div className="mx-auto max-w-xl rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
          <AlertTriangle className="mx-auto size-8 text-red-600" />
          <h2 className="mt-2 text-lg font-semibold text-red-900">Unable to load train status</h2>
          <p className="mt-1 text-sm text-red-700">{error || "No data returned."}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button onClick={() => void load()}>Retry</Button>
            <Link to="/tracking/trains"><Button variant="outline">Back to search</Button></Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container-page py-6 lg:py-8">
      {/* Header Card */}
      <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded bg-navy-900 px-2.5 py-1 text-xs font-bold text-white">
                <Train className="size-3.5" /> {status.trainNumber}
              </span>
              <Badge tone={status.dataMode === "LIVE" ? "green" : status.dataMode === "SCHEDULE" ? "amber" : "neutral"}>
                {status.dataMode}
              </Badge>
              <Badge tone={status.status === "ON_TIME" || status.status === "COMPLETED" ? "green" : status.status === "RUNNING_LATE" ? "red" : "blue"}>
                {status.status.replace(/_/g, " ")}
              </Badge>
            </div>
            <h1 className="mt-2 text-2xl font-bold text-navy-900">{status.trainName}</h1>
            <p className="text-sm text-muted">
              {status.source.name} ({status.source.code}) → {status.destination.name} ({status.destination.code}) · Journey Date: {status.journeyDate}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw className="mr-1.5 size-3.5" /> Refresh ({countdown}s)
            </Button>
            <Button variant="outline" size="sm" onClick={() => void sharePage()}>
              <Share2 className="mr-1.5 size-3.5" /> {copied ? "Copied!" : "Share"}
            </Button>
          </div>
        </div>

        <div className="mt-4">
          <DayStrip value={journeyDate} onPick={(d) => navigate(`/tracking/trains/${encodeURIComponent(trainNumber)}/${d}`)} />
        </div>

        {status.providerMessage && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <span>{status.providerMessage}</span>
          </div>
        )}

        {(status.delayMinutes ?? 0) > 0 && <DelayBanner status={status} />}

        {/* Live strip: speed, next station countdown, position source */}
        <LiveStrip status={status} now={now} km={livePos?.km ?? status.distanceCoveredKm} live={livePos} />

        {/* Stats Row */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatBox label="Current Location" value={status.currentStationName || "—"} sub={status.currentSection || status.positionType.replace(/_/g, " ")} />
          <StatBox label="Delay" value={status.delayMinutes !== null ? (status.delayMinutes > 0 ? `+${status.delayMinutes} min` : "On time") : "—"} sub={status.delayReason?.label ?? `Updated ${relativeAge(status.lastUpdatedAt)}`} tone={(status.delayMinutes ?? 0) > 0 ? "late" : "ok"} />
          <StatBox label="Distance" value={livePos?.km !== null && livePos?.km !== undefined && status.totalDistanceKm !== null ? `${Math.round(livePos.km)} / ${status.totalDistanceKm} km` : "—"} sub={livePos?.km !== null && livePos?.km !== undefined && status.totalDistanceKm !== null ? `${Math.max(0, Math.round(status.totalDistanceKm - livePos.km))} km left` : ""} />
          <StatBox label="Expected Arrival" value={formatTimeIST(status.expectedArrival)} sub={`Scheduled ${formatTimeIST(status.scheduledArrival)}`} />
        </div>

        {/* Progress Bar */}
        <div className="mt-4">
          <div className="flex justify-between text-xs text-muted">
            <span>Progress: {livePos?.km !== null && livePos?.km !== undefined && status.totalDistanceKm ? Math.min(100, Math.round((livePos.km / status.totalDistanceKm) * 100)) : status.progressPercent}%</span>
            <span>{status.stationsCompleted}/{status.totalStations} stations</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-canvas">
            <div className="h-full rounded-full bg-gradient-to-r from-navy-900 to-amber-500 transition-all duration-1000" style={{ width: `${livePos?.km !== null && livePos?.km !== undefined && status.totalDistanceKm ? Math.min(100, (livePos.km / status.totalDistanceKm) * 100) : status.progressPercent}%` }} />
          </div>
        </div>
      </div>

      {/* Map + Timeline */}
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <TrackingMap
          polyline={status.routePolyline}
          markers={markers}
          dataMode={status.dataMode}
          focusPoint={livePos ? [livePos.lat, livePos.lng] : null}
          estimatedLabel={
            status.positionType === "GPS"
              ? `Live GPS${status.gps?.accuracyM ? ` · ±${status.gps.accuracyM} m` : ""}`
              : status.positionType === "SECTION_ESTIMATE"
              ? "Estimated from timetable"
              : status.positionType === "STATION_ESTIMATE"
              ? "Estimated station position"
              : null
          }
          heightClass="h-[460px]"
        />

        <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="font-semibold text-navy-900">Route Timeline</h2>
            <span className="flex items-center gap-1 text-xs text-muted">
              <Clock className="size-3.5" /> IST
            </span>
          </div>
          <div ref={timelineRef} className="relative max-h-[410px] overflow-y-auto pr-1">
            {status.stops.map((s, idx) => {
              const isExpanded = expandedStop === s.code;
              const isFirst = idx === 0;
              const isLast = idx === status.stops.length - 1;
              const liveCurrent = livePos && livePos.fromIndex >= 0 ? idx === livePos.fromIndex : s.status === "CURRENT";
              const dotClass =
                liveCurrent
                  ? "bg-amber-500 ring-4 ring-amber-100"
                  : s.status === "COMPLETED" || (livePos && livePos.fromIndex > idx)
                  ? "bg-emerald-600"
                  : "bg-slate-300";
              return (
                <div key={s.code} data-stop={s.code}>
                <div className="flex gap-3">
                  {/* Timeline rail: never clipped by overflow container */}
                  <div className="flex w-5 shrink-0 flex-col items-center">
                    <span className={`w-0.5 h-1.5 ${isFirst ? "bg-transparent" : "bg-line"}`} />
                    <span className={`size-3 shrink-0 rounded-full ${dotClass}`} />
                    <span className={`w-0.5 flex-1 ${isLast ? "bg-transparent" : "bg-line"}`} />
                  </div>
                  <div className={`min-w-0 flex-1 ${isLast ? "pb-1" : "pb-4"}`}>
                    <button
                      type="button"
                      onClick={() => setExpandedStop(isExpanded ? null : s.code)}
                      className="flex w-full items-start justify-between gap-2 text-left"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold leading-5 text-navy-900">
                          {s.name} <span className="text-xs font-normal text-muted">({s.code})</span>
                        </p>
                        <p className="text-xs text-muted">
                          Day {s.day} · {s.distanceKm} km
                          {s.haltMinutes ? ` · ${s.haltMinutes}m halt` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 text-right">
                        <div className="text-xs leading-5">
                          <p className={`font-medium tabular-nums ${s.delayMinutes > 0 ? "text-red-700" : "text-navy-900"}`}>
                            {formatTimeIST(s.actualArrival ?? s.expectedArrival ?? s.scheduledArrival ?? s.expectedDeparture ?? s.scheduledDeparture)}
                          </p>
                          {s.delayMinutes > 0 && (
                            <p className="text-[11px] text-muted">
                              <span className="line-through">{formatTimeIST(s.scheduledArrival ?? s.scheduledDeparture)}</span> <span className="font-semibold text-red-600">+{s.delayMinutes}m</span>
                            </p>
                          )}
                        </div>
                        {isExpanded ? <ChevronUp className="size-4 text-muted" /> : <ChevronDown className="size-4 text-muted" />}
                      </div>
                    </button>
                    {isExpanded && (
                      <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-canvas p-2.5 text-xs text-muted">
                        <div>Sch Arr: <strong className="text-navy-900">{formatTimeIST(s.scheduledArrival)}</strong></div>
                        <div>Act/Exp Arr: <strong className="text-navy-900">{formatTimeIST(s.actualArrival ?? s.expectedArrival ?? null)}</strong></div>
                        <div>Sch Dep: <strong className="text-navy-900">{formatTimeIST(s.scheduledDeparture)}</strong></div>
                        <div>Act/Exp Dep: <strong className="text-navy-900">{formatTimeIST(s.actualDeparture ?? s.expectedDeparture ?? null)}</strong></div>
                      </div>
                    )}
                  </div>
                </div>
                {livePos && !livePos.halted && livePos.fromIndex === idx && livePos.nextIndex === idx + 1 && (
                  <BetweenRow next={status.stops[idx + 1]!} km={livePos.km} from={s} speed={livePos.speed} />
                )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {status.delayUpdates && status.delayUpdates.length > 0 && (
        <div className="mt-6 rounded-2xl border border-line bg-white p-5 shadow-sm">
          <h2 className="font-semibold text-navy-900">Delay updates</h2>
          <ol className="mt-3 space-y-3">
            {status.delayUpdates.map((u, i) => (
              <li key={u.at + "-" + i} className="flex gap-3 text-sm">
                <span className={`mt-1.5 size-2.5 shrink-0 rounded-full ${u.delayMinutes > 0 ? "bg-red-500" : "bg-emerald-500"} ${i === 0 ? "ring-4 ring-red-100" : ""}`} />
                <div>
                  <p className="font-semibold text-navy-900">
                    {u.delayMinutes > 0 ? `Running ${u.delayMinutes} min late` : "Back on time"}
                    {u.reasonLabel ? <span className="font-normal text-muted"> · {u.reasonLabel}</span> : null}
                  </p>
                  <p className="text-xs text-muted">
                    {formatTimeIST(u.at)}{u.fromName ? ` · from ${u.fromName}` : ""}{u.note ? ` · ${u.note}` : ""}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

/** Why the train is late, shown prominently while it is. */
function DelayBanner({ status }: { status: TrainLiveStatus }) {
  const r = status.delayReason;
  return (
    <div className="mt-4 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-3.5" role="status">
      <span className="relative mt-1 flex size-3 shrink-0">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-400 opacity-60 motion-reduce:animate-none" />
        <span className="relative inline-flex size-3 rounded-full bg-red-600" />
      </span>
      <div className="text-sm">
        <p className="font-bold text-red-900">
          Running {status.delayMinutes} min late{r?.label ? ` · ${r.label}` : ""}
        </p>
        <p className="text-xs text-red-800">
          {r?.label
            ? `${r.fromName ? `From ${r.fromName}. ` : ""}${r.note ? `${r.note}. ` : ""}${r.reportedAt ? `Reported by Surya operations at ${formatTimeIST(r.reportedAt)}.` : ""}`
            : status.positionType === "GPS"
              ? "Delay measured from the train's live GPS. Surya operations have not recorded a reason yet."
              : "Surya operations have not recorded a reason yet."}
          {" "}Times below include the delay.
        </p>
      </div>
    </div>
  );
}

/** Speed, next station countdown and where the position comes from, ticking every second. */
function LiveStrip({ status, now, km, live }: { status: TrainLiveStatus; now: number; km: number | null; live: ReturnType<typeof useLivePosition> }) {
  const nx = live && live.nextIndex >= 0 ? status.stops[live.nextIndex] : undefined;
  const next = nx ? { code: nx.code, name: nx.name, eta: nx.actualArrival ?? nx.expectedArrival ?? nx.scheduledArrival, kmAway: 0 } : status.nextStation;
  const etaLeft = next?.eta ? next.eta - now : null;
  const nextStop = next ? status.stops.find((x) => x.code === next.code) : undefined;
  const kmAway = nextStop && km !== null ? Math.max(0, Math.round((nextStop.distanceKm - km) * 10) / 10) : next?.kmAway ?? null;
  const speed = live ? live.speed : status.speedKmh;
  const halted = live ? live.halted : speed === 0;
  const gpsAge = status.gps ? Math.max(0, Math.round((now - status.gps.updatedAt) / 1000)) : null;
  if (status.status === "NOT_STARTED" || status.status === "COMPLETED" || status.status === "CANCELLED" || status.status === "DATA_UNAVAILABLE") {
    return (
      <div className="mt-4 rounded-xl border border-line bg-canvas/60 p-3 text-sm text-navy-900">
        {status.status === "NOT_STARTED" && status.expectedDeparture ? (
          <span className="flex items-center gap-2"><Timer className="size-4 text-amber-600" /> Departs {status.source.name} in <b className="tabular-nums">{formatLeft(status.expectedDeparture - now)}</b> ({formatTimeIST(status.expectedDeparture)})</span>
        ) : status.status === "COMPLETED" ? (
          <span>Reached {status.destination.name} at {formatTimeIST(status.expectedArrival)}.</span>
        ) : status.status === "CANCELLED" ? (
          <span>This run is cancelled.</span>
        ) : (
          <span>Live data is not available for this train.</span>
        )}
      </div>
    );
  }
  return (
    <div className="mt-4 grid gap-3 sm:grid-cols-3">
      <div className="flex items-center gap-3 rounded-xl bg-navy-900 p-3 text-white">
        <Gauge className="size-8 shrink-0 text-amber-400" />
        <div>
          <p className="text-[11px] uppercase tracking-wide text-white/70">{status.speedSource === "GPS" ? "Live speed" : "Estimated speed (timetable)"}</p>
          <p className="text-2xl font-bold tabular-nums leading-tight">{halted ? "Halted" : speed !== null && speed !== undefined ? `${speed} km/h` : "—"}</p>
          {!halted && live?.phase && (
            <p className="text-[11px] text-white/80">
              {live.phase === "ACCELERATING" ? "▲ Picking up speed" : live.phase === "BRAKING" ? `▼ Slowing for ${nx?.name ?? "the next stop"}` : live.ghat ? "Ghat section · slow running" : "Cruising"}
            </p>
          )}
          {halted && (
            <p className="text-[11px] text-white/70">
              {status.currentStationName ? `at ${status.currentStationName}` : ""}
              {live?.departsAt ? <> · departs in <b className="tabular-nums text-white">{formatLeft(live.departsAt - now)}</b></> : null}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-3 rounded-xl border border-line bg-white p-3">
        <MapPin className="size-7 shrink-0 text-royal-600" />
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide text-muted">Next station</p>
          <p className="truncate font-bold text-navy-900">{next ? `${next.name} (${next.code})` : "—"}</p>
          {next && (
            <p className="text-xs text-muted">
              {etaLeft !== null && etaLeft > 0 ? <>in <b className="tabular-nums text-navy-900">{formatLeft(etaLeft)}</b> · </> : etaLeft !== null ? <>arriving now · </> : null}
              {kmAway !== null ? `${kmAway} km` : ""}{next.eta ? ` · ${formatTimeIST(next.eta)}` : ""}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-3 rounded-xl border border-line bg-white p-3">
        <Satellite className={`size-7 shrink-0 ${status.positionType === "GPS" ? "text-emerald-600" : "text-amber-500"}`} />
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide text-muted">Position</p>
          <p className="font-bold text-navy-900">{status.positionType === "GPS" ? "Live GPS from the train" : "Estimated from timetable"}</p>
          <p className="text-xs text-muted">
            {status.positionType === "GPS" && gpsAge !== null ? `Updated ${gpsAge}s ago${status.gps?.accuracyM ? ` · ±${status.gps.accuracyM} m` : ""}` : "Using the timetable and reported delays"}
          </p>
        </div>
      </div>
    </div>
  );
}

/** The moving train between two stops in the timeline. */
function BetweenRow({ next, km, from, speed }: { next: { distanceKm: number; name: string }; km: number | null; from: { distanceKm: number; name: string }; speed: number | null }) {
  const span = Math.max(0.1, next.distanceKm - from.distanceKm);
  const f = km !== null ? Math.min(1, Math.max(0, (km - from.distanceKm) / span)) : 0;
  return (
    <div className="flex gap-3">
      <div className="flex w-5 shrink-0 justify-center"><span className="w-0.5 bg-amber-400" /></div>
      <div className="mb-4 flex-1 rounded-lg border border-amber-200 bg-amber-50 p-2.5">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
          <Train className="size-3.5" /> On the way to {next.name}
          {speed ? <span className="font-normal">· {speed} km/h</span> : null}
        </p>
        <div className="relative mt-2 h-1.5 rounded-full bg-amber-200">
          <div className="absolute inset-y-0 left-0 rounded-full bg-amber-500 transition-all duration-1000" style={{ width: `${f * 100}%` }} />
          <span className="absolute -top-1.5 grid size-4 -translate-x-1/2 place-items-center rounded-full bg-navy-900 text-[9px] transition-all duration-1000" style={{ left: `${f * 100}%` }} aria-hidden>🚆</span>
        </div>
        <p className="mt-1.5 text-[11px] text-amber-900">{Math.round((1 - f) * span * 10) / 10} km to go of {Math.round(span * 10) / 10} km</p>
      </div>
    </div>
  );
}

function StatBox({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "late" | "ok" }) {
  return (
    <div className={`rounded-xl border p-3 ${tone === "late" ? "border-red-200 bg-red-50/60" : "border-line bg-canvas/60"}`}>
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-0.5 truncate text-sm font-bold ${tone === "late" ? "text-red-700" : tone === "ok" ? "text-emerald-700" : "text-navy-900"}`}>{value}</p>
      {sub && <p className="truncate text-[11px] text-muted">{sub}</p>}
    </div>
  );
}
