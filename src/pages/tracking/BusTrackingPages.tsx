import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { AlertTriangle, Bus, Clock, Copy, Gauge, MapPin, RefreshCw, Share2, Navigation } from "lucide-react";
import { busDriveAt, busPointAtKm, busRoadPointAtKm, roadCum, type RoadMark } from "@shared";
import { Badge, Button, Spinner } from "@/components/common/ui";
import { TrackingMap, type MapMarker, type MapRoadMark } from "@/components/tracking/TrackingMap";
import type { MapBusStand } from "@/components/tracking/busStand3d";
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
import { mark, say, tr, useLang } from "@/i18n";

function freshnessTone(f: BusLiveLocation["freshness"]): "green" | "amber" | "red" | "neutral" {
  if (f === "FRESH") return "green";
  if (f === "DELAYED") return "amber";
  if (f === "STALE") return "red";
  return "neutral";
}

export function BusTrackingSearchPage() {
  useLang();
  useDocumentTitle(tr("Track Bus — Search"));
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
            <h1 className="text-2xl font-bold text-navy-900">{tr("Live Bus Tracking")}</h1>
            <p className="text-sm text-muted">{tr("Search by bus number, operator, city, or booking reference")}</p>
          </div>
          <Link to="/tracking" className="text-sm font-medium text-navy-900 hover:underline">{tr("← Tracking hub")}</Link>
        </div>

        <input
          aria-label={tr("Bus number, city or booking reference")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("e.g. KA-01, Bengaluru, Mysuru, or booking reference")}
          className="w-full rounded-xl border border-line bg-white px-4 py-3 text-sm shadow-sm outline-none focus:border-emerald-600"
        />

        <div className="mt-5 space-y-2.5">
          {loading && <Spinner label={tr("Searching buses...")} className="py-10" />}
          {!loading && results.length === 0 && (
            <div className="rounded-xl border border-line bg-white p-8 text-center text-sm text-muted">{tr("No buses matched your search.")}</div>
          )}
          {!loading &&
            results.map((b) => (
              <button
                key={b.busId}
                type="button"
                onClick={() => navigate(`/tracking/buses/${encodeURIComponent(b.busId)}/${b.runDate ?? todayDateInput()}`)}
                className="flex w-full items-center justify-between gap-4 rounded-xl border border-line bg-white p-4 text-left shadow-sm transition hover:border-emerald-600"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-emerald-700 px-2 py-0.5 text-xs font-bold text-white">{b.fleetNo}</span>
                    <span className="font-semibold text-navy-900">{b.name}</span>
                    {b.dataMode === "LIVE" && <Badge tone="green">{tr("LIVE GPS")}</Badge>}
                  </div>
                  <p className="mt-1 text-xs text-muted">{tr("{0} · {1} · Dep {2}", b.operatorName, b.routeLabel, b.departureTime)}</p>
                </div>
                <span className="shrink-0 text-xs font-semibold text-emerald-700">{tr("Track →")}</span>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

export function BusTrackingDetailPage({ shareMode = false }: { shareMode?: boolean }) {
  useLang();
  // No date in the link: the run on the road now (one that left last night), or the next.
  const { busId = "", tripId = "current", shareToken = "" } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  useDocumentTitle(shareMode ? tr("Shared Live Bus Journey") : tr("Bus {0} Live Tracking", busId));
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
      // After the first load the road is already on the page: refreshes leave it out.
      const data = shareMode
        ? await trackingApi.resolveShareLink(shareToken)
        : await trackingApi.getBusLocation(busId, tripId, hasLoc.current);
      setLoc((prev) => keepRoad(prev, data));
      hasLoc.current = true;
      setError(null);
      setReconnecting(false);
    } catch (e) {
      if (hasLoc.current) setReconnecting(true);
      else setError(e instanceof Error ? e.message : tr("Could not load bus location."));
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
    const id = setInterval(() => void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);

  // Opened without a date: go on to the trip that was found, so live updates (kept per date) reach the page.
  const foundTrip = !shareMode && tripId === "current" ? loc?.tripId : undefined;
  useEffect(() => {
    if (foundTrip) navigate(`/tracking/buses/${encodeURIComponent(busId)}/${foundTrip}`, { replace: true });
  }, [foundTrip, busId, navigate]);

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
      socket.on("bus:location", (next: BusLiveLocation) => setLoc((prev) => keepRoad(prev, next)));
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

  const live = useBusLive(loc);

  const markers = useMemo<MapMarker[]>(() => {
    if (!loc) return [];
    const list: MapMarker[] = loc.stops.map((s, idx) => ({
      id: s.id,
      lat: s.lat,
      lng: s.lng,
      label: s.name,
      sublabel: s.status === "COMPLETED"
        ? tr("Left {0}", formatTimeIST(s.actualDeparture ?? s.actualArrival ?? null))
        : tr("Expected {0}", formatTimeIST(s.expectedArrival ?? s.scheduledDeparture ?? null)),
      kind: idx === 0 ? "source" : idx === loc.stops.length - 1 ? "destination" : "stop",
    }));
    if (live.lat !== null && live.lng !== null) {
      const gps = loc.dataMode === "LIVE";
      const kind = gps && loc.freshness === "OFFLINE" ? "bus-offline" : gps && loc.freshness === "STALE" ? "bus-stale" : "bus";
      list.push({
        id: loc.busId,
        lat: live.lat,
        lng: live.lng,
        label: loc.fleetNo,
        sublabel: `${say(live.event?.text ?? "")}${live.speed !== null ? ` · ${live.speed} km/h` : ""}`,
        kind,
        heading: live.heading ?? undefined,
        stand: live.atStop !== null ? loc.stops[live.atStop]?.id : undefined,
      });
    }
    return list;
  }, [loc, live.lat, live.lng, live.speed, live.heading, live.atStop, live.event?.text]);

  // Every stop as a place beside the road: big stations, town bus stands and roadside shelters.
  const busStands = useMemo<MapBusStand[]>(() => {
    if (!loc) return [];
    const poly = loc.routePolyline;
    const legStarts = loc.routeLegStarts;
    const km = loc.stops.map((s) => s.distanceKmFromStart);
    const last = loc.stops.length - 1;
    const road = legStarts && legStarts.length === last && poly.length >= 2 ? { legStarts, cum: roadCum(poly) } : null;
    const at = (k: number) => (road ? busRoadPointAtKm(poly, road.cum, road.legStarts, km, k) : busPointAtKm(loc.stops.map((s, i) => ({ km: km[i]!, lat: s.lat, lng: s.lng })), k));
    return loc.stops.map((s, i) => {
      const place = at(km[i]!);
      const [a, b] = [at(Math.max(0, km[i]! - 0.05)), at(Math.min(km[last]!, km[i]! + 0.05))];
      const times = [i > 0 && s.scheduledArrival ? tr("Arrives {0}", formatTimeIST(s.scheduledArrival)) : "", i < last && s.scheduledDeparture ? tr("leaves {0}", formatTimeIST(s.scheduledDeparture)) : ""].filter(Boolean).join(" · ");
      return {
        id: s.id, name: s.name, times, ...place,
        heading: (Math.atan2((b.lng - a.lng) * Math.cos((place.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI,
        size: /majestic|satellite|ksrtc|suburban|ttmc|central/i.test(s.name) ? "MAIN" : /bus (stand|station)/i.test(s.name) ? "STOP" : "SHELTER",
      };
    });
  }, [loc]);

  // Signals, bumps, tolls and crossings where they are on this road (the map shows them when zoomed in).
  const roadMarks = useMemo<MapRoadMark[]>(() => {
    const poly = loc?.routePolyline ?? [];
    const legStarts = loc?.routeLegStarts;
    if (!loc?.roadMarks?.length || !legStarts || poly.length < 2) return [];
    const cum = roadCum(poly);
    const km = loc.stops.map((s) => s.distanceKmFromStart);
    return loc.roadMarks.flatMap(([k, kind]) => (kind === "C" || kind === "H" ? [] : [{ id: `${kind}${k}`, kind, label: say(MARK_NAME[kind]), ...busRoadPointAtKm(poly, cum, legStarts, km, k) }]));
    // The road and what is on it stay the same between refreshes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc?.routePolyline, loc?.routeLegStarts, loc?.roadMarks]);

  const handleCreateShare = async () => {
    if (!loc) return;
    setShareBusy(true);
    try {
      const res = await trackingApi.createShareLink(loc.busId, loc.tripId, 24);
      const url = publicUrl(res.path);
      setShareUrl(url);
      await navigator.clipboard.writeText(url).catch(() => {});
    } catch (e) {
      alert(e instanceof Error ? e.message : tr("Could not create share link."));
    } finally {
      setShareBusy(false);
    }
  };

  if (loading) return <Spinner label={tr("Loading live bus location...")} className="py-24" />;

  if (error || !loc) {
    return (
      <div className="container-page py-12">
        <div className="mx-auto max-w-xl rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
          <AlertTriangle className="mx-auto size-8 text-red-600" />
          <p className="mt-2 font-semibold text-red-900">{error || tr("Bus tracking data unavailable.")}</p>
          <Button className="mt-4" onClick={() => void load()}>{tr("Retry")}</Button>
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
              {loc.dataMode === "LIVE" && <Badge tone={freshnessTone(loc.freshness)}>{tr("LIVE GPS")}</Badge>}
            </div>
            <h1 className="mt-2 text-2xl font-bold text-navy-900">{loc.busName}</h1>
            <p className="text-sm text-muted">{tr("{0} · leaves {1} · {2} km", loc.routeLabel, formatTimeIST(loc.scheduledDeparture), loc.totalDistanceKm ?? "—")}</p>
          </div>
          <div className="flex items-center gap-2">
            {reconnecting && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200" role="status">
                <RefreshCw className="size-3 animate-spin motion-reduce:animate-none" />{" "}{tr("Reconnecting…")}
              </span>
            )}
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw className="mr-1.5 size-3.5" />{" "}{tr("Refresh")}
            </Button>
            {!shareMode && user && (
              <Button variant="outline" size="sm" disabled={shareBusy} onClick={() => void handleCreateShare()}>
                <Share2 className="mr-1.5 size-3.5" /> {shareBusy ? tr("Creating...") : tr("Share Live")}
              </Button>
            )}
          </div>
        </div>

        {!shareMode && (
          <div className="mt-4">
            <DayStrip yesterday liveDate={loc.trackingStatus === "ACTIVE" ? loc.tripId : null} value={tripId === "current" ? loc.tripId : tripId} onPick={(d) => navigate(`/tracking/buses/${encodeURIComponent(busId)}/${d}`)} />
          </div>
        )}

        {shareUrl && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
            <span className="truncate font-medium">{tr("Share link copied: {0}", shareUrl)}</span>
            <button
              type="button"
              onClick={() => void navigator.clipboard.writeText(shareUrl)}
              className="inline-flex items-center gap-1 font-semibold underline"
            >
              <Copy className="size-3.5" />{" "}{tr("Copy again")}
            </button>
          </div>
        )}

        <LiveBanner loc={loc} live={live} />

        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MiniStat
            icon={<Gauge className="size-3.5" />}
            label={tr("Speed")}
            value={live.speed !== null ? tr("{0} km/h", live.speed) : "—"}
            sub={live.on ? (live.on.waiting ? tr("Waiting at a red signal") : say(SLOWING_FOR[live.on.kind])) : live.moving ? (live.speed! < 15 ? tr("Moving slowly") : tr("On the move")) : live.started && !live.finished ? tr("Standing") : loc.trackingStatus === "COMPLETED" ? tr("Journey over") : tr("Not started yet")}
          />
          <MiniStat
            icon={<MapPin className="size-3.5" />}
            label={tr("Next stop")}
            value={live.next?.name ?? (live.finished ? tr("Arrived") : loc.stops[0]?.name ?? "—")}
            sub={live.next ? tr("{0} km · expected {1}", live.nextKm, formatTimeIST(live.next.expectedArrival ?? live.next.scheduledArrival ?? null)) : live.finished ? tr("at {0}", formatTimeIST(loc.stops.at(-1)?.actualArrival ?? null)) : tr("leaves {0}", formatTimeIST(loc.scheduledDeparture))}
          />
          <MiniStat
            icon={<Clock className="size-3.5" />}
            label={tr("Running")}
            value={!loc.delayMinutes ? tr("On time") : tr("{0} min late", loc.delayMinutes)}
            sub={loc.delayMinutes && loc.delayReason ? loc.delayReason : tr("Arrives {0}", formatTimeIST(loc.expectedArrival))}
            tone={loc.delayMinutes && loc.delayMinutes >= 5 ? "red" : loc.delayMinutes ? "amber" : "green"}
          />
          <MiniStat
            icon={<Navigation className="size-3.5" />}
            label={tr("Remaining")}
            value={loc.totalDistanceKm !== null ? tr("{0} km", Math.max(0, Math.round((loc.totalDistanceKm - live.km) * 10) / 10)) : "—"}
            sub={loc.dataMode === "LIVE" ? tr("GPS {0}", relativeAge(loc.lastUpdatedAt)) : tr("of {0} km · updates every second", loc.totalDistanceKm ?? "—")}
          />
        </div>

        <JourneyBar loc={loc} live={live} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.25fr_1fr]">
        <div className="space-y-6">
          <TrackingMap
            polyline={loc.routePolyline}
            markers={markers}
            roadMarks={roadMarks}
            busStands={busStands}
            redMark={live.on?.waiting ? `${live.on.kind}${live.on.km}` : null}
            dataMode={loc.dataMode === "LIVE" ? "LIVE" : undefined}
            focusPoint={live.lat !== null && live.lng !== null ? [live.lat, live.lng] : null}
            estimatedLabel={loc.dataMode === "LIVE" && loc.freshness === "STALE" ? tr("GPS signal is a few minutes old") : null}
            heightClass="h-[460px]"
          />
          {!!loc.delayUpdates?.length && (
            <div className="rounded-2xl border border-line bg-white p-5 shadow-sm">
              <h2 className="font-semibold text-navy-900">{tr("Journey updates")}</h2>
              <ul className="mt-3 space-y-2.5">
                {loc.delayUpdates.map((u) => (
                  <li key={`${u.at}-${u.code}`} className="flex gap-3 text-sm">
                    <span className="w-12 shrink-0 tabular-nums text-muted">{formatTimeIST(u.at)}</span>
                    <span className="text-navy-900">{u.text}{u.minutes > 0 && u.code !== "LATE_START" ? <span className="text-muted">{tr("· about {0} min", u.minutes)}</span> : null}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="flex flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
          <div className="bg-navy-900 px-5 py-4 text-white">
            <h2 className="font-semibold tracking-tight text-white">{tr("Route · {0} stops", loc.stops.length)}</h2>
            <p className="text-[11px] text-white/65">
              {tr("Arrival on the left, departure on the right · {0} · {1}", <span className="text-emerald-300">{tr("on time")}</span>, <span className="text-red-300">{tr("late")}</span>)}
            </p>
          </div>
          <div className="max-h-[640px] overflow-y-auto px-3 py-3">
            {loc.stops.map((s, idx) => {
              const isFirst = idx === 0;
              const isLast = idx === loc.stops.length - 1;
              const done = s.status === "COMPLETED";
              const here = live.atStop === idx;
              const isNext = !here && live.next?.id === s.id;
              const nextDone = !isLast && loc.stops[idx + 1]!.status === "COMPLETED";
              const left = Boolean(s.actualDeparture) || nextDone;
              // The bus is on the road between this stop and the next.
              const onLeg = live.started && !live.finished && live.atStop === null && live.legFrom === idx;
              const legKm = !isLast ? loc.stops[idx + 1]!.distanceKmFromStart - s.distanceKmFromStart : 0;
              const legPct = onLeg && legKm > 0 ? Math.min(100, Math.max(0, ((live.km - s.distanceKmFromStart) / legKm) * 100)) : 0;
              return (
                <div key={s.id} className="flex">
                  <TimeCell
                    className="w-[78px] pr-2 text-right"
                    scheduled={s.scheduledArrival ?? null}
                    actual={!isFirst && done ? (s.actualArrival ?? null) : null}
                    expected={s.expectedArrival}
                    empty={isFirst ? tr("Starts") : null}
                  />
                  <div className="relative flex w-6 shrink-0 flex-col items-center">
                    <span className={`h-2.5 w-0.5 ${isFirst ? "bg-transparent" : done ? "bg-emerald-400" : "bg-slate-200"}`} />
                    <span
                      className={`shrink-0 rounded-full ${
                        here
                          ? "size-4 bg-emerald-500 ring-4 ring-emerald-100"
                          : isNext
                            ? "size-4 bg-amber-400 ring-4 ring-amber-100"
                            : done
                              ? "size-3 bg-emerald-500"
                              : isLast
                                ? "size-3 border-2 border-navy-900 bg-white"
                                : "size-3 border-2 border-slate-300 bg-white"
                      }`}
                    />
                    <span className={`relative w-0.5 flex-1 ${isLast ? "bg-transparent" : left ? "bg-emerald-400" : "bg-slate-200"}`}>
                      {onLeg && <span className="absolute left-0 top-0 w-0.5 bg-emerald-400 transition-all duration-1000" style={{ height: `${legPct}%` }} />}
                      {onLeg && (
                        <span
                          className="absolute left-1/2 z-10 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-emerald-600 text-white shadow-md ring-2 ring-white transition-all duration-1000"
                          style={{ top: `${legPct}%` }}
                          aria-label={tr("The bus is here")}
                        >
                          <Bus className="size-3.5" />
                        </span>
                      )}
                    </span>
                  </div>
                  <div className={`min-w-0 flex-1 pl-1.5 ${isLast ? "pb-1" : "pb-3"}`}>
                    <div className={`rounded-xl px-2.5 py-1.5 ${here ? "bg-emerald-50 ring-1 ring-emerald-200" : isNext ? "bg-amber-50 ring-1 ring-amber-200" : ""}`}>
                      <p className={`text-sm font-semibold leading-5 ${done && !here ? "text-navy-900/80" : "text-navy-900"}`}>{s.name}</p>
                      <p className="mt-0.5 text-[11px] text-muted">
                        {tr("{0} · {1} km", isFirst ? tr("Starts") : isLast ? tr("Ends") : s.kind === "BOARDING" ? tr("Boarding") : s.kind === "DROPPING" ? tr("Dropping") : (s.haltMinutes ?? 0) >= 15 ? tr("Meal break {0} min", s.haltMinutes) : tr("Stop{0}", s.haltMinutes ? tr(" {0} min", s.haltMinutes) : ""), s.distanceKmFromStart)}
                      </p>
                      {here && live.event && <p className="mt-1 text-[11px] font-semibold text-emerald-700">{say(live.event.text)}</p>}
                    </div>
                    {onLeg && (
                      <p className="mt-1 px-2.5 text-[11px] font-medium text-emerald-700">
                        {tr("{0} · {1} km to {2}", live.event?.kind === "INCIDENT" ? say(live.event.text) : live.speed !== null ? tr("{0} km/h", live.speed) : tr("On the way"), live.nextKm, loc.stops[idx + 1]!.name)}
                      </p>
                    )}
                  </div>
                  <TimeCell
                    className="w-[70px] pl-1 text-right"
                    scheduled={s.scheduledDeparture ?? null}
                    actual={!isLast && left ? (s.actualDeparture ?? null) : null}
                    expected={s.expectedDeparture}
                    empty={isLast ? tr("Ends") : null}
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

type Live = ReturnType<typeof useBusLive>;

const NO_MARKS: RoadMark[] = [];
const MARK_NAME = { S: mark("Traffic signal"), B: mark("Speed bump"), T: mark("Toll plaza"), L: mark("Railway level crossing") } as const;
const SLOWING_FOR = { S: mark("Passing a traffic signal"), B: mark("Slowing for a speed bump"), T: mark("Passing the toll plaza"), L: mark("Crossing the railway line"), C: mark("Slowing for a bend"), H: mark("Taking a hairpin bend") } as const;

/** A refresh without the road keeps the road already on the page. */
function keepRoad(prev: BusLiveLocation | null, next: BusLiveLocation): BusLiveLocation {
  if (next.routePolyline.length || !prev || prev.busId !== next.busId) return next;
  return { ...next, routePolyline: prev.routePolyline, routeLegStarts: prev.routeLegStarts, roadMarks: prev.roadMarks };
}

/**
 * Where the bus is this second. With a driver's GPS it is the last fix; otherwise it follows the bus's run, which the
 * server sends a few minutes ahead, so the bus moves smoothly between refreshes.
 */
function useBusLive(loc: BusLiveLocation | null) {
  const [now, setNow] = useState(() => Date.now());
  const offset = useRef(0);
  useEffect(() => {
    if (loc?.serverNow) offset.current = loc.serverNow - Date.now();
  }, [loc]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  // The real road and how far along it each point is, worked out once per road.
  const road = useMemo(() => {
    const poly = loc?.routePolyline ?? [];
    const legStarts = loc?.routeLegStarts;
    if (!legStarts || legStarts.length !== (loc?.stops.length ?? 0) - 1 || poly.length < 2) return null;
    return { poly, legStarts, cum: roadCum(poly) };
  }, [loc?.routePolyline, loc?.routeLegStarts, loc?.stops.length]);
  return useMemo(() => {
    const blank = { lat: null as number | null, lng: null as number | null, km: 0, speed: null as number | null, moving: false, started: false, finished: false, atStop: null as number | null, heading: null as number | null, on: null as ReturnType<typeof busDriveAt>["at"], legFrom: -1, next: null as BusLiveLocation["stops"][number] | null, nextKm: 0, event: null as BusLiveLocation["event"] };
    if (!loc) return blank;
    const t = now + offset.current;
    const stops = loc.stops;
    const pts = stops.map((s) => ({ km: s.distanceKmFromStart, lat: s.lat, lng: s.lng }));
    const started = loc.stops[0]?.status === "COMPLETED" || loc.trackingStatus === "ACTIVE";
    const finished = loc.trackingStatus === "COMPLETED";
    let km = loc.distanceTravelledKm ?? 0;
    let speed = loc.speedKmh;
    let lat = loc.latitude;
    let lng = loc.longitude;
    let atStop: number | null = null;
    let heading: number | null = null;
    let on: ReturnType<typeof busDriveAt>["at"] = null;
    const run = loc.dataMode !== "LIVE" ? loc.run ?? [] : [];
    if (run.length && t >= run[0]!.t0 && t <= run[run.length - 1]!.t1) {
      const m = busDriveAt(run, loc.roadMarks ?? NO_MARKS, `${loc.busId}|${loc.tripId}`, t);
      on = m.at;
      km = m.km;
      speed = m.speedKmh;
      const at = (k: number) => (road ? busRoadPointAtKm(road.poly, road.cum, road.legStarts, pts.map((x) => x.km), k) : busPointAtKm(pts, k));
      const p = at(km);
      // Which way the bus points: along the road from just behind it to just ahead.
      const back = at(Math.max(0, km - 0.008));
      const front = at(km + 0.008);
      const east = (front.lng - back.lng) * Math.cos((p.lat * Math.PI) / 180);
      const north = front.lat - back.lat;
      if (east || north) heading = (Math.atan2(east, north) * 180) / Math.PI;
      lat = p.lat;
      lng = p.lng;
      if (m.seg?.kind === "DWELL" && m.seg.stop != null) atStop = m.seg.stop;
    } else if (loc.event && ["ARRIVED", "HALTED"].includes(loc.event.kind)) {
      atStop = stops.findIndex((s, i) => i > 0 && s.status === "COMPLETED" && (i === stops.length - 1 || stops[i + 1]!.status !== "COMPLETED"));
      if (atStop < 0) atStop = null;
    }
    if (!started) atStop = 0;
    if (finished) atStop = stops.length - 1;
    let legFrom = 0;
    for (let i = 0; i < stops.length; i++) if (stops[i]!.distanceKmFromStart <= km + 0.01) legFrom = i;
    const nextIdx = atStop !== null ? atStop + 1 : legFrom + 1;
    const next = started && !finished && nextIdx < stops.length ? stops[nextIdx]! : null;
    // What the bus is doing, worked out again every second from where it is.
    let event = loc.event ?? null;
    if (run.length && started && !finished && !loc.incident) {
      if (atStop !== null) {
        const s = stops[atStop]!;
        const arrived = s.actualArrival ?? null;
        event = arrived !== null && t - arrived < 60_000 ? { kind: "ARRIVED", text: tr("Arrived at {0}", s.name), since: arrived } : loc.event?.kind === "HALTED" ? loc.event : { kind: "HALTED", text: tr("Halted at {0}", s.name), since: arrived };
      } else if (loc.event && ["ARRIVED", "HALTED"].includes(loc.event.kind)) {
        event = { kind: "DEPARTED", text: tr("Departed {0}", stops[legFrom]!.name), since: t };
      } else if (on?.waiting) {
        event = { kind: "SIGNAL", text: tr("Waiting at a red signal"), since: null };
      }
    }
    return {
      lat,
      lng,
      km,
      speed: speed === null ? null : Math.max(0, Math.round(speed)),
      moving: (speed ?? 0) > 0,
      started,
      finished,
      atStop,
      heading,
      on,
      legFrom,
      next,
      nextKm: next ? Math.round(Math.max(0, next.distanceKmFromStart - km) * 10) / 10 : 0,
      event,
    };
  }, [loc, now, road]);
}

const EVENT_TONE: Record<string, string> = {
  ARRIVED: "border-emerald-200 bg-emerald-50 text-emerald-900",
  HALTED: "border-sky-200 bg-sky-50 text-sky-900",
  BOARDING: "border-sky-200 bg-sky-50 text-sky-900",
  DEPARTED: "border-emerald-200 bg-emerald-50 text-emerald-900",
  RUNNING: "border-line bg-canvas/60 text-navy-900",
  INCIDENT: "border-amber-200 bg-amber-50 text-amber-900",
  REACHED: "border-emerald-200 bg-emerald-50 text-emerald-900",
  SIGNAL: "border-red-200 bg-red-50 text-red-900",
  NOT_STARTED: "border-line bg-canvas/60 text-navy-900",
};

function LiveBanner({ loc, live }: { loc: BusLiveLocation; live: Live }) {
  useLang();
  const e = live.event;
  if (!e) return null;
  const incident = e.kind === "INCIDENT" ? loc.incident : null;
  return (
    <div className={`mt-4 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 ${EVENT_TONE[e.kind] ?? EVENT_TONE.RUNNING}`} role="status" aria-live="polite">
      <span className="relative flex size-2.5">
        {live.started && !live.finished && <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-40 motion-reduce:animate-none" />}
        <span className="relative inline-flex size-2.5 rounded-full bg-current" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{say(e.text)}{e.since && ["ARRIVED", "DEPARTED", "REACHED"].includes(e.kind) ? <span className="font-normal opacity-75"> · {formatTimeIST(e.since)}</span> : null}</p>
        {incident && <p className="text-xs opacity-80">{tr("{0} · about {1} min", say(incident.note), incident.minutes)}</p>}
      </div>
      {loc.dataMode === "LIVE" && <Badge tone="green">{tr("LIVE GPS")}</Badge>}
    </div>
  );
}

function JourneyBar({ loc, live }: { loc: BusLiveLocation; live: Live }) {
  useLang();
  const total = loc.totalDistanceKm ?? 0;
  if (!total) return null;
  const pct = Math.min(100, Math.max(0, (live.km / total) * 100));
  return (
    <div className="mt-4">
      <div className="flex justify-between text-[11px] text-muted">
        <span>{loc.stops[0]?.name}</span>
        <span>{tr("{0} of {1} km", Math.round(live.km), Math.round(total))}</span>
        <span>{loc.stops.at(-1)?.name}</span>
      </div>
      <div className="relative mt-2 h-2 rounded-full bg-slate-100">
        <div className="h-2 rounded-full bg-emerald-500 transition-all duration-1000" style={{ width: `${pct}%` }} />
        {loc.stops.map((s) => (
          <span key={s.id} className={`absolute top-1/2 size-1.5 -translate-y-1/2 rounded-full ${s.status === "COMPLETED" ? "bg-white" : "bg-slate-300"}`} style={{ left: `${(s.distanceKmFromStart / total) * 100}%` }} />
        ))}
        <span className="absolute top-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-emerald-600 text-white shadow ring-2 ring-white transition-all duration-1000" style={{ left: `${pct}%` }}>
          <Bus className="size-3.5" />
        </span>
      </div>
    </div>
  );
}

function MiniStat({ label, value, sub, icon, tone }: { label: string; value: string; sub?: string; icon?: React.ReactNode; tone?: "green" | "amber" | "red" }) {
  const color = tone === "red" ? "text-red-600" : tone === "amber" ? "text-amber-700" : tone === "green" ? "text-emerald-700" : "text-navy-900";
  return (
    <div className="rounded-xl border border-line bg-canvas/60 p-3">
      <p className="flex items-center gap-1 text-xs text-muted">{icon}{label}</p>
      <p className={`mt-0.5 truncate text-sm font-bold tabular-nums ${color}`}>{value}</p>
      {sub && <p className="truncate text-[11px] text-muted">{sub}</p>}
    </div>
  );
}
