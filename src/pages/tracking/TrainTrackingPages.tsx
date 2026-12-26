import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { AlertTriangle, Clock, Gauge, MapPin, RefreshCw, Satellite, Share2, Timer, Train, Volume2, VolumeX } from "lucide-react";
import { formatLeft, useNow } from "@/components/booking/TatkalCountdown";
import { gateShut, getStation, ghatRangeKm, isGhatSection, lineStopArrivalMs, pointOnSection, railSignals, roadCum, sectionMotionWithStop, type SectionPhase, signalAspect, trackLengthAt, trackPointAt } from "@shared";
import { Badge, Button, Spinner } from "@/components/common/ui";
import { TrackingMap, type MapMarker, type MapRoadMark, type MapTrain } from "@/components/tracking/TrackingMap";
import { drawnHead, type MapStation } from "@/components/tracking/station3d";
import { type Horn, type HornPlace, useTrainHorn } from "@/components/tracking/trainHorn";
import { DayStrip } from "@/components/tracking/DayStrip";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { tr, useLang } from "@/i18n";
import { publicUrl } from "@/native/platform";
import { TimeCell } from "@/components/tracking/TimeCell";
import {
  createTrackingSocket,
  formatTimeIST,
  relativeAge,
  todayDateInput,
  trackingApi,
  type TrainLiveStatus,
  type TrainStationStatus,
  type TrainLineStop,
  type TrainSearchSuggestion,
} from "@/services/tracking";

const REFRESH_SEC = 20;

/**
 * Where the train is right now, moved on every second between server updates: along the current section by the
 * clock (timetable), or onward from the last GPS fix at the train's GPS speed (for up to 90 s, never past the
 * next station). The server's next update always corrects it.
 */
function useLivePosition(status: TrainLiveStatus | null, now: number, track: Track | null) {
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
      /** When a standing train starts moving, also where that is not told yet (only its horn uses it). */
      movesAt: null as number | null,
      phase: null as SectionPhase | null,
      ghat: false,
      /** Standing out on the line (signal or passing loop): which stop, and when it moves off. */
      lineStop: null as TrainLineStop | null,
      fromIndex: ci,
      nextIndex: serverNext >= 0 ? serverNext : ci >= 0 && ci + 1 < stops.length ? ci + 1 : -1,
    };
    // On the drawn track (the same one the map shows), so on a ghat the train follows every bend.
    const between = (i: number, km: number) => {
      const a = stops[i]!;
      const z = stops[i + 1]!;
      const span = z.distanceKm - a.distanceKm;
      const [lat, lng] = track ? trackPointAt(track.poly, track.cum, trackLengthAt(track.anchors, track.cum, km)) : pointOnSection(a.code, z.code, [a.lat!, a.lng!], [z.lat!, z.lng!], span, km - a.distanceKm);
      return { lat, lng };
    };
    const hasCoords = (i: number) => stops[i]?.lat !== null && stops[i]?.lat !== undefined && stops[i]?.lng !== null && stops[i]?.lng !== undefined;

    // Live GPS: carry on from the last fix at the train's GPS speed (up to 90 s, never past the next station).
    // Every new fix arrives over the live connection and replaces this straight away, speed included.
    if (status.positionType === "GPS") {
      if (!status.gps || !status.speedKmh || status.distanceCoveredKm === null || ci < 0 || base.nextIndex !== ci + 1 || !hasCoords(ci) || !hasCoords(ci + 1)) return base;
      const secs = Math.min(90, Math.max(0, (now - status.gps.updatedAt) / 1000));
      const km = Math.min(stops[ci + 1]!.distanceKm, status.distanceCoveredKm + (status.speedKmh * secs) / 3600);
      if (track) return { ...base, ...between(ci, km), km };
      const p0 = between(ci, status.distanceCoveredKm);
      const p1 = between(ci, km);
      return { ...base, lat: base.lat + p1.lat - p0.lat, lng: base.lng + p1.lng - p0.lng, km };
    }

    // Timetable: work out where the train is from the expected times of every stop, each second. The train leaves
    // a halt at its expected departure and the speed changes the moment it enters a new section, without waiting
    // for the server.
    // The train moves as it really runs (runArrival/runDeparture), which can differ from the expected times shown
    // while a delay ahead has not happened yet.
    const arrOf = (i: number) => stops[i]!.runArrival ?? stops[i]!.actualArrival ?? stops[i]!.expectedArrival ?? stops[i]!.scheduledArrival;
    const depOf = (i: number) => stops[i]!.runDeparture ?? stops[i]!.actualDeparture ?? stops[i]!.expectedDeparture ?? stops[i]!.scheduledDeparture;
    // At its first station until it leaves; from that second on it runs, without waiting for the server to say so.
    const start = status.status === "NOT_STARTED" && stops.length > 1 ? depOf(0) : null;
    if (start !== null && now < start) return { ...base, movesAt: start };
    if ((status.status === "NOT_STARTED" && start === null) || status.status === "COMPLETED" || status.status === "CANCELLED" || (ci < 0 && start === null)) return base;
    for (let i = start !== null ? 0 : ci; i < stops.length; i++) {
      const dep = depOf(i);
      if (dep === null) return i === ci ? base : { ...base, lat: stops[i]!.lat ?? base.lat, lng: stops[i]!.lng ?? base.lng, km: stops[i]!.distanceKm, speed: 0, halted: true, fromIndex: i, nextIndex: -1 };
      if (now < dep) {
        // Halted at stop i until its departure.
        if (i === ci && status.positionType !== "STATION_ESTIMATE") return base;
        if (!hasCoords(i)) return base;
        return { ...base, lat: stops[i]!.lat!, lng: stops[i]!.lng!, km: stops[i]!.distanceKm, speed: 0, halted: true, departsAt: dep, movesAt: dep, fromIndex: i, nextIndex: i + 1 < stops.length ? i + 1 : -1 };
      }
      if (i + 1 >= stops.length) return base;
      const arr = arrOf(i + 1);
      if (arr === null || arr <= dep) return base;
      if (now < arr) {
        if (!hasCoords(i) || !hasCoords(i + 1)) return base;
        const span = stops[i + 1]!.distanceKm - stops[i]!.distanceKm;
        const ls = stops[i]!.lineStop ?? null;
        // A stop on the line nobody knows of yet still stops the train; it is told once the train has stopped.
        const ms = stops[i]!.motionStop ?? null;
        const stopAt = ls ? { km: ls.sectionKm, ms: ls.ms } : ms ? { km: ms.sectionKm, ms: ms.ms } : null;
        const m = sectionMotionWithStop(span, arr - dep, now - dep, !stopAt && (status.delayMinutes ?? 0) > 0, isGhatSection(stops[i]!.code, stops[i + 1]!.code), stopAt);
        const km = stops[i]!.distanceKm + m.km;
        // "Ghat section" only while the train is on the ghat part of this section.
        const range = ghatRangeKm(stops[i]!.code, stops[i + 1]!.code, span);
        const onGhat = range !== null && m.km >= range[0] && m.km <= range[1];
        const stopped = m.phase === "STOPPED" && ls ? ls : null;
        const movesAt = m.phase === "STOPPED" && stopAt ? dep + Math.round(lineStopArrivalMs(span, arr - dep, stopAt, false, isGhatSection(stops[i]!.code, stops[i + 1]!.code))) + stopAt.ms : null;
        return { ...base, ...between(i, km), km, speed: m.speedKmh, halted: false, departsAt: stopped ? stopped.until : null, movesAt, phase: m.phase, ghat: onGhat, restricted: Boolean(m.restricted), lineStop: stopped, suddenStop: m.phase === "STOPPED" && !stopped, fromIndex: i, nextIndex: i + 1 };
      }
    }
    return base;
  }, [status, now, track]);
}

type Track = { poly: [number, number][]; cum: number[]; anchors: NonNullable<TrainLiveStatus["trackAnchors"]> };
/** The real railway line this train runs on, worked out once. */
function useTrack(status: TrainLiveStatus | null): Track | null {
  const poly = status?.routePolyline;
  const anchors = status?.trackAnchors;
  return useMemo(() => (poly && anchors && poly.length >= 2 && anchors.length >= 2 ? { poly, anchors, cum: roadCum(poly) } : null), [poly, anchors]);
}

/** Updates come without the line once the page has it. */
function keepTrack(prev: TrainLiveStatus | null, next: TrainLiveStatus): TrainLiveStatus {
  if (!next.lite || !prev || prev.trainNumber !== next.trainNumber) return next;
  return { ...next, routePolyline: prev.routePolyline, trackAnchors: prev.trackAnchors, trackMarks: prev.trackMarks };
}

const MARK_LABEL = { L: "Level crossing", B: "Bridge", U: "Tunnel" } as const;
/** What is on the line: signals, crossing gates, bridges and tunnels, as they are while the train passes. */
function useTrackside(status: TrainLiveStatus | null, track: Track | null, live: ReturnType<typeof useLivePosition>, now: number) {
  const marks = status?.trackMarks;
  const fixed = useMemo(() => {
    if (!track) return null;
    const at = (km: number) => {
      const [lat, lng] = trackPointAt(track.poly, track.cum, trackLengthAt(track.anchors, track.cum, km));
      return { lat, lng };
    };
    const stationKm = track.anchors.map((a) => a[0]);
    return {
      // Placed by where the train's front is drawn, so the first signal stands past the end of the platform.
      signals: railSignals(stationKm).map((s) => ({ ...s, ...at(drawnHead(s.km)) })),
      stationKm,
      at,
      things: (marks ?? []).map(([km, kind, to]) => ({ km, to, kind, ...at((km + to) / 2) })),
      spans: (marks ?? [])
        .filter(([, kind]) => kind !== "L")
        .map(([km, kind, to]) => {
          const [x, y] = [trackLengthAt(track.anchors, track.cum, km), trackLengthAt(track.anchors, track.cum, to)];
          const n = Math.max(2, Math.ceil((y - x) / 0.02));
          return { kind: kind === "B" ? ("BR" as const) : ("TU" as const), path: Array.from({ length: n + 1 }, (_, i) => trackPointAt(track.poly, track.cum, x + ((y - x) * i) / n)) };
        }),
    };
  }, [track, marks]);
  const km = live?.km ?? null;
  const stopped = Boolean(live && (live.lineStop || ("suddenStop" in live && live.suddenStop)));
  // The station it calls at next (or stands at): its signals say so.
  const callIdx = live ? (live.halted ? live.fromIndex : live.nextIndex) : -1;
  const callKm = status && callIdx >= 0 ? status.stops[callIdx]?.distanceKm ?? null : null;
  // Standing at a station, the starter signal clears half a minute before the train leaves.
  const mayLeave = Boolean(live?.halted && live.departsAt !== null && live.departsAt - now < 30_000);
  const list = useMemo<MapRoadMark[]>(() => {
    if (!fixed || km === null) return [];
    const call = callKm === null ? -1 : fixed.stationKm.findIndex((k) => Math.abs(k - callKm) < 0.01);
    const out: MapRoadMark[] = fixed.signals.map((s, i) => {
      const state = signalAspect(s, km, call, mayLeave);
      return { id: `RS${i}`, kind: "RS", state, lat: s.lat, lng: s.lng, label: `${s.kind === "HOME" ? "Home signal" : s.kind === "STARTER" ? "Starter signal" : "Signal"} · ${state === "GREEN" ? "green" : state === "YELLOW" ? "yellow, be ready to stop" : "red"}` };
    });
    if (stopped) out.push({ id: "RShold", kind: "RS", state: "RED", ...fixed.at(km + 0.03), label: "Signal · red, the train is waiting here" });
    fixed.things.forEach((m, i) => {
      const shut = m.kind === "L" && gateShut(m.km, km);
      out.push({ id: `T${i}`, kind: m.kind === "L" ? "LC" : m.kind === "B" ? "BR" : "TU", state: m.kind === "L" ? (shut ? "SHUT" : "OPEN") : undefined, lat: m.lat, lng: m.lng, label: m.kind === "L" ? `Level crossing · gate ${shut ? "closed" : "open"}` : `${MARK_LABEL[m.kind]}${m.to - m.km >= 0.1 ? ` · ${Math.round((m.to - m.km) * 100) * 10} m` : ""}` });
    });
    return out;
  }, [fixed, km, callKm, mayLeave, stopped]);
  // What the train is on now, and what comes next.
  const ahead = useMemo(() => {
    if (!fixed || km === null) return null;
    const on = fixed.things.find((m) => m.kind !== "L" && km >= m.km && km - 0.4 <= m.to);
    const signal = list.filter((m) => m.kind === "RS").map((m) => ({ m, d: (m.id === "RShold" ? km + 0.03 : fixed.signals[Number(m.id.slice(2))]!.km) - km })).filter((x) => x.d > 0).sort((a, b) => a.d - b.d)[0];
    const next = (kind: "L" | "B" | "U") => fixed.things.find((m) => m.kind === kind && m.km > km);
    return {
      on: on ? (on.kind === "B" ? "Crossing a bridge" : "In a tunnel") : null,
      signal: signal ? { state: signal.m.state!, km: signal.d } : null,
      items: (["L", "B", "U"] as const).map((k) => ({ label: MARK_LABEL[k], km: (next(k)?.km ?? Infinity) - km })).filter((x) => x.km < 60).sort((x, y) => x.km - y.km),
    };
  }, [fixed, km, list]);
  const train = useMemo<MapTrain | null>(() => (track && km !== null ? { poly: track.poly, cum: track.cum, head: trackLengthAt(track.anchors, track.cum, km) } : null), [track, km]);
  return { marks: list, spans: fixed?.spans, ahead, train };
}

const SIGNAL_DOT = { GREEN: "bg-emerald-500", YELLOW: "bg-amber-400", RED: "bg-red-500", SHUT: "", OPEN: "" } as const;
const shortKm = (km: number) => (km < 1 ? `${Math.max(10, Math.round(km * 100) * 10)} m` : `${km.toFixed(km < 10 ? 1 : 0)} km`);
/** Under the map: what the driver sees coming. */
function AheadOnTrack({ ahead }: { ahead: NonNullable<ReturnType<typeof useTrackside>["ahead"]> }) {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line bg-white px-4 py-2.5 text-xs text-navy-900">
      <span className="font-semibold text-muted">Ahead on the track</span>
      {ahead.on && <span className="rounded-full bg-sky-50 px-2 py-0.5 font-semibold text-sky-900">{ahead.on}</span>}
      {ahead.signal && (
        <span className="inline-flex items-center gap-1.5">
          <span className={`size-2.5 rounded-full ${SIGNAL_DOT[ahead.signal.state]}`} />
          {ahead.signal.state === "GREEN" ? "Green" : ahead.signal.state === "YELLOW" ? "Yellow" : "Red"} signal <b className="tabular-nums">{shortKm(ahead.signal.km)}</b>
        </span>
      )}
      {ahead.items.map((x) => (
        <span key={x.label}>
          {x.label} <b className="tabular-nums">{shortKm(x.km)}</b>
        </span>
      ))}
    </div>
  );
}

/**
 * Where the train is right now, in words, from the per-second position (the same one the map and the speed card
 * use), so every label agrees: standing at a station, or on the way between two.
 */
function liveWhere(status: TrainLiveStatus, live: ReturnType<typeof useLivePosition>): { at: string | null; name: string | null; section: string | null } {
  const s = status.stops;
  if (live && live.fromIndex >= 0 && s[live.fromIndex]) {
    const a = s[live.fromIndex]!;
    const b = live.nextIndex >= 0 ? s[live.nextIndex] : undefined;
    if (live.halted || !b) return { at: a.name, name: a.name, section: null };
    return { at: null, name: `${a.name} → ${b.name}`, section: `${a.name} (${a.code}) → ${b.name} (${b.code})` };
  }
  return { at: status.currentStationName ?? null, name: status.currentStationName ?? null, section: status.currentSection ?? null };
}

type LiveEvent = { text: string; short: string; tone: "arrived" | "halted" | "departed" | "passing" };
const EVENT_STYLE: Record<LiveEvent["tone"], string> = {
  arrived: "bg-emerald-600 text-white",
  halted: "bg-amber-500 text-white",
  departed: "bg-royal-600 text-white",
  passing: "bg-violet-600 text-white",
};

/**
 * What the train is doing at this moment, like a station announcement: it arrives (for its first minute in the
 * platform), is halted there, departs (for a minute after it leaves), and runs through halts it does not stop at
 * (reaching, clearing and leaving them). Null while it is simply running between stations.
 */
function liveEvent(status: TrainLiveStatus, live: ReturnType<typeof useLivePosition>, now: number, horn: Horn | null = null): LiveEvent | null {
  if (horn && live?.movesAt) return { text: `Horn · ${horn.text}`, short: "Horn, departing", tone: "departed" };
  if (!live || live.fromIndex < 0) return null;
  const a = status.stops[live.fromIndex];
  if (!a) return null;
  const MIN = 60_000;
  if (live.halted) {
    const arr = a.runArrival ?? a.actualArrival ?? a.expectedArrival ?? a.scheduledArrival;
    if (live.fromIndex === 0 || arr === null) return { text: `At ${a.name}, ready to depart`, short: "At platform", tone: "halted" };
    if (live.nextIndex < 0 || now - arr < MIN) return { text: `Arrived at ${a.name}`, short: "Arrived", tone: "arrived" };
    return { text: `Halted at ${a.name}`, short: "Halted here", tone: "halted" };
  }
  if (live.lineStop) return null;
  const km = live.km;
  const halts = a.passThrough ?? [];
  if (km !== null && km !== undefined) {
    const at = halts.find((h) => km >= h.distanceKm - 0.05 && km <= h.distanceKm + 0.6);
    if (at) return { text: `Passing through ${at.name} (no stop)`, short: `Passing ${at.name}`, tone: "passing" };
    const left = [...halts].reverse().find((h) => {
      const leave = h.expectedLeave ?? h.expectedPass;
      return km > h.distanceKm + 0.6 && leave !== null && leave !== undefined && now >= leave && now - leave < MIN;
    });
    if (left) return { text: `Departed ${left.name} (no stop)`, short: `Departed ${left.name}`, tone: "departed" };
  }
  const dep = a.runDeparture ?? a.actualDeparture ?? a.expectedDeparture ?? a.scheduledDeparture;
  if (dep !== null && now >= dep && now - dep < MIN) return { text: `Departed ${a.name}`, short: `Departed ${a.name}`, tone: "departed" };
  return null;
}

/** A halt's time: the timetable time, and under it (once the train has been there) the real one, green or red if late. */
function HaltTime({ scheduled, actual, className }: { scheduled: number | null | undefined; actual: number | null | undefined; className: string }) {
  const late = actual != null && scheduled != null ? Math.round((actual - scheduled) / 60_000) : 0;
  return (
    <div className={`shrink-0 whitespace-nowrap ${className}`}>
      <p className="text-[11px] leading-3 tabular-nums text-slate-400">{scheduled != null ? formatTimeIST(scheduled) : "—"}</p>
      {actual != null && (
        <p className={`mt-0.5 text-[11px] font-semibold leading-3 tabular-nums ${late > 0 ? "text-red-600" : "text-emerald-600"}`} title={late > 0 ? `${late} min late` : late < 0 ? `${-late} min early` : "On time"}>
          {formatTimeIST(actual)}
        </p>
      )}
    </div>
  );
}

export function TrainTrackingSearchPage() {
  useLang();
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
            aria-label={tr("Train number, name or station")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search train number, name, or station (e.g. 14109, SBC, Karwar)"
            className="rounded-lg border border-line px-3 py-2.5 text-sm outline-none focus:border-navy-900"
          />
          <input
            type="date"
            aria-label={tr("Journey date")}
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
              No matching trains found. Try a Surya train number such as <strong>14109</strong> or a station such as <strong>Karwar</strong>.
            </div>
          )}
          {!loading &&
            results.map((t) => (
              <button
                key={`${t.trainNumber}-${t.trainId}`}
                type="button"
                onClick={() => navigate(`/tracking/trains/${encodeURIComponent(t.trainNumber)}${date === todayDateInput() ? "" : `/${date}`}`)}
                className="flex w-full items-center justify-between gap-4 rounded-xl border border-line bg-white p-4 text-left shadow-sm transition hover:border-navy-900"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-navy-900 px-2 py-0.5 text-xs font-bold text-white">{t.trainNumber}</span>
                    <span className="truncate font-semibold text-navy-900">{t.trainName}</span>
                    {t.dataMode === "LIVE" && <Badge tone="green">LIVE GPS</Badge>}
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
  // No date in the link: the run on the move now (last night's, after midnight), else the next one.
  const { trainNumber = "", journeyDate = "auto" } = useParams();
  const navigate = useNavigate();
  useDocumentTitle(`Train ${trainNumber} Live Status`);
  const [status, setStatus] = useState<TrainLiveStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [countdown, setCountdown] = useState(REFRESH_SEC);
  const now = useNow(1000);
  const timelineRef = useRef<HTMLDivElement>(null);
  const [copied, setCopied] = useState(false);

  // A refresh that fails keeps the last good status on screen (with a small "reconnecting" note) and tries again;
  // only a first load that fails shows the error card.
  const [reconnecting, setReconnecting] = useState(false);
  const inFlight = useRef(false);
  const hasStatus = useRef(false);
  const hasTrack = useRef(false);
  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const data = await trackingApi.getTrainStatus(trainNumber, journeyDate, hasTrack.current);
      if (journeyDate === "auto" && data.journeyDate) {
        navigate(`/tracking/trains/${encodeURIComponent(trainNumber)}/${data.journeyDate}`, { replace: true });
        return;
      }
      setStatus((prev) => keepTrack(prev, data));
      hasStatus.current = true;
      if (data.trackAnchors?.length) hasTrack.current = true;
      setError(null);
      setReconnecting(false);
      setCountdown(REFRESH_SEC);
    } catch (e) {
      if (hasStatus.current) {
        setReconnecting(true);
        setCountdown(5);
      } else {
        setError(e instanceof Error ? e.message : "Could not load train status.");
      }
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, [trainNumber, journeyDate, navigate]);

  useEffect(() => {
    setLoading(true);
    setError(null);
    hasStatus.current = false;
    hasTrack.current = false;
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
    if (journeyDate === "auto") return;
    void createTrackingSocket().then((socket) => {
      if (!active) {
        socket.disconnect();
        return;
      }
      socket.emit("tracking:subscribe", { type: "train", trainNumber, journeyDate, lite: true });
      socket.on("train:status", (next: TrainLiveStatus) => {
        if (next.trainNumber === trainNumber && (!next.journeyDate || next.journeyDate === journeyDate)) setStatus((prev) => (next.lite && !prev ? prev : keepTrack(prev, next)));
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

  const track = useTrack(status);
  const livePos = useLivePosition(status, now, track);
  const trackside = useTrackside(status, track, livePos, now);
  // Its horn: before it moves off, and for crossings, tunnels and stations it runs through.
  const hornPlaces = useMemo<HornPlace[]>(
    () => [
      ...(status?.trackMarks ?? []).flatMap(([km, kind]): HornPlace[] => (kind === "L" ? [{ kind: "CROSSING", km, name: "the level crossing" }] : kind === "U" ? [{ kind: "TUNNEL", km, name: "the tunnel" }] : [])),
      ...(status?.stops ?? []).flatMap((s) => (s.passThrough ?? []).map((h): HornPlace => ({ kind: "STATION", km: h.distanceKm, name: h.name }))),
    ],
    [status?.trackMarks, status?.stops],
  );
  const running = status !== null && status.status !== "COMPLETED" && status.status !== "CANCELLED";
  const standingAt = livePos?.halted || status?.status === "NOT_STARTED" ? status?.stops[Math.max(0, livePos?.fromIndex ?? 0)]?.name : null;
  const { horn, on: hornOn, allowed: hornAllowed, toggle: toggleHorn } = useTrainHorn({
    movesAt: running ? livePos?.movesAt ?? null : null,
    from: standingAt ? `departing ${standingAt} now` : "moving off again",
    km: running ? livePos?.km ?? null : null,
    speed: livePos?.speed ?? null,
    places: hornPlaces,
  });
  // As it leaves its first station the page asks for the new status at once.
  const leavesAt = status?.status === "NOT_STARTED" ? livePos?.movesAt ?? null : null;
  useEffect(() => {
    if (leavesAt === null || leavesAt - Date.now() > 3_600_000) return;
    const id = setTimeout(() => void load(), Math.max(0, leavesAt - Date.now()) + 1500);
    return () => clearTimeout(id);
  }, [leavesAt, load]);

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
    // Halts the train runs through: on the drawn route between its two stops, at their distance.
    status.stops.forEach((s, idx) => {
      const nx = status.stops[idx + 1];
      if (!nx || s.lat === null || s.lng === null || nx.lat === null || nx.lng === null) return;
      for (const h of s.passThrough ?? []) {
        const f = Math.min(1, Math.max(0, (h.distanceKm - s.distanceKm) / Math.max(0.1, nx.distanceKm - s.distanceKm)));
        list.push({
          id: `halt-${h.code}`,
          lat: h.lat ?? s.lat + (nx.lat - s.lat) * f,
          lng: h.lng ?? s.lng + (nx.lng - s.lng) * f,
          label: `${h.name} (${h.code})`,
          sublabel: `Passes through, no stop (only Surya Local trains stop here) · ~${formatTimeIST(h.expectedPass ?? h.scheduledPass)}`,
          kind: "halt",
        });
      }
    });
    if (livePos) {
      list.push({
        id: "train-current",
        lat: livePos.lat,
        lng: livePos.lng,
        horn: Boolean(horn),
        badge: horn ? "Horn" : livePos.halted ? "Halted" : livePos.speed ? `${livePos.speed} km/h` : undefined,
        pulse: status.positionType === "GPS",
        label: `${status.trainNumber} ${status.trainName}`,
        sublabel:
          liveEvent(status, livePos, Date.now(), horn)
            ? liveEvent(status, livePos, Date.now(), horn)!.text
            : status.positionType === "GPS"
            ? "Live GPS position"
            : livePos.halted
            ? `Halted at ${liveWhere(status, livePos).at ?? ""}`
            : liveWhere(status, livePos).section ?? "",
        kind: "train",
      });
    }
    return list;
  }, [status, livePos, horn]);

  // Stations as they stand along the track, for the close-up view.
  const stations = useMemo<MapStation[]>(() => {
    if (!status || !track) return [];
    const place = (km: number) => trackLengthAt(track.anchors, track.cum, km);
    return status.stops.flatMap((s, i) => {
      const end = i === 0 || i === status.stops.length - 1;
      const times = [s.scheduledArrival !== null && !(i === 0) ? `Arrives ${formatTimeIST(s.scheduledArrival)}` : "", s.scheduledDeparture !== null && i < status.stops.length - 1 ? `Departs ${formatTimeIST(s.scheduledDeparture)}` : ""].filter(Boolean).join(" · ");
      const own: MapStation = { id: s.code, name: s.name, code: s.code, at: place(s.distanceKm), size: getStation(s.code)?.halt ? "HALT" : end || (s.haltMinutes ?? 0) >= 5 ? "MAIN" : "STOP", times };
      return [own, ...(s.passThrough ?? []).map((h): MapStation => ({ id: `halt-${h.code}`, name: h.name, code: h.code, at: place(h.distanceKm), size: "HALT", times: `Runs through at ${formatTimeIST(h.scheduledPass)}` }))];
    });
  }, [status, track]);

  const routeSummary = useMemo(() => {
    if (!status || status.stops.length === 0) return null;
    const stops = status.stops;
    const totalKm = stops[stops.length - 1]!.distanceKm;
    const done = livePos && livePos.fromIndex >= 0 ? livePos.fromIndex + 1 : stops.filter((x) => x.status !== "UPCOMING").length;
    const km = livePos?.km != null ? Math.round(livePos.km) : done > 0 ? stops[done - 1]!.distanceKm : 0;
    const halts = stops.reduce((n, x) => n + (x.passThrough?.length ?? 0), 0);
    return { totalKm, done, km: Math.min(totalKm, Math.max(0, km)), count: stops.length, halts };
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
            <Button
              onClick={() => {
                setError(null);
                setLoading(true);
                void load();
              }}
            >
              Retry
            </Button>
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
              {status.featured && <span className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 px-2.5 py-1 text-xs font-bold text-white shadow-sm">★ Featured</span>}
              {status.dataMode === "LIVE" && <Badge tone="green">LIVE GPS</Badge>}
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
            {reconnecting && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 ring-1 ring-amber-200" role="status">
                <RefreshCw className="size-3 animate-spin motion-reduce:animate-none" /> Reconnecting…
              </span>
            )}
            <Button variant="outline" size="sm" onClick={() => void load()}>
              <RefreshCw className="mr-1.5 size-3.5" /> Refresh ({countdown}s)
            </Button>
            <Button variant="outline" size="sm" aria-pressed={hornOn} title={hornOn ? "Turn the train horn off" : "Turn the train horn on"} onClick={toggleHorn}>
              {hornOn ? <Volume2 className="mr-1.5 size-3.5" /> : <VolumeX className="mr-1.5 size-3.5" />} {!hornOn ? "Horn off" : hornAllowed ? "Horn on" : "Tap for horn"}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void sharePage()}>
              <Share2 className="mr-1.5 size-3.5" /> {copied ? "Copied!" : "Share"}
            </Button>
          </div>
        </div>

        <div className="mt-4">
          <DayStrip value={journeyDate} liveDate={status.liveRunDate ?? (["ON_TIME", "RUNNING_LATE", "HALTED", "REACHED_STATION"].includes(status.status) ? status.journeyDate : null)} onPick={(d) => navigate(`/tracking/trains/${encodeURIComponent(trainNumber)}/${d}`)} />
        </div>

        {status.liveRunDate && (
          <button
            type="button"
            onClick={() => navigate(`/tracking/trains/${encodeURIComponent(trainNumber)}/${status.liveRunDate}`)}
            className="mt-4 flex w-full items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-left text-sm text-emerald-900 transition hover:border-emerald-400"
          >
            <span className="flex items-center gap-2">
              <span className="inline-block size-2 animate-pulse rounded-full bg-emerald-500" />
              This train&apos;s run that started on {new Date(`${status.liveRunDate}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })} is running now.
            </span>
            <span className="shrink-0 font-semibold">Track it →</span>
          </button>
        )}

        {status.providerMessage?.trim() && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
            <span>{status.providerMessage}</span>
          </div>
        )}

        {(status.delayMinutes ?? 0) > 0 && <DelayBanner status={status} />}

        {/* Live strip: speed, next station countdown, position source */}
        <LiveStrip status={status} now={now} km={livePos?.km ?? status.distanceCoveredKm} live={livePos} horn={horn} />

        {/* Stats Row */}
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatBox
            label="Current Location"
            value={liveWhere(status, livePos).name || "—"}
            sub={livePos?.halted ? "Standing at the station" : liveWhere(status, livePos).section || status.positionType.replace(/_/g, " ")}
          />
          <StatBox
            label="Timing"
            value={
              status.delayMinutes === null
                ? "—"
                : status.delayMinutes > 0
                ? `+${status.delayMinutes} min late`
                : status.delayMinutes < 0
                ? `${Math.abs(status.delayMinutes)} min early`
                : "On time"
            }
            sub={status.delayReason?.label ?? `Updated ${relativeAge(status.lastUpdatedAt)}`}
            tone={(status.delayMinutes ?? 0) > 0 ? "late" : "ok"}
          />
          <StatBox label="Distance" value={livePos?.km !== null && livePos?.km !== undefined && status.totalDistanceKm !== null ? `${Math.round(livePos.km)} / ${status.totalDistanceKm} km` : "—"} sub={livePos?.km !== null && livePos?.km !== undefined && status.totalDistanceKm !== null ? `${Math.max(0, Math.round(status.totalDistanceKm - livePos.km))} km left` : ""} />
          <StatBox label="Expected Arrival" value={formatTimeIST(status.expectedArrival)} sub={`Scheduled ${formatTimeIST(status.scheduledArrival)}`} />
        </div>

        {/* Progress Bar */}
        <div className="mt-4">
          <div className="flex justify-between text-xs text-muted">
            <span>Progress: {livePos?.km !== null && livePos?.km !== undefined && status.totalDistanceKm ? Math.min(100, Math.round((livePos.km / status.totalDistanceKm) * 100)) : status.progressPercent}%</span>
            <span>{routeSummary?.done ?? status.stationsCompleted}/{status.totalStations} stations</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-canvas">
            <div className="h-full rounded-full bg-gradient-to-r from-navy-900 to-amber-500 transition-all duration-1000" style={{ width: `${livePos?.km !== null && livePos?.km !== undefined && status.totalDistanceKm ? Math.min(100, (livePos.km / status.totalDistanceKm) * 100) : status.progressPercent}%` }} />
          </div>
        </div>
      </div>

      {/* Map + Timeline */}
      <div className="mt-6 grid gap-6 lg:grid-cols-[1.2fr_1fr]">
        <div className="self-start overflow-hidden rounded-2xl">
        <TrackingMap
          polyline={status.routePolyline}
          markers={markers}
          roadMarks={trackside.marks}
          trackSpans={trackside.spans}
          train={trackside.train}
          stations={stations}
          dataMode={status.dataMode === "LIVE" ? "LIVE" : undefined}
          focusPoint={livePos ? [livePos.lat, livePos.lng] : null}
          estimatedLabel={
            status.positionType === "GPS"
              ? `Live GPS${status.gps?.accuracyM ? ` · ±${status.gps.accuracyM} m` : ""}`
              : null
          }
          heightClass="h-[460px]"
        />
        {trackside.ahead && status.status !== "NOT_STARTED" && status.status !== "COMPLETED" && <AheadOnTrack ahead={trackside.ahead} />}
        </div>

        <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
          <div className="bg-gradient-to-br from-navy-900 via-navy-900 to-navy-800 px-5 pb-4 pt-4 text-white">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold tracking-tight text-white">Route timeline</h2>
                <p className="text-[11px] text-white/65">Arrival on the left, departure on the right · <span className="text-emerald-300">on time</span> · <span className="text-red-300">late</span></p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/90">
                <Clock className="size-3" /> IST
              </span>
            </div>
            {routeSummary && (
              <div className="mt-3.5">
                <div className="flex items-baseline justify-between text-[11px] text-white/70">
                  <span>
                    <strong className="text-sm font-semibold text-white tabular-nums">{routeSummary.done}</strong> / {routeSummary.count} stations
                  </span>
                  <span>
                    <strong className="text-sm font-semibold text-white tabular-nums">{routeSummary.km}</strong> / {routeSummary.totalKm} km
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/15">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-emerald-400 to-amber-400 transition-all duration-1000"
                    style={{ width: `${Math.min(100, (routeSummary.km / Math.max(1, routeSummary.totalKm)) * 100)}%` }}
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-x-3.5 gap-y-1 text-[10px] text-white/70">
                  <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-emerald-400" /> Passed</span>
                  <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-amber-400" /> Train now</span>
                  <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-violet-400" /> Waits here</span>
                  {routeSummary.halts > 0 && (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="size-2 rounded-full border border-white/70" /> Halt, no stop ({routeSummary.halts})
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
          <div ref={timelineRef} className="relative max-h-[470px] overflow-y-auto py-3 pl-2 pr-4">
            {status.stops.map((s, idx) => {
              const isFirst = idx === 0;
              const isLast = idx === status.stops.length - 1;
              const liveCurrent = livePos && livePos.fromIndex >= 0 ? idx === livePos.fromIndex : s.status === "CURRENT";
              const isPassed = s.status === "COMPLETED" || (livePos && livePos.fromIndex > idx);
              const isReached = isPassed || liveCurrent;
              const held = Boolean(s.hold) && isReached;
              const hasPasses = Boolean(s.passes && s.passes.length > 0);
              const dot = liveCurrent
                ? "size-4 bg-amber-400 ring-4 ring-amber-100"
                : held
                ? "size-3 bg-violet-500 ring-4 ring-violet-100"
                : isPassed
                ? "size-3 bg-emerald-500"
                : isLast
                ? "size-3 border-2 border-navy-900 bg-white"
                : "size-3 border-2 border-slate-300 bg-white";
              const topRail = isFirst ? "bg-transparent" : isReached ? "bg-emerald-400" : "bg-slate-200";
              const bottomRail = isLast ? "bg-transparent" : isPassed ? "bg-emerald-400" : liveCurrent ? "bg-amber-300" : "bg-slate-200";
              // Halts after this stop, split around the train when it is on this stretch now.
              const onThisStretch = Boolean(livePos && !livePos.halted && livePos.fromIndex === idx && livePos.nextIndex === idx + 1);
              const haltPassed = (h: NonNullable<typeof s.passThrough>[number]) =>
                onThisStretch && livePos?.km != null ? h.distanceKm <= livePos.km : h.passed || Boolean(livePos && livePos.fromIndex > idx);
              const halts = s.passThrough ?? [];
              // Departed: the train has left this stop (it is past it, or moving on the stretch after it).
              const departed = Boolean(isPassed || onThisStretch);
              return (
                <div key={s.code} data-stop={s.code}>
                  <div className="flex">
                    <TimeCell
                      className="w-[78px] pr-2 text-right"
                      scheduled={s.scheduledArrival}
                      actual={isReached && !isFirst ? (s.actualArrival ?? s.expectedArrival ?? null) : null}
                      expected={s.expectedArrival}
                      empty={isFirst ? "Starts" : null}
                    />
                    <div className="flex w-6 shrink-0 flex-col items-center">
                      <span className={`h-2.5 w-0.5 ${topRail}`} />
                      {liveCurrent && livePos?.halted ? (
                        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-navy-900 text-sm shadow-lg ring-[3px] ring-amber-300" aria-label="Train is here">
                          🚆
                        </span>
                      ) : (
                        <span className={`shrink-0 rounded-full ${dot}`} />
                      )}
                      <span className={`w-0.5 flex-1 ${bottomRail}`} />
                    </div>
                    <div className={`min-w-0 flex-1 pl-1.5 ${isLast ? "pb-1" : "pb-3"}`}>
                      <div className={`rounded-xl px-2.5 py-1.5 ${liveCurrent ? "bg-amber-50 ring-1 ring-amber-200" : ""}`}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className={`text-sm font-semibold leading-5 ${isPassed && !liveCurrent ? "text-navy-900/80" : "text-navy-900"}`}>{s.name}</p>
                          <span className="rounded bg-canvas px-1 py-px font-mono text-[10px] font-semibold text-muted">{s.code}</span>
                          {held && <span className="rounded-full bg-violet-50 px-1.5 py-px text-[10px] font-bold text-violet-700 ring-1 ring-violet-100">Waits {s.hold!.minutes}m</span>}
                          {liveCurrent && livePos?.halted && liveEvent(status, livePos, now) && (
                            <span className={`rounded-full px-1.5 py-px text-[10px] font-bold ${EVENT_STYLE[liveEvent(status, livePos, now)!.tone]}`}>{liveEvent(status, livePos, now)!.short}</span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted">
                          {isFirst ? "Starts" : isLast ? "Ends" : `Day ${s.day}`} · {s.distanceKm} km
                          {s.haltMinutes ? ` · ${s.haltMinutes} min stop` : ""}
                        </p>
                      </div>

                      {held && (
                        <p className="mx-2.5 mt-1.5 flex items-start gap-1.5 text-[11px] leading-4 text-violet-800">
                          <Timer className="mt-px size-3 shrink-0" />
                          <span>
                            {s.hold!.label} · <strong>{s.hold!.otherNumber}</strong> {s.hold!.otherName}
                          </span>
                        </p>
                      )}

                      {hasPasses && (
                        <div className="mx-2.5 mt-1.5 flex flex-wrap gap-1">
                          {s.passes!.map((p, pi) => (
                            <span key={`${p.otherNumber}-${pi}`} className="inline-flex items-center gap-1 rounded-md bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-800">
                              {p.kind === "CROSSING" ? "Crosses" : "Overtakes"} <strong>{p.otherNumber}</strong>
                            </span>
                          ))}
                        </div>
                      )}

                    </div>
                    <TimeCell
                      className="w-[70px] pl-1 text-right"
                      scheduled={s.scheduledDeparture}
                      actual={departed && !isLast ? (s.actualDeparture ?? s.expectedDeparture ?? null) : null}
                      expected={s.expectedDeparture}
                      empty={isLast ? "Ends" : null}
                    />
                  </div>
                  {onThisStretch && livePos ? (
                    <LiveStretch from={s} next={status.stops[idx + 1]!} km={livePos.km} speed={livePos.speed} halts={halts} lineStop={s.lineStop ?? null} stoppedNow={Boolean(livePos.lineStop)} event={liveEvent(status, livePos, now)} />
                  ) : (
                    <>
                      {[...halts.filter((h) => !(s.lineStop?.where === "LOOP" && s.lineStop.code === h.code)).map((h) => ({ km: h.distanceKm, el: <PassThroughRow key={h.code} halt={h} passed={haltPassed(h)} /> })),
                        ...(s.lineStop ? [{ km: s.lineStop.km, el: <LineStopRow key="line-stop" stop={s.lineStop} passed={Boolean(livePos && livePos.fromIndex > idx) || now >= s.lineStop.until} /> }] : [])]
                        .sort((p, q) => p.km - q.km)
                        .map((x) => x.el)}
                    </>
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
                    {u.stopMinutes || u.lostMinutes
                      ? `${u.stopMinutes ? `Stopped ${u.stopMinutes} min on the line` : `Lost ${u.lostMinutes} min`}${u.delayMinutes > 0 ? ` · running ${u.delayMinutes} min late` : " · time made up"}`
                      : u.delayMinutes > 0
                        ? `Running ${u.delayMinutes} min late`
                        : "Back on time"}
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
  const isDemo = Boolean(r?.code?.startsWith("DEMO_"));
  return (
    <div className="mt-4 flex items-start gap-3 rounded-xl border-2 border-red-300 bg-gradient-to-r from-red-50 via-rose-50 to-amber-50 p-4 shadow-sm" role="status">
      <span className="relative mt-1 flex size-3.5 shrink-0">
        <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-400 opacity-70 motion-reduce:animate-none" />
        <span className="relative inline-flex size-3.5 rounded-full bg-red-600" />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-bold text-red-950">
            Running {status.delayMinutes} min late
          </p>
          {r?.label && (
            <span className="rounded-full bg-red-600 px-2.5 py-0.5 text-xs font-bold text-white shadow-sm">
              Reason: {r.label}
            </span>
          )}
          {isDemo && (
            <span className="rounded-full border border-amber-400 bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-900">
              Demo Delay
            </span>
          )}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-red-900">
          {r?.label
            ? `${r.fromName ? `From ${r.fromName}: ` : ""}${r.note ? `${r.note}. ` : ""}${!isDemo && r.reportedAt ? `Reported by Surya operations at ${formatTimeIST(r.reportedAt)}. ` : ""}`
            : status.positionType === "GPS"
              ? "Delay measured from the train's live GPS. Surya operations have not recorded a reason yet. "
              : "Surya operations have not recorded a reason yet. "}
          Times below include the delay.
        </p>
      </div>
    </div>
  );
}

/** Speed, next station countdown and where the position comes from, ticking every second. */
function LiveStrip({ status, now, km, live, horn }: { status: TrainLiveStatus; now: number; km: number | null; live: ReturnType<typeof useLivePosition>; horn: Horn | null }) {
  const nx = live && live.nextIndex >= 0 ? status.stops[live.nextIndex] : undefined;
  const next = nx ? { code: nx.code, name: nx.name, eta: nx.actualArrival ?? nx.expectedArrival ?? nx.scheduledArrival, kmAway: 0 } : status.nextStation;
  const etaLeft = next?.eta ? next.eta - now : null;
  const nextStop = next ? status.stops.find((x) => x.code === next.code) : undefined;
  const kmAway = nextStop && km !== null ? Math.max(0, Math.round((nextStop.distanceKm - km) * 10) / 10) : next?.kmAway ?? null;
  const speed = live ? live.speed : status.speedKmh;
  const halted = live ? live.halted : speed === 0;
  const gpsAge = status.gps ? Math.max(0, Math.round((now - status.gps.updatedAt) / 1000)) : null;
  const event = liveEvent(status, live, now, horn);
  if (status.status === "NOT_STARTED" || status.status === "COMPLETED" || status.status === "CANCELLED" || status.status === "DATA_UNAVAILABLE") {
    return (
      <div className="mt-4 rounded-xl border border-line bg-canvas/60 p-3 text-sm text-navy-900">
        {status.status === "NOT_STARTED" && status.expectedDeparture ? (
          <span className="flex flex-wrap items-center gap-2">{horn && <span className="rounded-full bg-royal-600 px-3 py-1 font-semibold text-white" role="status">Horn · {horn.text}</span>}<Timer className="size-4 text-amber-600" /> Departs {status.source.name} in <b className="tabular-nums">{formatLeft(status.expectedDeparture - now)}</b> ({formatTimeIST(status.expectedDeparture)})</span>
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
    <>
    {event && (
      <div className="mt-4 flex" role="status" aria-live="polite">
        <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-sm font-semibold shadow-sm ${EVENT_STYLE[event.tone]}`}>
          <span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-white/70 motion-reduce:animate-none" />
            <span className="relative inline-flex size-2 rounded-full bg-white" />
          </span>
          {event.text}
        </span>
      </div>
    )}
    <div className={`${event ? "mt-2" : "mt-4"} grid gap-3 sm:grid-cols-3`}>
      <div className="flex items-center gap-3 rounded-xl bg-navy-900 p-3 text-white">
        <Gauge className="size-8 shrink-0 text-amber-400" />
        <div>
          <p className="text-[11px] uppercase tracking-wide text-white/70">{status.speedSource === "GPS" ? "Live speed" : "Speed"}</p>
          <p className="text-2xl font-bold tabular-nums leading-tight">{halted ? "Halted" : live?.lineStop || (live && "suddenStop" in live && live.suddenStop) ? "Stopped" : speed !== null && speed !== undefined ? `${speed} km/h` : "—"}</p>
          {live && "suddenStop" in live && live.suddenStop && !live.lineStop && <p className="text-[11px] text-white/80">Stopped on the line · reason coming in</p>}
          {live?.lineStop && (
            <p className="text-[11px] text-white/80">
              {live.lineStop.kind === "INCIDENT" ? live.lineStop.label : live.lineStop.where === "SIGNAL" ? "At a signal" : `In the loop at ${live.lineStop.name}`}
              {live.departsAt ? <> · moves off in <b className="tabular-nums text-white">{formatLeft(live.departsAt - now)}</b></> : null}
            </p>
          )}
          {!halted && !live?.lineStop && live?.phase && live.phase !== "STOPPED" && (
            <p className="text-[11px] text-white/80">
              {live.phase === "ACCELERATING"
                ? "▲ Picking up speed"
                : live.phase === "BRAKING"
                  ? `▼ Slowing for ${nx?.name ?? "the next stop"}`
                  : live.ghat
                    ? "Ghat section · slow running"
                    : "restricted" in live && live.restricted
                      ? "▼ Speed restriction · slows, then picks up"
                    : live.fromIndex >= 0 && status.stops[live.fromIndex]?.slowRunning
                      ? status.stops[live.fromIndex]!.slowRunning!.label
                      : "Cruising"}
            </p>
          )}
          {halted && (
            <p className="text-[11px] text-white/70">
              {liveWhere(status, live).at ? `at ${liveWhere(status, live).at}` : ""}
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
        {status.positionType === "GPS" ? <Satellite className="size-7 shrink-0 text-emerald-600" /> : <MapPin className="size-7 shrink-0 text-royal-600" />}
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide text-muted">Position</p>
          <p className="truncate font-bold text-navy-900">{status.positionType === "GPS" ? "Live GPS from the train" : liveWhere(status, live).name ?? "—"}</p>
          <p className="text-xs text-muted">
            {status.positionType === "GPS" && gpsAge !== null ? `Updated ${gpsAge}s ago${status.gps?.accuracyM ? ` · ±${status.gps.accuracyM} m` : ""}` : "Updates every second"}
          </p>
        </div>
      </div>
    </div>
    </>
  );
}

/** The moving train between two stops in the timeline. */

/** A halt (substation) the train runs through without stopping: only Surya Local trains stop there. */
/** A stop out on the line between two stations: at a signal (line ahead busy) or in a halt's passing loop. */
function LineStopRow({ stop, passed }: { stop: TrainLineStop; passed: boolean }) {
  const rail = passed ? "bg-emerald-400" : "bg-slate-200";
  return (
    <div className="flex" title={stop.label}>
      <div className="w-[78px] shrink-0 whitespace-nowrap pr-2 pt-1 text-right">
        <p className="text-[11px] tabular-nums text-rose-700">{formatTimeIST(stop.from)}</p>
        <p className="text-[10px] tabular-nums text-slate-400">to {formatTimeIST(stop.until)}</p>
      </div>
      <div className="flex w-6 shrink-0 flex-col items-center">
        <span className={`h-1.5 w-0.5 ${rail}`} />
        <LineStopIcon stop={stop} passed={passed} />
        <span className={`w-0.5 flex-1 ${rail}`} />
      </div>
      <div className="min-w-0 flex-1 pb-2 pl-4">
        <div className="flex items-center gap-2">
          <p className={`truncate text-xs font-semibold ${passed ? "text-slate-400" : "text-rose-800"}`}>
            {stop.kind === "INCIDENT" ? stop.label : stop.where === "SIGNAL" ? "Signal stop" : `Passing loop · ${stop.name}`}
          </p>
          <span className="shrink-0 text-[10px] text-slate-400">{stop.km} km</span>
          <span className={`ml-auto shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium ${passed ? "bg-slate-100 text-slate-500" : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"}`}>
            {passed ? `Waited ${stop.minutes} min` : `~${stop.minutes} min stop`}
          </span>
        </div>
        <p className="mt-0.5 text-[11px] leading-4 text-slate-500">
          {stop.kind === "INCIDENT" ? (
            stop.note
          ) : (
            <>
              {stop.where === "SIGNAL" ? "Line ahead busy" : stop.kind === "CROSSING" ? "Crossing train" : "Being overtaken"} · <strong className="text-slate-600">{stop.otherNumber}</strong> {stop.otherName}
            </>
          )}
        </p>
      </div>
    </div>
  );
}

function LineStopIcon({ stop, passed }: { stop: TrainLineStop; passed: boolean }) {
  return stop.where === "SIGNAL" ? (
    <span className={`grid size-3.5 shrink-0 place-items-center rounded-full ${passed ? "bg-slate-300" : "bg-rose-600 ring-2 ring-rose-200"}`} aria-hidden>
      <span className="size-1.5 rounded-full bg-white" />
    </span>
  ) : (
    <span className={`size-2.5 shrink-0 rotate-45 border-2 ${passed ? "border-slate-300 bg-white" : "border-rose-500 bg-rose-50"}`} aria-hidden />
  );
}

function PassThroughRow({ halt, passed }: { halt: NonNullable<TrainStationStatus["passThrough"]>[number]; passed: boolean }) {
  const rail = passed ? "bg-emerald-400" : "bg-slate-200";
  return (
    <div className="flex" title="Halt: only Surya Local trains stop here. Left: when the train reaches it. Right: when it has cleared it.">
      <HaltTime className="w-[78px] pr-2 pt-1 text-right" scheduled={halt.scheduledPass} actual={passed ? halt.expectedPass : null} />
      <div className="flex w-6 shrink-0 flex-col items-center">
        <span className={`h-1.5 w-0.5 ${rail}`} />
        <span className={`size-2 shrink-0 rotate-45 border-[1.5px] bg-white ${passed ? "border-emerald-500" : "border-slate-300"}`} />
        <span className={`w-0.5 flex-1 ${rail}`} />
      </div>
      <div className="min-w-0 flex-1 pb-1.5 pl-4">
        <p className={`truncate text-xs leading-4 ${passed ? "text-slate-400" : "text-slate-600"}`}>{halt.name}</p>
        <p className="truncate text-[10px] leading-3 text-slate-400">
          {halt.distanceKm} km · {passed ? "passed, no stop" : "no stop"}
        </p>
      </div>
      <HaltTime className="w-[70px] pl-1 pt-1 text-right" scheduled={halt.scheduledLeave ?? halt.scheduledPass} actual={passed ? (halt.expectedLeave ?? halt.expectedPass) : null} />
    </div>
  );
}

/**
 * The stretch the train is on now, drawn along the timeline's own line: the line fills up to the train, the train
 * moves down it, and the halts it runs through sit on it at their distance.
 */
function LiveStretch({
  next,
  km,
  from,
  speed,
  halts,
  lineStop,
  stoppedNow,
  event,
}: {
  next: { distanceKm: number; name: string; expectedArrival?: number | null; scheduledArrival: number | null };
  km: number | null;
  from: { distanceKm: number; name: string };
  speed: number | null;
  halts: NonNullable<TrainStationStatus["passThrough"]>;
  lineStop: TrainLineStop | null;
  stoppedNow: boolean;
  event: LiveEvent | null;
}) {
  const span = Math.max(0.1, next.distanceKm - from.distanceKm);
  const f = km !== null ? Math.min(1, Math.max(0, (km - from.distanceKm) / span)) : 0;
  const remaining = Math.round((1 - f) * span * 10) / 10;
  const eta = next.expectedArrival ?? next.scheduledArrival;
  const fracOf = (h: (typeof halts)[number]) => Math.min(1, Math.max(0, (h.distanceKm - from.distanceKm) / span));
  const stopF = lineStop ? Math.min(1, Math.max(0, lineStop.sectionKm / span)) : 0;
  const stopPassed = lineStop !== null && !stoppedNow && f >= stopF;
  // A halt whose loop the train waits in is shown as the wait.
  const shown = halts.filter((h) => !(lineStop?.where === "LOOP" && lineStop.code === h.code));
  // Rows sit at their distance along the line, moved apart where two would touch; the train moves between them.
  const GAP = 2 * 25;
  const PAD = 14;
  const at = [...shown.map(fracOf), ...(lineStop ? [stopF] : [])].sort((p, q) => p - q);
  const H = Math.max(120, 2 * (PAD + 26) + (at.length - 1) * GAP + (at.length ? 20 : 0));
  const rowY = at.map((x) => PAD + x * (H - 2 * PAD));
  rowY.forEach((v, i) => (rowY[i] = Math.max(v, i ? rowY[i - 1]! + GAP : PAD + 26)));
  for (let i = rowY.length - 1; i >= 0; i--) rowY[i] = Math.min(rowY[i]!, i === rowY.length - 1 ? H - PAD - 26 : rowY[i + 1]! - GAP);
  const marks: [number, number][] = [[0, PAD], ...at.map((x, i): [number, number] => [x, rowY[i]!]), [1, H - PAD]];
  const y = (x: number) => {
    const i = Math.max(1, marks.findIndex((m) => m[0] >= x));
    const [[x0, y0], [x1, y1]] = [marks[i - 1]!, marks[i]!];
    return x1 > x0 ? y0 + ((x - x0) / (x1 - x0)) * (y1 - y0) : y1;
  };
  const rowOf = (h: (typeof halts)[number]) => rowY[at.indexOf(fracOf(h))] ?? y(fracOf(h));
  // The train's label keeps to the nearest free space between the rows, so it never covers a name or a time.
  const CLEAR = 25;
  const free = (v: number) => rowY.every((r) => Math.abs(r - v) >= CLEAR - 0.5);
  const labelTop = [y(f), ...rowY.flatMap((r) => [r - CLEAR, r + CLEAR])].filter(free).sort((p, q) => Math.abs(p - y(f)) - Math.abs(q - y(f)))[0] ?? y(f);
  return (
    <div className="flex" style={{ height: H }}>
      <div className="relative w-[78px] shrink-0">
        {shown.map((h) => (
          <div key={h.code} className="absolute right-2 -translate-y-1/2" style={{ top: rowOf(h) }}>
            <HaltTime className="text-right" scheduled={h.scheduledPass} actual={fracOf(h) <= f ? h.expectedPass : null} />
          </div>
        ))}
        {lineStop && (
          <p className="absolute right-2 -translate-y-1/2 whitespace-nowrap text-right text-[11px] tabular-nums leading-3 text-rose-700" style={{ top: y(stopF) }}>
            {formatTimeIST(lineStop.from)}
            <br />
            <span className="text-[10px] text-slate-400">to {formatTimeIST(lineStop.until)}</span>
          </p>
        )}
      </div>
      <div className="relative w-6 shrink-0">
        <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-slate-200" />
        <span
          className="absolute left-1/2 top-0 w-1 -translate-x-1/2 rounded-full bg-gradient-to-b from-emerald-400 to-amber-400 transition-[height] duration-1000 ease-linear"
          style={{ height: y(f) }}
        />
        {shown.map((h) => {
          const passed = fracOf(h) <= f;
          return (
            <span
              key={h.code}
              className={`absolute left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 border-[1.5px] bg-white ${passed ? "border-emerald-500" : "border-slate-300"}`}
              style={{ top: rowOf(h) }}
            />
          );
        })}
        {lineStop && (
          <span className="absolute left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ top: y(stopF) }}>
            <LineStopIcon stop={lineStop} passed={stopPassed} />
          </span>
        )}
        <span
          className={`absolute left-1/2 z-10 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-navy-900 text-sm shadow-lg ring-[3px] transition-[top] duration-1000 ease-linear ${stoppedNow ? "ring-rose-400" : "ring-amber-300"}`}
          style={{ top: y(f) }}
          aria-label={`Train, ${remaining} km before ${next.name}`}
        >
          {!stoppedNow && <span className="absolute inset-0 animate-ping rounded-full bg-amber-300/40 motion-reduce:animate-none" aria-hidden />}
          <span aria-hidden>🚆</span>
        </span>
      </div>
      <div className="relative min-w-0 flex-1 pl-1.5">
        {lineStop && !stoppedNow && (
          <div className="absolute inset-x-0 flex -translate-y-1/2 items-center gap-2 pl-2.5" style={{ top: y(stopF) }}>
            <p className={`truncate text-xs font-semibold ${stopPassed ? "text-slate-400" : "text-rose-800"}`}>
              {lineStop.where === "SIGNAL" ? "Signal stop" : `Loop · ${lineStop.name}`}
            </p>
            <span className={`ml-auto shrink-0 rounded-full px-1.5 py-px text-[10px] font-medium ${stopPassed ? "bg-slate-100 text-slate-500" : "bg-rose-50 text-rose-700 ring-1 ring-rose-200"}`}>
              {stopPassed ? `Waited ${lineStop.minutes} min` : `~${lineStop.minutes} min · ${lineStop.otherNumber}`}
            </span>
          </div>
        )}
        {shown.map((h) => {
          const passed = fracOf(h) <= f;
          return (
            <div key={h.code} className="absolute inset-x-0 -translate-y-1/2 pl-2.5" style={{ top: rowOf(h) }}>
              <p className={`truncate text-xs leading-4 ${passed ? "text-slate-400" : "text-slate-600"}`}>{h.name}</p>
              <p className="truncate text-[10px] leading-3 text-slate-400">
                {h.distanceKm} km · {passed ? "passed, no stop" : "no stop"}
              </p>
            </div>
          );
        })}
        <div
          className="absolute inset-x-0 z-10 flex -translate-y-1/2 items-center gap-1.5 pl-2.5 transition-[top] duration-1000 ease-linear"
          style={{ top: labelTop }}
        >
          {stoppedNow && lineStop ? (
            <span className="inline-flex min-w-0 items-center gap-1 whitespace-nowrap rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold text-white shadow">
              <Timer className="size-2.5" /> {lineStop.where === "SIGNAL" ? "Stopped at signal" : "In the loop"} · {lineStop.otherNumber}
            </span>
          ) : (
            <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-navy-900 px-2 py-0.5 text-[10px] font-bold tabular-nums text-white shadow">
              <Gauge className="size-2.5 text-amber-400" /> {speed ?? 0} km/h
            </span>
          )}
          {event && !stoppedNow && (
            <span className={`inline-flex min-w-0 items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-bold shadow ${EVENT_STYLE[event.tone]}`}>
              <span className="truncate">{event.short}</span>
            </span>
          )}
          <span className="inline-flex min-w-0 items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium tabular-nums text-amber-900 ring-1 ring-amber-200">
            <span className="shrink-0">{remaining} km</span>
            {eta && !event ? <span className="shrink-0 font-semibold">· {formatTimeIST(eta)}</span> : null}
          </span>
        </div>
      </div>
      <div className="relative w-[70px] shrink-0">
        {shown.map((h) => {
          const leaveF = Math.min(1, Math.max(0, (h.distanceKm + 0.6 - from.distanceKm) / span));
          return (
            <div key={h.code} className="absolute right-0 -translate-y-1/2" style={{ top: rowOf(h) }}>
              <HaltTime className="text-right" scheduled={h.scheduledLeave ?? h.scheduledPass} actual={leaveF <= f ? (h.expectedLeave ?? h.expectedPass) : null} />
            </div>
          );
        })}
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
