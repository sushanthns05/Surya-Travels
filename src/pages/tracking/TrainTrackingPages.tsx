import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { AlertTriangle, ChevronDown, ChevronUp, Clock, RefreshCw, Share2, Train } from "lucide-react";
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

const REFRESH_SEC = 45;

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
        if (next.trainNumber === trainNumber) setStatus(next);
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
    if (status.estimatedLatitude !== null && status.estimatedLongitude !== null) {
      list.push({
        id: "train-current",
        lat: status.estimatedLatitude,
        lng: status.estimatedLongitude,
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
  }, [status]);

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

        {/* Stats Row */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatBox label="Current Location" value={status.currentStationName || "—"} sub={status.currentSection || status.positionType.replace(/_/g, " ")} />
          <StatBox label="Delay" value={status.delayMinutes !== null ? (status.delayMinutes > 0 ? `+${status.delayMinutes} min` : "On time") : "—"} sub={`Updated ${relativeAge(status.lastUpdatedAt)}`} />
          <StatBox label="Distance" value={status.distanceCoveredKm !== null && status.totalDistanceKm !== null ? `${status.distanceCoveredKm} / ${status.totalDistanceKm} km` : "—"} sub={status.distanceRemainingKm !== null ? `${status.distanceRemainingKm} km left` : ""} />
          <StatBox label="Expected Arrival" value={formatTimeIST(status.expectedArrival)} sub={`Scheduled ${formatTimeIST(status.scheduledArrival)}`} />
        </div>

        {/* Progress Bar */}
        <div className="mt-4">
          <div className="flex justify-between text-xs text-muted">
            <span>Progress: {status.progressPercent}%</span>
            <span>{status.stationsCompleted}/{status.totalStations} stations</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-canvas">
            <div className="h-full rounded-full bg-navy-900 transition-all duration-500" style={{ width: `${status.progressPercent}%` }} />
          </div>
        </div>
      </div>

      {/* Map + Timeline */}
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <TrackingMap
          polyline={status.routePolyline}
          markers={markers}
          dataMode={status.dataMode}
          focusPoint={
            status.estimatedLatitude !== null && status.estimatedLongitude !== null
              ? [status.estimatedLatitude, status.estimatedLongitude]
              : null
          }
          estimatedLabel={
            status.positionType === "GPS"
              ? "Live GPS"
              : status.positionType === "SECTION_ESTIMATE"
              ? "Estimated section position"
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
          <div className="max-h-[410px] overflow-y-auto pr-1">
            {status.stops.map((s, idx) => {
              const isExpanded = expandedStop === s.code;
              const isFirst = idx === 0;
              const isLast = idx === status.stops.length - 1;
              const dotClass =
                s.status === "CURRENT"
                  ? "bg-amber-500 ring-4 ring-amber-100"
                  : s.status === "COMPLETED"
                  ? "bg-emerald-600"
                  : "bg-slate-300";
              return (
                <div key={s.code} className="flex gap-3">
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
                          <p className="font-medium tabular-nums text-navy-900">
                            {formatTimeIST(s.actualArrival ?? s.scheduledArrival ?? s.scheduledDeparture)}
                          </p>
                          {s.delayMinutes > 0 && <p className="text-red-600">+{s.delayMinutes}m</p>}
                        </div>
                        {isExpanded ? <ChevronUp className="size-4 text-muted" /> : <ChevronDown className="size-4 text-muted" />}
                      </div>
                    </button>
                    {isExpanded && (
                      <div className="mt-2 grid grid-cols-2 gap-2 rounded-lg bg-canvas p-2.5 text-xs text-muted">
                        <div>Sch Arr: <strong className="text-navy-900">{formatTimeIST(s.scheduledArrival)}</strong></div>
                        <div>Act/Exp Arr: <strong className="text-navy-900">{formatTimeIST(s.actualArrival)}</strong></div>
                        <div>Sch Dep: <strong className="text-navy-900">{formatTimeIST(s.scheduledDeparture)}</strong></div>
                        <div>Act/Exp Dep: <strong className="text-navy-900">{formatTimeIST(s.actualDeparture)}</strong></div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function StatBox({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-line bg-canvas/60 p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 truncate text-sm font-bold text-navy-900">{value}</p>
      {sub && <p className="truncate text-[11px] text-muted">{sub}</p>}
    </div>
  );
}
