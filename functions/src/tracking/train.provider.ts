import { db } from "../lib/firebase";
import { catalog, onInvalidate } from "../lib/catalogCache";
import { addDays, buildRunStops, computeRunState, formatDateIST, getStation, HOLD_LABELS, holdOffsets, runsOn, todayIST, type RunStop, type Train, trainOn, sectionMotionWithStop, lineStopArrivalMs, isGhatSection, applyEarlyRunning, earlyAllowanceMs, departSlipMs, elapsedAtKm, type LineStop, routePath, pointOnSection } from "../shared";
import { runPlanFor } from "./lineControl";
import { getRetimeFrom } from "../lib/timetable";
import { delayUpdates, findTrains, pickStartDate, reasonLabel, runStatusId } from "../trains/tracking";
import { scheduleId } from "../trains/service";
import { getStationCoords } from "./geo";
import { trackPoint, trackStation, trainTrack } from "./railTrack";
import { getDemoDelayForRun } from "./demoDelays";
import { runCauses, runIncidents, type RunIncident } from "./incidents";
import { haltsBetween } from "../catalog/demoCatalog";
import { MAX_USABLE_ACCURACY_M, projectOnRoute, readTrainFix, TRAIN_GPS_FRESH_MS } from "./train.gps";
import type { DataMode, TrainLiveRunStatus, TrainLiveStatus, TrainPositionType, TrainStationStatus } from "./types";

/** A line-control wait that happens out on the line: at a signal, or in a halt's passing loop. */
interface LineHold {
  where: "SIGNAL" | "LOOP";
  stop: LineStop;
  code: string | null;
  name: string | null;
  /** An everyday stop on the line (see incidents.ts), not a wait planned by line control. */
  incident?: RunIncident;
}

function lineHoldLabel(l: LineHold, kind: string): string {
  if (l.where === "SIGNAL") return "Stopped at a signal: the line ahead is busy";
  return kind === "CROSSING" ? `In the passing loop at ${l.name} for a crossing train` : `In the passing loop at ${l.name} while another train overtakes`;
}

export interface TrainSearchSuggestion {
  trainNumber: string;
  trainId: string;
  trainName: string;
  sourceCode: string;
  sourceName: string;
  destinationCode: string;
  destinationName: string;
  scheduledDeparture: string;
  dataMode: DataMode;
}

export interface TrainTrackingProvider {
  readonly id: string;
  readonly dataMode: DataMode;
  searchTrains(query: string): Promise<TrainSearchSuggestion[]>;
  getTrainSchedule(trainNumber: string, journeyDate: string): Promise<TrainStationStatus[]>;
  getLiveStatus(trainNumber: string, journeyDate: string, now: number): Promise<TrainLiveStatus>;
  getRoute(trainNumber: string): Promise<[number, number][]>;
  getStationStatus(trainNumber: string, journeyDate: string, stationCode: string, now: number): Promise<TrainStationStatus | null>;
  getEstimatedArrival(trainNumber: string, journeyDate: string, now: number): Promise<{ eta: number | null; delayMinutes: number | null; label: string }>;
}



async function resolveTrainByNumber(trainNumber: string): Promise<Train | null> {
  const clean = trainNumber.trim();
  try {
    const all = (await catalog<Omit<Train, "id">>("trains")) as Train[];
    const hit = all.find((t) => t.number === clean) ?? all.find((t) => t.id === clean);
    if (hit) return hit;
  } catch {
    // Firestore unavailable
  }
  return null;
}

/** The route as drawn on the map: the real railway line, or drawn station to station when a place is not known. */
function buildPolyline(train: Train): [number, number][] {
  const track = trainTrack(train.stops);
  if (track) return track.poly;
  return routePath(
    train.stops.map((s) => {
      const c = getStationCoords(s.code);
      return { code: s.code, distanceKm: s.distanceKm, lat: c?.lat ?? null, lng: c?.lng ?? null };
    }),
  ).map(([lat, lng]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6))]);
}

/** In-memory cache shared across all users watching the same train. */
const statusCache = new Map<string, { at: number; value: TrainLiveStatus }>();
onInvalidate(() => statusCache.clear());
const CACHE_TTL_MS = 25_000;

export class TimetableTrainTrackingProvider implements TrainTrackingProvider {
  readonly id = "surya_timetable";
  readonly dataMode: DataMode = "SCHEDULE";

  async searchTrains(query: string): Promise<TrainSearchSuggestion[]> {
    const seen = new Set<string>();
    const results: TrainSearchSuggestion[] = [];
    const term = query.trim();

    if (term.length >= 2) {
      try {
        const dbMatches = await findTrains(term);
        for (const m of dbMatches) {
          seen.add(m.number);
          const src = getStation(m.from);
          const dst = getStation(m.to);
          results.push({
            trainNumber: m.number,
            trainId: m.id,
            trainName: m.name,
            sourceCode: m.from,
            sourceName: src?.name ?? m.from,
            destinationCode: m.to,
            destinationName: dst?.name ?? m.to,
            scheduledDeparture: "See schedule",
            dataMode: "SCHEDULE",
          });
        }
      } catch {
        // Firestore not reachable: return what we have
      }
    }

    return results.slice(0, 15);
  }

  async getTrainSchedule(trainNumber: string, journeyDate: string): Promise<TrainStationStatus[]> {
    const status = await this.getLiveStatus(trainNumber, journeyDate, Date.now());
    return status.stops;
  }

  async getRoute(trainNumber: string): Promise<[number, number][]> {
    const train = await resolveTrainByNumber(trainNumber);
    return train ? buildPolyline(train) : [];
  }

  async getLiveStatus(trainNumber: string, journeyDate: string, now: number): Promise<TrainLiveStatus> {
    // "auto" (or no date): the run on the move now, else the next one, as a journey that started yesterday
    // evening is still running after midnight.
    const auto = !journeyDate || journeyDate === "auto";
    let date = auto ? todayIST(now) : journeyDate;
    const cacheKey = `${this.id}:${trainNumber}:${auto ? "auto" : date}`;
    const cached = statusCache.get(cacheKey);
    if (cached && now - cached.at < CACHE_TTL_MS) return cached.value;

    let train = await resolveTrainByNumber(trainNumber);
    if (!train) {
      return {
        trainNumber,
        trainId: trainNumber,
        trainName: `Train ${trainNumber}`,
        journeyDate: date,
        source: { code: "--", name: "Unknown", lat: null, lng: null },
        destination: { code: "--", name: "Unknown", lat: null, lng: null },
        scheduledDeparture: null,
        expectedDeparture: null,
        scheduledArrival: null,
        expectedArrival: null,
        currentStationCode: null,
        currentStationName: null,
        currentSection: null,
        status: "DATA_UNAVAILABLE",
        delayMinutes: null,
        progressPercent: 0,
        distanceCoveredKm: null,
        distanceRemainingKm: null,
        totalDistanceKm: null,
        stationsCompleted: 0,
        stationsRemaining: 0,
        totalStations: 0,
        estimatedLatitude: null,
        estimatedLongitude: null,
        positionType: "UNKNOWN",
        speedKmh: null,
        speedSource: null,
        gps: null,
        nextStation: null,
        delayReason: null,
        delayUpdates: [],
        dataMode: "UNAVAILABLE",
        provider: this.id,
        providerMessage: `Train ${trainNumber} is not in the Surya Travels timetable. Please check the train number.`,
        lastUpdatedAt: now,
        stale: false,
        stops: [],
        routePolyline: [],
      };
    }

    const retimeFrom = await getRetimeFrom();
    // The run on the move now (an earlier start date than the one asked for when last night's run is still going).
    const liveStart = pickStartDate(train, now, retimeFrom);
    if (auto) date = liveStart;

    // If the train does not run on the requested date (e.g. before its first day of service, or not a running
    // weekday), show its next run instead of an empty page.
    let runNote: string | null = null;
    if (!runsOn(train, date) && train.serviceEndDate && date > train.serviceEndDate) {
      runNote = `${train.number} ${train.name} no longer runs after ${formatDateIST(train.serviceEndDate)}, following the Surya timetable change. Please search for another train on this route.`;
    } else if (!runsOn(train, date)) {
      for (let i = 1; i <= 14; i++) {
        const next = addDays(date, i);
        if (runsOn(train, next)) {
          runNote = `${train.number} does not run on ${formatDateIST(date)}. Showing its next run, starting ${formatDateIST(next)}.`;
          date = next;
          break;
        }
      }
    }

    // The timetable this run keeps (the faster Express timetable from its start date, once switched on).
    train = trainOn(train, date, retimeFrom);

    let delayMinutes = 0;
    let fromStation = train.stops[0]!.code;
    let cancelled = false;
    let reported: { minutes: number; reason: string | null; note: string | null; at: number | null } = { minutes: 0, reason: null, note: null, at: null };

    try {
      const [statusSnap, schedSnap] = await Promise.all([
        db().collection("trainRunStatus").doc(runStatusId(train.id, date)).get(),
        db().collection("schedules").doc(scheduleId("train", train.id, date)).get(),
      ]);
      if (statusSnap.exists) {
        const d = statusSnap.data() as { delayMinutes?: number; fromStation?: string; reason?: string | null; note?: string | null; reportedAt?: number };
        delayMinutes = Number(d.delayMinutes) || 0;
        fromStation = d.fromStation || fromStation;
        reported = { minutes: delayMinutes, reason: d.reason ?? null, note: d.note ?? null, at: d.reportedAt ?? null };
      }
      cancelled = schedSnap.data()?.cancelled === true;
    } catch {
      // Proceed with schedule-only DEMO mode
    }

    const runs = runsOn(train, date);
    const namedStops = train.stops.map((s) => {
      const st = getStation(s.code);
      return { ...s, name: st?.name ?? s.code, city: st?.city ?? "" };
    });
    let delayFromIndex = Math.max(0, namedStops.findIndex((s) => s.code === fromStation));
    // Everyday stops out on the line, unless Surya operations have recorded a delay for this run.
    const quietRun = runs && !cancelled && delayMinutes === 0 && !reported.at;
    const incidents = quietRun ? runIncidents(train.number, date, namedStops, namedStops[0]?.departure ?? null) : [];
    // Optional deterministic demo delays when DEMO_DELAYS_ENABLED=true and no real operations delay exists.
    if (delayMinutes === 0 && !reported.at && !incidents.length) {
      const demo = getDemoDelayForRun(train.number, date, namedStops.length);
      if (demo) {
        delayMinutes = demo.delayMinutes;
        delayFromIndex = demo.fromIndex;
        fromStation = namedStops[demo.fromIndex]?.code ?? fromStation;
        reported = { minutes: demo.delayMinutes, reason: demo.code, note: demo.note, at: now };
      }
    }
    // Line control: where this train waits for another one (crossing, giving way, line ahead busy).
    const linePlan = runs && !cancelled ? await runPlanFor(train.id, date, now) : null;
    // Cap each line-control hold to 30 min max so trains never show unrealistic 70m+ waits.
    const MAX_HOLD_MS = 30 * 60_000;
    const cappedHolds = (fromIdx: number) =>
      (linePlan?.holds ?? []).filter((h) => h.stopIndex >= fromIdx).map((h) => ({ ...h, minutes: Math.min(30, h.minutes), ms: Math.min(MAX_HOLD_MS, h.ms) }));
    // Waits that happen out on the line rather than in the station: the line ahead busy → the train leaves and
    // stops at a signal part way along; a crossing or overtaking train → it pulls into a halt's passing loop, when
    // the stretch has one. Other waits stay in the station.
    const lineHolds = new Map<number, LineHold>();
    for (const h of cappedHolds(0)) {
      if ((linePlan?.holds ?? []).filter((x) => x.stopIndex === h.stopIndex).length !== 1) continue;
      const a = namedStops[h.stopIndex];
      const b = namedStops[h.stopIndex + 1];
      if (!a || !b || b.code !== h.toCode) continue;
      const span = b.distanceKm - a.distanceKm;
      if (span < 4) continue;
      if (h.kind === "FOLLOWING") {
        lineHolds.set(h.stopIndex, { where: "SIGNAL", stop: { km: Math.round(Math.max(1, Math.min(span * 0.55, span - 3)) * 10) / 10, ms: h.ms }, code: null, name: null });
      } else if (h.kind === "CROSSING" || h.kind === "PRECEDENCE") {
        const loop = [...haltsBetween(a.code, b.code)].sort((x, y) => Math.abs(x.fraction - 0.5) - Math.abs(y.fraction - 0.5))[0];
        if (loop) lineHolds.set(h.stopIndex, { where: "LOOP", stop: { km: Math.round(span * loop.fraction * 10) / 10, ms: h.ms }, code: loop.code, name: getStation(loop.code)?.name ?? loop.code });
      }
    }
    // The everyday stops, on sections where line control has not already stopped the train.
    const incidentHolds: { stopIndex: number; ms: number }[] = [];
    for (const inc of incidents) {
      if (lineHolds.has(inc.stopIndex) || (linePlan?.holds ?? []).some((x) => x.stopIndex === inc.stopIndex)) continue;
      const a = namedStops[inc.stopIndex]!;
      const b = namedStops[inc.stopIndex + 1]!;
      const loop = inc.loop ? [...haltsBetween(a.code, b.code)].sort((x, y) => Math.abs(x.fraction - 0.5) - Math.abs(y.fraction - 0.5))[0] : undefined;
      const span = b.distanceKm - a.distanceKm;
      const km = loop ? Math.round(span * loop.fraction * 10) / 10 : inc.km;
      const ms = inc.minutes * 60_000;
      lineHolds.set(inc.stopIndex, { where: loop ? "LOOP" : "SIGNAL", stop: { km, ms }, code: loop?.code ?? null, name: loop ? getStation(loop.code)?.name ?? loop.code : null, incident: inc });
      incidentHolds.push({ stopIndex: inc.stopIndex, ms });
    }
    // Time lost on the way: a late start, slow running on a stretch, a longer halt. Never where line control or a
    // stop on the line already holds the train.
    const causes = quietRun ? runCauses(train.number, date, namedStops, namedStops[0]?.departure ?? null) : [];
    const busy = (i: number) => lineHolds.has(i) || (linePlan?.holds ?? []).some((x) => x.stopIndex === i);
    const usedCauses = causes.filter((c) => (c.kind === "LATE_START" ? true : !busy(c.stopIndex)));
    const causeHolds = usedCauses.map((c) => ({ stopIndex: c.stopIndex, ms: c.minutes * 60_000, section: c.kind === "SLOW" }));
    const lineStopsByArrival = new Map([...lineHolds].map(([i, l]) => [i + 1, l.stop]));
    // Slow running on a stretch: the train still runs, just slower, so the stretch takes longer.
    const slowByArrival = new Map(usedCauses.filter((c) => c.kind === "SLOW").map((c) => [c.stopIndex + 1, c.minutes * 60_000]));
    const withHolds = (rs: RunStop[], fromIdx: number, shown?: { incident: (i: number) => boolean; cause: (i: number) => boolean; hold: (i: number) => boolean }): RunStop[] => {
      const holds = [
        ...cappedHolds(fromIdx).filter((h) => !shown || shown.hold(h.stopIndex)),
        ...incidentHolds.filter((h) => h.stopIndex >= fromIdx && (!shown || shown.incident(h.stopIndex))),
        ...causeHolds.filter((h, ci) => h.stopIndex >= fromIdx && (!shown || shown.cause(ci))),
      ];
      if (!holds.length) return rs;
      const off = holdOffsets(rs.length, holds);
      // A wait out on the line delays arrival at the next station, not departure from this one.
      for (const h of holds) if (lineHolds.has(h.stopIndex) || ("section" in h && h.section)) off.dep[h.stopIndex]! -= h.ms;
      return rs.map((x, k) => ({ ...x, expArr: x.expArr === null ? null : x.expArr + off.arr[k]!, expDep: x.expDep === null ? null : x.expDep + off.dep[k]! }));
    };
    let runStops = runs
      ? applyEarlyRunning(
          withHolds(buildRunStops(date, namedStops, delayMinutes, delayFromIndex), 0),
          0,
          delayMinutes > 0 ? delayFromIndex : -1,
          lineStopsByArrival,
          (k) => earlyAllowanceMs(train.number, date, namedStops[k]?.code ?? ""),
          slowByArrival,
          (k) => departSlipMs(train.number, date, namedStops[k]?.code ?? ""),
        )
      : [];
    let state = computeRunState(runStops, now, cancelled || !runs);
    const delayMinutesBase = delayMinutes;

    // Live GPS from the train crew, when it is coming in: real position and speed, and the delay worked out from
    // where the train really is (it replaces the timetable estimate and any manually reported delay).
    const fix = runs && !cancelled ? await readTrainFix(train.id, date) : null;
    const fixAge = fix ? now - fix.at : Infinity;
    let gps: { lat: number; lng: number; speedKmh: number | null; accuracyM: number | null; heading: number | null; at: number; offRouteKm: number } | null = null;
    if (fix && fixAge <= TRAIN_GPS_FRESH_MS && (fix.accuracyM ?? 0) <= MAX_USABLE_ACCURACY_M && runStops.length > 1) {
      const proj = projectOnRoute(runStops, fix);
      if (proj && proj.offRouteKm <= 30) {
        const i = proj.segment;
        const a = runStops[i]!;
        const b = runStops[i + 1]!;
        const nearA = proj.t * Math.max(0.01, b.distanceKm - a.distanceKm) <= 0.5;
        const nearB = (1 - proj.t) * Math.max(0.01, b.distanceKm - a.distanceKm) <= 0.5;
        const slow = (fix.speedKmh ?? 0) < 5;
        const atIdx = slow && nearB ? i + 1 : slow && nearA ? i : -1;
        // Scheduled time at this point of the line, compared with when the fix was taken, gives the delay.
        let schedAt: number;
        if (atIdx >= 0) {
          const st = runStops[atIdx]!;
          schedAt = st.schDep ?? st.schArr ?? fix.at;
        } else {
          const dep = a.schDep ?? a.schArr!;
          const arr = b.schArr ?? b.schDep!;
          schedAt = dep + proj.t * (arr - dep);
        }
        const gpsDelay = Math.round((fix.at - schedAt) / 60_000);
        delayMinutes = gpsDelay;
        delayFromIndex = atIdx >= 0 ? atIdx : i + 1;
        // Waits still planned ahead of the train apply on top of where GPS says it is.
        runStops = withHolds(buildRunStops(date, namedStops, gpsDelay, delayFromIndex), delayFromIndex);
        const nextIdx = atIdx >= 0 ? atIdx + 1 : i + 1;
        const last = atIdx >= 0 ? atIdx : i;
        const isEnd = atIdx === runStops.length - 1;
        state = {
          ...state,
          phase: isEnd ? "COMPLETED" : atIdx >= 0 ? "AT_STATION" : "BETWEEN",
          lastIndex: last,
          nextIndex: isEnd ? -1 : nextIdx,
          fraction: atIdx >= 0 ? 0 : proj.t,
          kmCovered: atIdx >= 0 ? runStops[atIdx]!.distanceKm : proj.kmCovered,
          kmToNext: isEnd ? 0 : Math.max(0, runStops[nextIdx]!.distanceKm - (atIdx >= 0 ? runStops[atIdx]!.distanceKm : proj.kmCovered)),
          nextEta: isEnd ? null : runStops[nextIdx]!.expArr,
          stopStates: runStops.map((_, k) => (k < last || (k === last && atIdx < 0) ? "DEPARTED" : k === atIdx ? "ARRIVED" : "UPCOMING")),
        };
        gps = { lat: fix.lat, lng: fix.lng, speedKmh: fix.speedKmh, accuracyM: fix.accuracyM, heading: fix.heading, at: fix.at, offRouteKm: proj.offRouteKm };
      }
    }

    // Top-level delay reflects only what has ALREADY happened at the current/last station —
    // never inflate current delay with future planned holds or unreached demo delays.
    // Two exceptions show straight away: a delay measured from live GPS (it is where the train is now), and a
    // delay reported by Surya operations (a late start shows before the train leaves its first station).
    const lateAt = (x: RunStop | undefined) => (x ? Math.round(((x.expArr ?? x.expDep ?? 0) - (x.schArr ?? x.schDep ?? 0)) / 60_000) : 0);
    // Once the train has left a stop, how late it is there is how late it left (an early arrival does not count).
    const lateNow = (x: RunStop | undefined) =>
      x && state.phase === "BETWEEN" && x.expDep !== null && x.schDep !== null ? Math.round((x.expDep - x.schDep) / 60_000) : lateAt(x);
    const opsReported = reported.at !== null && reported.minutes > 0 && !reported.reason?.startsWith("DEMO_");
    if (gps) {
      // delayMinutes already holds the GPS-measured delay.
    } else if (opsReported && runs && !cancelled && state.phase !== "COMPLETED") {
      delayMinutes =
        state.lastIndex >= delayFromIndex
          ? lateNow(runStops[state.lastIndex])
          : Math.max(state.lastIndex >= 0 ? lateNow(runStops[state.lastIndex]) : 0, reported.minutes);
    } else if (runs && !cancelled && state.phase !== "COMPLETED") {
      if (state.lastIndex >= 0 && state.lastIndex >= delayFromIndex) {
        delayMinutes = lateNow(runStops[state.lastIndex]);
      } else if (state.lastIndex < delayFromIndex) {
        delayMinutes = 0;
      }
    }

    // An everyday stop on the line: when the train reaches it (or has passed it). The delay it causes shows from
    // the moment the train stops, as the lateness expected at the next station.
    const incidentAt = (i: number): number | null => {
      const l = lineHolds.get(i);
      const a = runStops[i];
      const b = runStops[i + 1];
      if (!l?.incident || !a || !b || a.expDep === null || b.expArr === null) return null;
      return a.expDep + lineStopArrivalMs(b.distanceKm - a.distanceKm, b.expArr - a.expDep, l.stop, false, isGhatSection(a.code, b.code));
    };
    const reachedIncidents = [...lineHolds.keys()]
      .filter((i) => lineHolds.get(i)!.incident && incidentAt(i) !== null && now >= incidentAt(i)!)
      .sort((x, y) => x - y);
    if (!gps && !opsReported && runs && !cancelled && state.phase === "BETWEEN" && reachedIncidents.includes(state.lastIndex)) {
      delayMinutes = Math.max(delayMinutes, lateAt(runStops[state.nextIndex]));
    }
    // Everything that cost this run time so far, oldest first: stops on the line, a late start, slow running, a
    // longer halt. The newest one with the train still late is the reason shown.
    const causeAt = (c: (typeof usedCauses)[number]): number | null => {
      const a = runStops[c.stopIndex];
      if (!a) return null;
      if (c.kind === "LATE_START") return a.schDep;
      if (c.kind === "DWELL") return a.expArr;
      return a.expDep; // slow running: from the moment it enters the stretch
    };
    const lostTime = [
      ...reachedIncidents.map((i) => {
        const inc = lineHolds.get(i)!.incident!;
        const a = runStops[i]!;
        const b = runStops[i + 1]!;
        return { at: incidentAt(i)!, code: inc.code, label: inc.label, note: `Between ${a.name} and ${b.name}: ${inc.note}`, minutes: inc.minutes, onLine: true, from: a, lateAfter: b };
      }),
      ...usedCauses.flatMap((c) => {
        const at = causeAt(c);
        if (at === null || now < at) return [];
        const a = runStops[c.stopIndex]!;
        const b = runStops[c.stopIndex + 1] ?? a;
        const where = c.kind === "SLOW" ? `Between ${a.name} and ${b.name}: ` : c.kind === "LATE_START" ? `${a.name}: ` : "";
        return [{ at, code: c.code, label: c.label, note: `${where}${c.note}`, minutes: c.minutes, onLine: false, from: a, lateAfter: c.kind === "DWELL" || c.kind === "LATE_START" ? a : b }];
      }),
    ].sort((x, y) => x.at - y.at);

    // What passengers are told: delays show only once they have happened. A stop on the line, slow running, a late
    // start or a longer halt still ahead is not known yet, so expected times further on leave it out (the train
    // itself, on the map and the timeline, runs as it really does). Small slips at the platform show only once they
    // happen too.
    // A wait line control has planned shows once the train is waiting: in the station when it gets there, out on
    // the line when it stops at the signal or in the loop.
    const lineStopAt = (i: number): number | null => {
      const l = lineHolds.get(i);
      const a = runStops[i];
      const b = runStops[i + 1];
      if (!l || !a || !b || a.expDep === null || b.expArr === null) return null;
      return a.expDep + lineStopArrivalMs(b.distanceKm - a.distanceKm, b.expArr - a.expDep, l.stop, false, isGhatSection(a.code, b.code));
    };
    const holdShown = (i: number): boolean => {
      if (lineHolds.has(i)) { const at = lineStopAt(i); return at !== null && now >= at; }
      const x = runStops[i];
      const at = x ? (x.expArr ?? x.schDep) : null;
      return at !== null && now >= at;
    };
    const shownCause = new Set(usedCauses.map((c, ci) => ({ c, ci })).filter(({ c }) => { const at = causeAt(c); return at !== null && now >= at; }).map(({ ci }) => ci));
    const shownIncident = new Set(reachedIncidents);
    const arrivedBy = (k: number) => { const x = runStops[k]; return Boolean(x && x.expArr !== null && x.expArr <= now); };
    const forecastStops: RunStop[] =
      gps || !runs || cancelled || runStops.length < 2
        ? runStops
        : applyEarlyRunning(
            withHolds(buildRunStops(date, namedStops, delayMinutesBase, delayFromIndex), 0, { incident: (i) => shownIncident.has(i), cause: (ci) => shownCause.has(ci), hold: holdShown }),
            0,
            delayMinutesBase > 0 ? delayFromIndex : -1,
            new Map([...lineStopsByArrival].filter(([k]) => (lineHolds.get(k - 1)?.incident ? shownIncident.has(k - 1) : holdShown(k - 1)))),
            (k) => { const e = earlyAllowanceMs(train.number, date, namedStops[k]?.code ?? ""); return arrivedBy(k) ? e : Math.max(0, e); },
            new Map([...slowByArrival].filter(([k]) => usedCauses.some((c, ci) => c.kind === "SLOW" && c.stopIndex === k - 1 && shownCause.has(ci)))),
            (k) => ((runStops[k]?.schDep ?? Infinity) <= now ? departSlipMs(train.number, date, namedStops[k]?.code ?? "") : 0),
          );
    // A stop's expected times as passengers see them: what really happened once it has, the forecast before.
    const shownAt = (k: number): RunStop => {
      const truth = runStops[k]!;
      const fc = forecastStops[k] ?? truth;
      const stState = state.stopStates[k];
      if (stState !== "UPCOMING") return { ...truth, expDep: stState === "DEPARTED" ? truth.expDep : fc.expDep };
      // A station still ahead is expected no later than its booked time plus how late the train already is: time it
      // may still lose on the way is not known until it is lost.
      const known = Math.max(0, delayMinutes) * 60_000;
      const expArr = fc.expArr !== null && truth.schArr !== null ? Math.min(fc.expArr, truth.schArr + known) : fc.expArr;
      const expDep = fc.expDep !== null && truth.schDep !== null ? Math.max(truth.schDep, Math.min(fc.expDep, truth.schDep + known)) : fc.expDep;
      return { ...truth, expArr, expDep };
    };

    let liveStatus: TrainLiveRunStatus = "NOT_STARTED";
    if (!runs || cancelled) liveStatus = "CANCELLED";
    else if (state.phase === "COMPLETED") liveStatus = "COMPLETED";
    else if (state.phase === "NOT_STARTED") liveStatus = "NOT_STARTED";
    else if (state.phase === "AT_STATION") liveStatus = "REACHED_STATION";
    else if (delayMinutes > 0) liveStatus = "RUNNING_LATE";
    else liveStatus = "ON_TIME";

    // Where the train is on its section by the speed profile (it picks up, cruises, brakes, and stands at a signal
    // or in a loop when it has to), not just in proportion to the time.
    let motionNow: ReturnType<typeof sectionMotionWithStop> | null = null;
    if (!gps && state.phase === "BETWEEN" && state.lastIndex >= 0 && state.nextIndex >= 0) {
      const a = runStops[state.lastIndex]!;
      const b = runStops[state.nextIndex]!;
      const span = b.distanceKm - a.distanceKm;
      const dur = (b.expArr ?? 0) - (a.expDep ?? 0);
      if (dur > 0 && a.expDep && span > 0) {
        motionNow = sectionMotionWithStop(span, dur, now - a.expDep, false, isGhatSection(a.code, b.code), lineHolds.get(state.lastIndex)?.stop);
        state = { ...state, fraction: motionNow.km / span, kmCovered: Math.round(a.distanceKm + motionNow.km), kmToNext: Math.max(0, Math.round(span - motionNow.km)) };
      }
    }

    const track = trainTrack(train.stops);
    let estLat: number | null = null;
    let estLng: number | null = null;
    let positionType: TrainPositionType = "UNKNOWN";
    let currentStationCode: string | null = null;
    let currentStationName: string | null = null;
    let currentSection: string | null = null;

    if (state.phase === "AT_STATION" && state.lastIndex >= 0) {
      const st = runStops[state.lastIndex]!;
      const c = trackStation(st.code);
      currentStationCode = st.code;
      currentStationName = st.name;
      if (c) {
        estLat = c.lat;
        estLng = c.lng;
        positionType = "STATION_ESTIMATE";
      }
    } else if (gps && state.phase === "BETWEEN") {
      const a = runStops[state.lastIndex]!;
      const b = runStops[state.nextIndex]!;
      currentStationCode = a.code;
      currentStationName = a.name;
      currentSection = `${a.name} (${a.code}) → ${b.name} (${b.code})`;
    } else if (state.phase === "BETWEEN" && state.lastIndex >= 0 && state.nextIndex >= 0) {
      const a = runStops[state.lastIndex]!;
      const b = runStops[state.nextIndex]!;
      currentStationCode = a.code;
      currentStationName = a.name;
      currentSection = `${a.name} (${a.code}) → ${b.name} (${b.code})`;
      const ca = trackStation(a.code);
      const cb = trackStation(b.code);
      if (track) {
        const p = trackPoint(track, a.distanceKm + state.fraction * (b.distanceKm - a.distanceKm));
        estLat = p.lat;
        estLng = p.lng;
        positionType = "SECTION_ESTIMATE";
      } else if (ca && cb) {
        // On the drawn track, so on a ghat the train follows the bends.
        const [lat, lng] = pointOnSection(a.code, b.code, [ca.lat, ca.lng], [cb.lat, cb.lng], b.distanceKm - a.distanceKm, state.fraction * (b.distanceKm - a.distanceKm));
        estLat = Number(lat.toFixed(6));
        estLng = Number(lng.toFixed(6));
        positionType = "SECTION_ESTIMATE";
      }
    } else if (state.phase === "COMPLETED" && runStops.length > 0) {
      const last = runStops[runStops.length - 1]!;
      const c = trackStation(last.code);
      currentStationCode = last.code;
      currentStationName = last.name;
      if (c) {
        estLat = c.lat;
        estLng = c.lng;
        positionType = "STATION_ESTIMATE";
      }
    } else if (state.phase === "NOT_STARTED" && runStops.length > 0) {
      const first = runStops[0]!;
      const c = trackStation(first.code);
      currentStationCode = first.code;
      currentStationName = first.name;
      if (c) {
        estLat = c.lat;
        estLng = c.lng;
        positionType = "STATION_ESTIMATE";
      }
    }

    if (gps) {
      estLat = gps.lat;
      estLng = gps.lng;
      positionType = "GPS";
    }

    // Speed: the train's own GPS speed when live; otherwise the timetable's average speed on the current section
    // (0 while halted at a station).
    let speedKmh: number | null = null;
    let speedSource: TrainLiveStatus["speedSource"] = null;
    if (gps) {
      speedKmh = state.phase === "AT_STATION" ? 0 : gps.speedKmh;
      speedSource = "GPS";
    } else if (state.phase === "BETWEEN" && state.lastIndex >= 0 && state.nextIndex >= 0) {
      // Same speed profile the tracking page uses: picks up, cruises, brakes; ghats slower; 0 while stopped on the line.
      speedKmh = motionNow ? motionNow.speedKmh : null;
      speedSource = "TIMETABLE";
    } else if (state.phase === "AT_STATION") {
      speedKmh = 0;
      speedSource = "TIMETABLE";
    }
    const next = state.nextIndex >= 0 ? shownAt(state.nextIndex) : undefined;
    const recorded = runs && !cancelled ? await delayUpdates(train.id, date) : [];
    // Each everyday stop the train has reached, newest first with the recorded updates.
    const lateLeaving = (x: RunStop) => Math.round(((x.expDep ?? x.expArr ?? 0) - (x.schDep ?? x.schArr ?? 0)) / 60_000);
    const updates = [
      ...recorded,
      ...lostTime.map((e) => ({
        at: e.at,
        delayMinutes: Math.max(0, e.lateAfter === e.from ? lateLeaving(e.from) : lateAt(e.lateAfter)),
        reason: e.code,
        reasonLabel: e.label,
        note: e.note,
        ...(e.onLine ? { stopMinutes: e.minutes } : { lostMinutes: e.minutes }),
        fromStation: e.from.code,
        fromName: e.from.name,
      })),
    ].sort((x, y) => y.at - x.at);
    // A wait planned by line control explains a delay that operations have not given a reason for.
    function holdReason() {
      const holds = (linePlan?.holds ?? []).filter((h) => holdShown(h.stopIndex));
      if (!holds.length) return null;
      const from = Math.max(0, state.lastIndex);
      const h = holds.find((x) => x.stopIndex >= from) ?? holds[holds.length - 1]!;
      const at = getStation(h.code)?.name ?? h.code;
      const waits = holds.filter((x) => x.stopIndex >= from).length > 1 ? ` (${holds.filter((x) => x.stopIndex >= from).length} waits ahead)` : "";
      const l = lineHolds.get(h.stopIndex);
      const to = getStation(h.toCode)?.name ?? h.toCode;
      const where = !l ? `at ${at}` : l.where === "SIGNAL" ? `at a signal between ${at} and ${to}` : `in the passing loop at ${l.name}`;
      return { code: h.kind, label: l ? lineHoldLabel(l, h.kind) : HOLD_LABELS[h.kind], note: `${l ? "Stops" : "Waits"} ${Math.min(30, h.minutes)} min ${where} for ${h.other.number} ${h.other.name}${waits}`, reportedAt: null, fromStation: h.code, fromName: at };
    }
    // Why the train is late: the reason Surya operations recorded. A delay seen only from GPS has no reason yet.
    const demoSpec = reported.reason?.startsWith("DEMO_") ? getDemoDelayForRun(train.number, date, namedStops.length) : null;
    const lastLost = lostTime.length ? lostTime[lostTime.length - 1]! : null;
    const delayReason =
      delayMinutes > 0
        ? lastLost && !gps && !opsReported
          ? {
              code: lastLost.code,
              label: lastLost.label,
              note: `${lastLost.onLine ? `Stopped ${lastLost.minutes} min` : `Lost ${lastLost.minutes} min`}. ${lastLost.note}`,
              reportedAt: null,
              fromStation: lastLost.from.code,
              fromName: lastLost.from.name,
            }
          : demoSpec
          ? { code: demoSpec.code, label: demoSpec.label, note: demoSpec.note, reportedAt: reported.at, fromStation, fromName: getStation(fromStation)?.name ?? fromStation }
          : reported.minutes > 0 && reported.reason
          ? { code: reported.reason, label: reasonLabel(reported.reason) ?? reported.reason, note: reported.note, reportedAt: reported.at, fromStation, fromName: getStation(fromStation)?.name ?? fromStation }
          : holdReason() ?? { code: null, label: null, note: reported.note, reportedAt: reported.at, fromStation: null, fromName: null }
        : null;

    // Halts this train runs through (only Local trains stop at them): placed on the stretch by distance, with the
    // time the train gets to the halt and the time it clears it, on the same speed curve the live position uses.
    const passThroughAfter = (idx: number): NonNullable<TrainStationStatus["passThrough"]> => {
      const started = idx <= state.lastIndex;
      const a = started ? runStops[idx] : forecastStops[idx];
      const b = started ? runStops[idx + 1] : forecastStops[idx + 1];
      if (!a || !b) return [];
      const at = (x: number | null, y: number | null, f: number) => (x !== null && y !== null ? Math.round(x + (y - x) * f) : null);
      return haltsBetween(a.code, b.code).map((h) => {
        const st = getStation(h.code);
        // On this stretch's drawn track (so a halt on a ghat sits on its bends).
        const ca = trackStation(a.code);
        const cb = trackStation(b.code);
        const span = b.distanceKm - a.distanceKm;
        const p = !track && ca && cb && span > 0 ? pointOnSection(a.code, b.code, [ca.lat, ca.lng], [cb.lat, cb.lng], span, h.fraction * span) : null;
        const coords = p ? { lat: Number(p[0].toFixed(6)), lng: Number(p[1].toFixed(6)) } : track ? trackPoint(track, a.distanceKm + span * h.fraction) : getStationCoords(h.code);
        const km = Math.round((a.distanceKm + (b.distanceKm - a.distanceKm) * h.fraction) * 10) / 10;
        const into = km - a.distanceKm;
        const ghat = isGhatSection(a.code, b.code);
        const ls = lineHolds.get(idx)?.stop ?? null;
        const late = (delayMinutes ?? 0) > 0 && !ls;
        // The train clears the halt's platform about 600 m after reaching it.
        const timeAt = (from: number | null, to: number | null, dkm: number, real: boolean) =>
          from !== null && to !== null && to > from ? from + elapsedAtKm(span, to - from, dkm, real && late, ghat, real ? ls : null) : null;
        const expFrom = a.expDep ?? a.expArr;
        const expTo = b.expArr ?? b.expDep;
        const schFrom = a.schDep ?? a.schArr;
        const schTo = b.schArr ?? b.schDep;
        const expectedPass = timeAt(expFrom, expTo, into, true) ?? at(expFrom, expTo, h.fraction);
        const expectedLeave = timeAt(expFrom, expTo, Math.min(span, into + 0.6), true) ?? expectedPass;
        const scheduledPass = timeAt(schFrom, schTo, into, false) ?? at(schFrom, schTo, h.fraction);
        const scheduledLeave = timeAt(schFrom, schTo, Math.min(span, into + 0.6), false) ?? scheduledPass;
        const passed =
          state.phase === "COMPLETED" ||
          state.lastIndex > idx ||
          (state.lastIndex === idx && state.phase === "BETWEEN" && state.kmCovered >= km) ||
          (state.lastIndex === idx && expectedPass !== null && now >= expectedPass);
        return {
          code: h.code,
          name: st?.name ?? h.code,
          lat: coords?.lat ?? null,
          lng: coords?.lng ?? null,
          distanceKm: km,
          scheduledPass,
          scheduledLeave,
          expectedPass,
          expectedLeave,
          passed,
        };
      });
    };

    const stops: TrainStationStatus[] = runStops.map((rs, idx) => {
      const coords = trackStation(rs.code);
      const stState = state.stopStates[idx];
      const status: TrainStationStatus["status"] =
        idx === state.lastIndex && (state.phase === "AT_STATION" || state.phase === "BETWEEN")
          ? "CURRENT"
          : stState === "DEPARTED" || (state.phase === "COMPLETED" && idx === runStops.length - 1)
          ? "COMPLETED"
          : "UPCOMING";

      return {
        code: rs.code,
        name: rs.name,
        city: rs.city,
        lat: coords?.lat ?? null,
        lng: coords?.lng ?? null,
        distanceKm: rs.distanceKm,
        day: rs.day,
        scheduledArrival: rs.schArr,
        actualArrival: stState !== "UPCOMING" ? rs.expArr : null,
        scheduledDeparture: rs.schDep,
        actualDeparture: stState === "DEPARTED" ? rs.expDep : null,
        expectedArrival: shownAt(idx).expArr,
        expectedDeparture: shownAt(idx).expDep,
        // How the train really runs (the live position follows these); the expected times above are what is known now.
        runArrival: rs.expArr,
        runDeparture: rs.expDep,
        haltMinutes: rs.schArr && rs.schDep ? Math.round((rs.schDep - rs.schArr) / 60_000) : null,
        delayMinutes: lateAt(shownAt(idx)),
        status,
        hold: (() => {
          const h = linePlan?.holds.find((x) => x.stopIndex === idx);
          return h && !lineHolds.has(idx) && holdShown(idx) ? { minutes: Math.min(30, h.minutes), kind: h.kind, label: HOLD_LABELS[h.kind], toCode: h.toCode, otherNumber: h.other.number, otherName: h.other.name } : null;
        })(),
        lineStop: (() => {
          const l = lineHolds.get(idx);
          const h = linePlan?.holds.find((x) => x.stopIndex === idx);
          const b = runStops[idx + 1];
          if (!l || (!h && !l.incident) || !b || rs.expDep === null || b.expArr === null) return null;
          // An everyday stop shows from the moment the train stops there, not before.
          if (l.incident ? !shownIncident.has(idx) : !holdShown(idx)) return null;
          const at = rs.expDep + lineStopArrivalMs(b.distanceKm - rs.distanceKm, b.expArr - rs.expDep, l.stop, false, isGhatSection(rs.code, b.code));
          return {
            where: l.where,
            km: Math.round((rs.distanceKm + l.stop.km) * 10) / 10,
            sectionKm: l.stop.km,
            code: l.code,
            name: l.name,
            minutes: Math.round(l.stop.ms / 60_000),
            ms: l.stop.ms,
            kind: l.incident ? "INCIDENT" : h!.kind,
            label: l.incident ? l.incident.label : lineHoldLabel(l, h!.kind),
            note: l.incident ? l.incident.note : null,
            otherNumber: l.incident ? "" : h!.other.number,
            otherName: l.incident ? "" : h!.other.name,
            from: at,
            until: at + l.stop.ms,
          };
        })(),
        // A stop on the line the train will make but nobody knows of yet: only where it is (for the moving train).
        motionStop: (() => {
          const l = lineHolds.get(idx);
          const hidden = l && (l.incident ? !shownIncident.has(idx) : !holdShown(idx));
          return l && hidden ? { sectionKm: l.stop.km, ms: l.stop.ms } : null;
        })(),
        slowRunning: (() => {
          const ci = usedCauses.findIndex((x) => x.kind === "SLOW" && x.stopIndex === idx);
          const c = usedCauses[ci];
          return c && shownCause.has(ci) ? { label: c.label, minutes: c.minutes } : null;
        })(),
        passThrough: passThroughAfter(idx),
        passes: (linePlan?.passes ?? []).filter((x) => x.stopIndex === idx).map((x) => ({ kind: x.kind, at: x.at, otherNumber: x.other.number, otherName: x.other.name })),
      };
    });

    const first = runStops[0];
    const last = runStops[runStops.length - 1];
    const s0 = train.stops[0]!;
    const sLast = train.stops[train.stops.length - 1]!;
    const srcCoords = trackStation(s0.code);
    const dstCoords = trackStation(sLast.code);
    const completedCount = stops.filter((s) => s.status === "COMPLETED").length;

    const value: TrainLiveStatus = {
      trainNumber: train.number,
      trainId: train.id,
      trainName: train.name,
      journeyDate: date,
      source: { code: s0.code, name: getStation(s0.code)?.name ?? s0.code, lat: srcCoords?.lat ?? null, lng: srcCoords?.lng ?? null },
      destination: { code: sLast.code, name: getStation(sLast.code)?.name ?? sLast.code, lat: dstCoords?.lat ?? null, lng: dstCoords?.lng ?? null },
      scheduledDeparture: first?.schDep ?? null,
      expectedDeparture: first ? shownAt(0).expDep : null,
      scheduledArrival: last?.schArr ?? null,
      expectedArrival: last ? shownAt(runStops.length - 1).expArr : null,
      currentStationCode,
      currentStationName,
      currentSection,
      status: liveStatus,
      delayMinutes,
      progressPercent: state.kmTotal > 0 ? Math.min(100, Math.round((state.kmCovered / state.kmTotal) * 100)) : 0,
      distanceCoveredKm: state.kmTotal > 0 ? state.kmCovered : null,
      distanceRemainingKm: state.kmTotal > 0 ? Math.max(0, state.kmTotal - state.kmCovered) : null,
      totalDistanceKm: state.kmTotal > 0 ? state.kmTotal : null,
      stationsCompleted: completedCount,
      stationsRemaining: Math.max(0, stops.length - completedCount),
      totalStations: stops.length,
      estimatedLatitude: estLat,
      estimatedLongitude: estLng,
      positionType,
      speedKmh,
      speedSource,
      gps: gps ? { accuracyM: gps.accuracyM, heading: gps.heading, updatedAt: gps.at } : null,
      delayReason,
      delayUpdates: updates,
      nextStation: next && state.phase !== "COMPLETED" ? { code: next.code, name: next.name, eta: next.expArr, kmAway: Math.round(Math.max(0, next.distanceKm - state.kmCovered) * 10) / 10 } : null,
      dataMode: gps ? "LIVE" : "SCHEDULE",
      provider: this.id,
      providerMessage:
        (runNote ? runNote + " " : "") +
        (gps
          ? `Live GPS from the train, updated ${Math.max(0, Math.round((now - gps.at) / 1000))} s ago${gps.accuracyM !== null ? ` (accurate to about ${gps.accuracyM} m)` : ""}. Delay and arrival times are worked out from the train's real position.`
          : fix && fixAge < 60 * 60_000 && runs && !cancelled
            ? `GPS from the train was last received ${Math.round(fixAge / 60_000)} min ago (no signal now, e.g. in a ghat section or tunnel). Showing the timetable estimate until it returns.`
            : ""),
      lastUpdatedAt: now,
      stale: false,
      stops,
      routePolyline: track?.poly ?? buildPolyline(train),
      trackAnchors: track?.anchors,
      trackMarks: track?.marks,
      liveRunDate: liveStart < date ? liveStart : null,
      featured: train.featured === true,
    };

    statusCache.set(cacheKey, { at: gps ? now - CACHE_TTL_MS + 4_000 : now, value });
    return value;
  }

  async getStationStatus(trainNumber: string, journeyDate: string, stationCode: string, now: number): Promise<TrainStationStatus | null> {
    const status = await this.getLiveStatus(trainNumber, journeyDate, now);
    return status.stops.find((s) => s.code === stationCode.toUpperCase()) ?? null;
  }

  async getEstimatedArrival(trainNumber: string, journeyDate: string, now: number) {
    const status = await this.getLiveStatus(trainNumber, journeyDate, now);
    return {
      eta: status.expectedArrival,
      delayMinutes: status.delayMinutes,
      label: status.dataMode === "SCHEDULE" ? "Estimated from timetable (DEMO)" : "Provider ETA",
    };
  }
}

/**
 * Adapter for a licensed/authorized railway enquiry API (e.g. IRCTC Train Information Enquiry Service
 * or an approved partner). Credentials live strictly in Render environment variables.
 * Never scrapes NTES or Where is my Train.
 */
export class AuthorizedTrainTrackingProvider implements TrainTrackingProvider {
  readonly id = "authorized_railway_api";
  readonly dataMode: DataMode = "LIVE";

  private get baseUrl() {
    return (process.env.TRAIN_TRACKING_API_BASE_URL ?? "").replace(/\/+$/, "");
  }
  private get apiKey() {
    return process.env.TRAIN_TRACKING_API_KEY ?? "";
  }
  get configured() {
    return Boolean(this.baseUrl && this.apiKey);
  }

  async searchTrains(query: string): Promise<TrainSearchSuggestion[]> {
    if (!this.configured) return [];
    const res = await fetch(`${this.baseUrl}/trains/search?q=${encodeURIComponent(query)}`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { results?: TrainSearchSuggestion[] };
    return (data.results ?? []).map((r) => ({ ...r, dataMode: "LIVE" as const }));
  }

  async getTrainSchedule(trainNumber: string, journeyDate: string): Promise<TrainStationStatus[]> {
    const status = await this.getLiveStatus(trainNumber, journeyDate, Date.now());
    return status.stops;
  }

  async getRoute(trainNumber: string): Promise<[number, number][]> {
    if (!this.configured) return [];
    const res = await fetch(`${this.baseUrl}/trains/${encodeURIComponent(trainNumber)}/route`, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { polyline?: [number, number][] };
    return data.polyline ?? [];
  }

  async getLiveStatus(trainNumber: string, journeyDate: string, now: number): Promise<TrainLiveStatus> {
    if (!this.configured) {
      return {
        trainNumber,
        trainId: trainNumber,
        trainName: `Train ${trainNumber}`,
        journeyDate,
        source: { code: "--", name: "Unavailable", lat: null, lng: null },
        destination: { code: "--", name: "Unavailable", lat: null, lng: null },
        scheduledDeparture: null,
        expectedDeparture: null,
        scheduledArrival: null,
        expectedArrival: null,
        currentStationCode: null,
        currentStationName: null,
        currentSection: null,
        status: "DATA_UNAVAILABLE",
        delayMinutes: null,
        progressPercent: 0,
        distanceCoveredKm: null,
        distanceRemainingKm: null,
        totalDistanceKm: null,
        stationsCompleted: 0,
        stationsRemaining: 0,
        totalStations: 0,
        estimatedLatitude: null,
        estimatedLongitude: null,
        positionType: "UNKNOWN",
        speedKmh: null,
        speedSource: null,
        gps: null,
        nextStation: null,
        delayReason: null,
        delayUpdates: [],
        dataMode: "UNAVAILABLE",
        provider: this.id,
        providerMessage: "Authorized railway API credentials are not configured on Render (TRAIN_TRACKING_API_BASE_URL / TRAIN_TRACKING_API_KEY).",
        lastUpdatedAt: now,
        stale: true,
        stops: [],
        routePolyline: [],
      };
    }

    const cacheKey = `${this.id}:${trainNumber}:${journeyDate}`;
    const cached = statusCache.get(cacheKey);
    if (cached && now - cached.at < 45_000) return cached.value;

    const res = await fetch(
      `${this.baseUrl}/trains/${encodeURIComponent(trainNumber)}/status?date=${encodeURIComponent(journeyDate)}`,
      { headers: { Authorization: `Bearer ${this.apiKey}` }, signal: AbortSignal.timeout(10_000) },
    );
    if (!res.ok) {
      throw new Error(`Authorized railway provider returned HTTP ${res.status}`);
    }
    const payload = (await res.json()) as TrainLiveStatus;
    const normalized: TrainLiveStatus = { ...payload, dataMode: "LIVE", provider: this.id, lastUpdatedAt: now };
    statusCache.set(cacheKey, { at: now, value: normalized });
    return normalized;
  }

  async getStationStatus(trainNumber: string, journeyDate: string, stationCode: string, now: number) {
    const status = await this.getLiveStatus(trainNumber, journeyDate, now);
    return status.stops.find((s) => s.code === stationCode.toUpperCase()) ?? null;
  }

  async getEstimatedArrival(trainNumber: string, journeyDate: string, now: number) {
    const status = await this.getLiveStatus(trainNumber, journeyDate, now);
    return { eta: status.expectedArrival, delayMinutes: status.delayMinutes, label: "Authorized provider ETA" };
  }
}

export function getTrainTrackingProvider(): TrainTrackingProvider {
  const mode = (process.env.TRAIN_TRACKING_PROVIDER ?? "authorized").toLowerCase();
  if (mode === "timetable" && process.env.ALLOW_TIMETABLE_ESTIMATES === "true") {
    return new TimetableTrainTrackingProvider();
  }
  return new AuthorizedTrainTrackingProvider();
}

/** Drops cached live status for one train so the next request (and socket push) uses the newest GPS fix. */
export function forgetTrainStatus(trainNumber: string): void {
  for (const k of [...statusCache.keys()]) if (k.split(":")[1] === trainNumber) statusCache.delete(k);
}
