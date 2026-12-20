import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { AlertTriangle, Bus, Copy, RefreshCw, Share2 } from "lucide-react";
import { Badge, Button, Spinner } from "@/components/common/ui";
import { TrackingMap, type MapMarker } from "@/components/tracking/TrackingMap";
import { DayStrip } from "@/components/tracking/DayStrip";
import { TimeCell } from "@/components/tracking/TimeCell";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { publicUrl } from "@/native/platform";
import {
  createTrackingSocket,
  formatTimeIST,
  relativeAge,
  todayDateInput,
  trackingApi,
  type BusLiveLocation,
  type BusSearchResult,
} from "@/services/tracking";

function freshnessTone(f: BusLiveLocation["freshness"]): "green" | "amber" | "red" | "neutral" {
  if (f === "FRESH") return "green";
  if (f === "DELAYED") return "amber";
  if (f === "STALE") return "red";
  return "neutral";
}

export function BusTrackingSearchPage() {
  useDocumentTitle("Track Bus — Search");
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const [results, setResults] = useState<BusSearchResult[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await trackingApi.searchBuses(query);
        if (active) setResults(res.results);
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [query]);

  return (
    <div className="container-page py-8">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-navy-900">Live Bus Tracking</h1>
            <p className="text-sm text-muted">Search by bus number, operator, city, or booking reference</p>
          </div>
          <Link to="/tracking" className="text-sm font-medium text-navy-900 hover:underline">← Tracking hub</Link>
        </div>

        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g. KA-01, Bengaluru, Mysuru, or booking reference"
          className="w-full rounded-xl border border-line bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-emerald-600"
        />

        <div className="mt-5 space-y-2.5">
          {loading && <Spinner label="Searching buses..." className="py-10" />}
          {!loading && results.length === 0 && (
            <div className="rounded-xl border border-line bg-white p-8 text-center text-sm text-muted">No buses matched your search.</div>
          )}
          {!loading &&
            results.map((b) => (
              <button
                key={b.busId}
                type="button"
                onClick={() => navigate(`/tracking/buses/${encodeURIComponent(b.busId)}/${todayDateInput()}`)}
                className="flex w-full items-center justify-between gap-4 rounded-xl border border-line bg-white p-4 text-left shadow-sm transition hover:border-emerald-600"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-emerald-700 px-2 py-0.5 text-xs font-bold text-white">{b.fleetNo}</span>
                    <span className="font-semibold text-navy-900">{b.name}</span>
                    <Badge tone={b.dataMode === "LIVE" ? "green" : b.dataMode === "SCHEDULE" ? "amber" : "neutral"}>{b.dataMode}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-muted">{b.operatorName} · {b.routeLabel} · Dep {b.departureTime}</p>
                </div>
                <span className="shrink-0 text-xs font-semibold text-emerald-700">Track →</span>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

export function BusTrackingDetailPage({ shareMode = false }: { shareMode?: boolean }) {
  const { busId = "", tripId = todayDateInput(), shareToken = "" } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  useDocumentTitle(shareMode ? "Shared Live Bus Journey" : `Bus ${busId} Live Tracking`);
  const [loc, setLoc] = useState<BusLiveLocation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);

  // A refresh that fails keeps the last good location on screen and tries again; only a failed first load shows
  // the error card.
  const [reconnecting, setReconnecting] = useState(false);
  const inFlight = useRef(false);
  const hasLoc = useRef(false);
  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const data = shareMode
        ? await trackingApi.resolveShareLink(shareToken)
        : await trackingApi.getBusLocation(busId, tripId);
      setLoc(data);
      hasLoc.current = true;
      setError(null);
      setReconnecting(false);
    } catch (e) {
      if (hasLoc.current) setReconnecting(true);
      else setError(e instanceof Error ? e.message : "Could not load bus location.");
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [busId, tripId, shareMode, shareToken]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    hasLoc.current = false;
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => clearInterval(id);
  }, [load]);

  // Real-time Socket.IO subscription
  useEffect(() => {
    let active = true;
    let cleanup = () => {};
    void createTrackingSocket().then((socket) => {
      if (!active) {
        socket.disconnect();
        return;
      }
      const sub = shareMode ? { type: "share", shareToken } : { type: "bus", busId, tripId };
      socket.emit("tracking:subscribe", sub);
      socket.on("bus:location", (next: BusLiveLocation) => setLoc(next));
      cleanup = () => {
        socket.emit("tracking:unsubscribe", sub);
        socket.disconnect();
      };
    });
    return () => {
      active = false;
      cleanup();
    };
  }, [busId, tripId, shareMode, shareToken]);

  const markers = useMemo<MapMarker[]>(() => {
    if (!loc) return [];
    const list: MapMarker[] = loc.stops.map((s, idx) => ({
      id: s.id,
      lat: s.lat,
      lng: s.lng,
      label: s.name,
      sublabel: s.eta ? `ETA: ${formatTimeIST(s.eta)}` : s.kind,
      kind: idx === 0 ? "source" : idx === loc.stops.length - 1 ? "destination" : "stop",
    }));
    if (loc.latitude !== null && loc.longitude !== null) {
      const kind = loc.freshness === "OFFLINE" ? "bus-offline" : loc.freshness === "STALE" ? "bus-stale" : "bus";
      list.push({
        id: loc.busId,
        lat: loc.latitude,
        lng: loc.longitude,
        label: `${loc.fleetNo} (${loc.trackingStatus})`,
        sublabel: `Speed: ${loc.speedKmh ?? "—"} km/h · Updated ${relativeAge(loc.lastUpdatedAt)}`,
        kind,
      });
    }
    return list;
  }, [loc]);

  const handleCreateShare = async () => {
    if (!loc) return;
    setShareBusy(true);
    try {
      const res = await trackingApi.createShareLink(loc.busId, loc.tripId, 24);
      const url = publicUrl(res.path);
      setShareUrl(url);
      await navigator.clipboard.writeText(url).catch(() => {});
    } catch (e) {
      alert(e instanceof Error ? e.message : "Could not create share link.");
    } finally {
      setShareBusy(false);
    }
  };

  if (loading) return <Spinner label="Loading live bus location..." className="py-24" />;

  if (error || !loc) {
    return (
      <div className="container-page py-12">
        <div className="mx-auto max-w-xl rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
          <AlertTriangle className="mx-auto size-8 text-red-600" />
          <p className="mt-2 font-semibold text-red-900">{error || "Bus tracking data unavailable."}</p>
          <Button className="mt-4" onClick={() => void load()}>Retry</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="container-page py-6 lg:py-8">
      <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2.5 py-1 text-xs font-bold text-white">
                <Bus className="size-3.5" /> {loc.fleetNo}
              </span>
              <Badge tone={loc.dataMode === "LIVE" ? "green" : loc.dataMode === "SCHEDULE" ? "amber" : "neutral"}>{loc.dataMode}</Badge>
              <Badge tone={freshnessTone(loc.freshness)}>{loc.freshness}</Badge>
              <Badge tone="blue">{loc.trackingStatus}</Badge>
            </div>
            <h1 className="mt-2 text-2xl font-bold text-navy-900">{loc.busName}</h1>
            <p className="text-sm text-muted">{loc.operatorName} · {loc.routeLabel} · Trip {loc.tripId}</p>
          </div>
          <div className="flex items-center gap-2">
            {reconnecting && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200" role="status">
                <RefreshCw className="size-3 animate-spin motion-reduce:animate-none" /> Reconnecting…
              </span>
            )}
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw className="mr-1.5 size-3.5" /> Refresh
            </Button>
            {!shareMode && user && (
              <Button variant="outline" size="sm" disabled={shareBusy} onClick={() => void handleCreateShare()}>
                <Share2 className="mr-1.5 size-3.5" /> {shareBusy ? "Creating..." : "Share Live"}
              </Button>
            )}
          </div>
        </div>

        {!shareMode && (
          <div className="mt-4">
            <DayStrip value={tripId} onPick={(d) => navigate(`/tracking/buses/${encodeURIComponent(busId)}/${d}`)} />
          </div>
        )}

        {shareUrl && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
            <span className="truncate font-medium">Share link copied: {shareUrl}</span>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(shareUrl)}
              className="inline-flex items-center gap-1 font-semibold underline"
            >
              <Copy className="size-3.5" /> Copy again
            </button>
          </div>
        )}

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MiniStat label="Next Stop" value={loc.nextStop?.name ?? "—"} sub={loc.nextStop ? `${loc.nextStop.distanceKm} km · ETA ${formatTimeIST(loc.nextStop.eta)}` : "No active GPS"} />
          <MiniStat label="Speed / Accuracy" value={loc.speedKmh !== null ? `${loc.speedKmh} km/h` : "—"} sub={loc.accuracyMeters !== null ? `±${Math.round(loc.accuracyMeters)}m GPS` : "Waiting for GPS"} />
          <MiniStat label="Last GPS Update" value={relativeAge(loc.lastUpdatedAt)} sub={formatTimeIST(loc.lastUpdatedAt)} />
          <MiniStat label="Remaining" value={loc.distanceRemainingKm !== null ? `${loc.distanceRemainingKm} km` : "—"} sub={`ETA ${formatTimeIST(loc.expectedArrival)}`} />
        </div>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <TrackingMap
          polyline={loc.routePolyline}
          markers={markers}
          dataMode={loc.dataMode}
          focusPoint={loc.latitude !== null && loc.longitude !== null ? [loc.latitude, loc.longitude] : null}
          estimatedLabel={loc.freshness === "STALE" ? "Stale GPS (>2 min old)" : loc.freshness === "OFFLINE" ? "No active GPS signal" : null}
          heightClass="h-[460px]"
        />

        <div className="flex flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
          <div className="bg-navy-900 px-5 py-4 text-white">
            <h2 className="font-semibold tracking-tight text-white">Stops &amp; boarding points</h2>
            <p className="text-[11px] text-white/65">
              Arrival on the left, departure on the right · <span className="text-emerald-300">on time</span> ·{" "}
              <span className="text-red-300">late</span>
            </p>
          </div>
          <div className="max-h-[400px] overflow-y-auto px-3 py-3">
            {loc.stops.map((s, idx) => {
              const isFirst = idx === 0;
              const isLast = idx === loc.stops.length - 1;
              const done = s.status === "COMPLETED";
              const isNext = loc.nextStop?.id === s.id;
              const nextDone = !isLast && loc.stops[idx + 1]!.status === "COMPLETED";
              const left = Boolean(s.actualDeparture) || nextDone;
              return (
                <div key={s.id} className="flex">
                  <TimeCell
                    className="w-[78px] pr-2 text-right"
                    scheduled={s.scheduledArrival ?? null}
                    actual={!isFirst && done ? (s.actualArrival ?? null) : null}
                    expected={s.expectedArrival}
                    empty={isFirst ? "Starts" : null}
                  />
                  <div className="flex w-6 shrink-0 flex-col items-center">
                    <span className={`h-2.5 w-0.5 ${isFirst ? "bg-transparent" : done ? "bg-emerald-400" : "bg-slate-200"}`} />
                    <span
                      className={`shrink-0 rounded-full ${
                        isNext
                          ? "size-4 bg-amber-400 ring-4 ring-amber-100"
                          : done
                            ? "size-3 bg-emerald-500"
                            : isLast
                              ? "size-3 border-2 border-navy-900 bg-white"
                              : "size-3 border-2 border-slate-300 bg-white"
                      }`}
                    />
                    <span className={`w-0.5 flex-1 ${isLast ? "bg-transparent" : left ? "bg-emerald-400" : "bg-slate-200"}`} />
                  </div>
                  <div className={`min-w-0 flex-1 pl-1.5 ${isLast ? "pb-1" : "pb-3"}`}>
                    <div className={`rounded-xl px-2.5 py-1.5 ${isNext ? "bg-amber-50 ring-1 ring-amber-200" : ""}`}>
                      <p className={`text-sm font-semibold leading-5 ${done ? "text-navy-900/80" : "text-navy-900"}`}>{s.name}</p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {isFirst ? "Starts" : isLast ? "Ends" : s.kind === "BOARDING" ? "Boarding" : s.kind === "DROPPING" ? "Dropping" : "Stop"} ·{" "}
                        {s.distanceKmFromStart} km{isNext && loc.nextStop ? ` · next, ${loc.nextStop.distanceKm} km away` : ""}
                      </p>
                    </div>
                  </div>
                  <TimeCell
                    className="w-[70px] pl-1 text-right"
                    scheduled={s.scheduledDeparture ?? null}
                    actual={!isLast && left ? (s.actualDeparture ?? null) : null}
                    expected={s.expectedDeparture}
                    empty={isLast ? "Ends" : null}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function MiniStat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-line bg-canvas/60 p-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-0.5 truncate text-sm font-bold text-navy-900">{value}</p>
      {sub && <p className="truncate text-[11px] text-muted">{sub}</p>}
    </div>
  );
}
