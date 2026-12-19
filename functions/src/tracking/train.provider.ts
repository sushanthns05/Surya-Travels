import { db } from "../lib/firebase";
import { buildRunStops, computeRunState, getStation, runsOn, todayIST, type Train } from "../shared";
import { findTrains, runStatusId } from "../trains/tracking";
import { scheduleId } from "../trains/service";
import { getStationCoords, interpolatePoint } from "./geo";
import type { DataMode, TrainLiveRunStatus, TrainLiveStatus, TrainPositionType, TrainStationStatus } from "./types";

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

/** Static, deterministic demo trains so the tracking experience works even before Firestore catalog seeding. */
const BUILTIN_DEMO_TRAINS: Train[] = [
  {
    id: "demo-12007",
    number: "12007",
    name: "Shatabdi Express (Demo)",
    type: "SHATABDI",
    active: true,
    isDemo: true,
    runningDays: [0, 1, 2, 3, 4, 5, 6],
    classes: ["CC", "EC"],
    stops: [
      { code: "MAS", arrival: null, departure: "06:00", dayOffset: 0, distanceKm: 0, haltMin: 0 },
      { code: "KPD", arrival: "07:43", departure: "07:45", dayOffset: 0, distanceKm: 130, haltMin: 2 },
      { code: "BWT", arrival: "09:48", departure: "09:50", dayOffset: 0, distanceKm: 292, haltMin: 2 },
      { code: "SBC", arrival: "10:45", departure: "10:50", dayOffset: 0, distanceKm: 362, haltMin: 5 },
      { code: "MYA", arrival: "12:08", departure: "12:10", dayOffset: 0, distanceKm: 455, haltMin: 2 },
      { code: "MYS", arrival: "13:00", departure: null, dayOffset: 0, distanceKm: 500, haltMin: 0 },
    ],
  } as unknown as Train,
  {
    id: "demo-16515",
    number: "16515",
    name: "Karwar Express (Demo)",
    type: "EXPRESS",
    active: true,
    isDemo: true,
    runningDays: [0, 1, 2, 3, 4, 5, 6],
    classes: ["SL", "3A", "2A"],
    stops: [
      { code: "YPR", arrival: null, departure: "07:10", dayOffset: 0, distanceKm: 0, haltMin: 0 },
      { code: "HAS", arrival: "09:50", departure: "09:55", dayOffset: 0, distanceKm: 185, haltMin: 5 },
      { code: "SKLR", arrival: "11:00", departure: "11:10", dayOffset: 0, distanceKm: 227, haltMin: 10 },
      { code: "MAJN", arrival: "16:30", departure: "16:40", dayOffset: 0, distanceKm: 357, haltMin: 10 },
      { code: "UD", arrival: "18:05", departure: "18:07", dayOffset: 0, distanceKm: 432, haltMin: 2 },
      { code: "KAWR", arrival: "21:45", departure: null, dayOffset: 0, distanceKm: 615, haltMin: 0 },
    ],
  } as unknown as Train,
  {
    id: "demo-12951",
    number: "12951",
    name: "Mumbai Rajdhani (Demo)",
    type: "RAJDHANI",
    active: true,
    isDemo: true,
    runningDays: [0, 1, 2, 3, 4, 5, 6],
    classes: ["3A", "2A", "1A"],
    stops: [
      { code: "MMCT", arrival: null, departure: "17:00", dayOffset: 0, distanceKm: 0, haltMin: 0 },
      { code: "ST", arrival: "19:43", departure: "19:48", dayOffset: 0, distanceKm: 263, haltMin: 5 },
      { code: "BRC", arrival: "21:14", departure: "21:24", dayOffset: 0, distanceKm: 393, haltMin: 10 },
      { code: "NDLS", arrival: "08:32", departure: null, dayOffset: 1, distanceKm: 1384, haltMin: 0 },
    ],
  } as unknown as Train,
];

function matchBuiltinTrains(q: string): Train[] {
  const term = q.trim().toLowerCase();
  if (!term) return BUILTIN_DEMO_TRAINS;
  return BUILTIN_DEMO_TRAINS.filter((t) => {
    const src = getStation(t.stops[0]!.code);
    const dst = getStation(t.stops[t.stops.length - 1]!.code);
    return (
      t.number.toLowerCase().includes(term) ||
      t.name.toLowerCase().includes(term) ||
      (src?.code.toLowerCase().includes(term) ?? false) ||
      (src?.name.toLowerCase().includes(term) ?? false) ||
      (src?.city.toLowerCase().includes(term) ?? false) ||
      (dst?.code.toLowerCase().includes(term) ?? false) ||
      (dst?.name.toLowerCase().includes(term) ?? false) ||
      (dst?.city.toLowerCase().includes(term) ?? false)
    );
  });
}

async function resolveTrainByNumber(trainNumber: string): Promise<Train | null> {
  const clean = trainNumber.trim();
  try {
    const snap = await db().collection("trains").where("number", "==", clean).limit(1).get();
    if (!snap.empty) {
      const d = snap.docs[0]!;
      return { id: d.id, ...(d.data() as Omit<Train, "id">) };
    }
    const byId = await db().collection("trains").doc(clean).get();
    if (byId.exists) {
      return { id: byId.id, ...(byId.data() as Omit<Train, "id">) };
    }
  } catch {
    // Firestore unavailable; fall through to builtin demo catalog
  }
  return BUILTIN_DEMO_TRAINS.find((t) => t.number === clean || t.id === clean) ?? null;
}

function buildPolyline(train: Train): [number, number][] {
  const pts: [number, number][] = [];
  for (const s of train.stops) {
    const c = getStationCoords(s.code);
    if (c) pts.push([c.lat, c.lng]);
  }
  return pts;
}

/** In-memory cache shared across all users watching the same train. */
const statusCache = new Map<string, { at: number; value: TrainLiveStatus }>();
const CACHE_TTL_MS = 25_000;

export class DemoTrainTrackingProvider implements TrainTrackingProvider {
  readonly id = "demo_timetable";
  readonly dataMode: DataMode = "DEMO";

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
            dataMode: "DEMO",
          });
        }
      } catch {
        // Fallback to builtin demo trains if Firestore isn't ready
      }
    }

    for (const t of matchBuiltinTrains(term)) {
      if (seen.has(t.number)) continue;
      seen.add(t.number);
      const s0 = t.stops[0]!;
      const sLast = t.stops[t.stops.length - 1]!;
      results.push({
        trainNumber: t.number,
        trainId: t.id,
        trainName: t.name,
        sourceCode: s0.code,
        sourceName: getStation(s0.code)?.name ?? s0.code,
        destinationCode: sLast.code,
        destinationName: getStation(sLast.code)?.name ?? sLast.code,
        scheduledDeparture: s0.departure ?? "--:--",
        dataMode: "DEMO",
      });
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
    const date = journeyDate || todayIST(now);
    const cacheKey = `${this.id}:${trainNumber}:${date}`;
    const cached = statusCache.get(cacheKey);
    if (cached && now - cached.at < CACHE_TTL_MS) return cached.value;

    const train = await resolveTrainByNumber(trainNumber);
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
        dataMode: "UNAVAILABLE",
        provider: this.id,
        providerMessage: "Train not found in catalogue. Configure an authorized railway API provider for all Indian Railways trains.",
        lastUpdatedAt: now,
        stale: false,
        stops: [],
        routePolyline: [],
      };
    }

    let delayMinutes = 0;
    let fromStation = train.stops[0]!.code;
    let cancelled = false;

    try {
      const [statusSnap, schedSnap] = await Promise.all([
        db().collection("trainRunStatus").doc(runStatusId(train.id, date)).get(),
        db().collection("schedules").doc(scheduleId("train", train.id, date)).get(),
      ]);
      if (statusSnap.exists) {
        const d = statusSnap.data() as { delayMinutes?: number; fromStation?: string };
        delayMinutes = Math.max(0, Number(d.delayMinutes) || 0);
        fromStation = d.fromStation || fromStation;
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
    const delayFromIndex = Math.max(0, namedStops.findIndex((s) => s.code === fromStation));
    const runStops = runs ? buildRunStops(date, namedStops, delayMinutes, delayFromIndex) : [];
    const state = computeRunState(runStops, now, cancelled || !runs);

    let liveStatus: TrainLiveRunStatus = "NOT_STARTED";
    if (!runs || cancelled) liveStatus = "CANCELLED";
    else if (state.phase === "COMPLETED") liveStatus = "COMPLETED";
    else if (state.phase === "NOT_STARTED") liveStatus = "NOT_STARTED";
    else if (state.phase === "AT_STATION") liveStatus = "REACHED_STATION";
    else if (delayMinutes > 0) liveStatus = "RUNNING_LATE";
    else liveStatus = "ON_TIME";

    let estLat: number | null = null;
    let estLng: number | null = null;
    let positionType: TrainPositionType = "UNKNOWN";
    let currentStationCode: string | null = null;
    let currentStationName: string | null = null;
    let currentSection: string | null = null;

    if (state.phase === "AT_STATION" && state.lastIndex >= 0) {
      const st = runStops[state.lastIndex]!;
      const c = getStationCoords(st.code);
      currentStationCode = st.code;
      currentStationName = st.name;
      if (c) {
        estLat = c.lat;
        estLng = c.lng;
        positionType = "STATION_ESTIMATE";
      }
    } else if (state.phase === "BETWEEN" && state.lastIndex >= 0 && state.nextIndex >= 0) {
      const a = runStops[state.lastIndex]!;
      const b = runStops[state.nextIndex]!;
      currentStationCode = a.code;
      currentStationName = a.name;
      currentSection = `${a.name} (${a.code}) → ${b.name} (${b.code})`;
      const ca = getStationCoords(a.code);
      const cb = getStationCoords(b.code);
      if (ca && cb) {
        const pt = interpolatePoint(ca, cb, state.fraction);
        estLat = pt.lat;
        estLng = pt.lng;
        positionType = "SECTION_ESTIMATE";
      }
    } else if (state.phase === "COMPLETED" && runStops.length > 0) {
      const last = runStops[runStops.length - 1]!;
      const c = getStationCoords(last.code);
      currentStationCode = last.code;
      currentStationName = last.name;
      if (c) {
        estLat = c.lat;
        estLng = c.lng;
        positionType = "STATION_ESTIMATE";
      }
    } else if (state.phase === "NOT_STARTED" && runStops.length > 0) {
      const first = runStops[0]!;
      const c = getStationCoords(first.code);
      currentStationCode = first.code;
      currentStationName = first.name;
      if (c) {
        estLat = c.lat;
        estLng = c.lng;
        positionType = "STATION_ESTIMATE";
      }
    }

    const stops: TrainStationStatus[] = runStops.map((rs, idx) => {
      const coords = getStationCoords(rs.code);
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
        haltMinutes: rs.schArr && rs.schDep ? Math.round((rs.schDep - rs.schArr) / 60_000) : null,
        delayMinutes: idx >= delayFromIndex ? delayMinutes : 0,
        status,
      };
    });

    const first = runStops[0];
    const last = runStops[runStops.length - 1];
    const s0 = train.stops[0]!;
    const sLast = train.stops[train.stops.length - 1]!;
    const srcCoords = getStationCoords(s0.code);
    const dstCoords = getStationCoords(sLast.code);
    const completedCount = stops.filter((s) => s.status === "COMPLETED").length;

    const value: TrainLiveStatus = {
      trainNumber: train.number,
      trainId: train.id,
      trainName: train.name,
      journeyDate: date,
      source: { code: s0.code, name: getStation(s0.code)?.name ?? s0.code, lat: srcCoords?.lat ?? null, lng: srcCoords?.lng ?? null },
      destination: { code: sLast.code, name: getStation(sLast.code)?.name ?? sLast.code, lat: dstCoords?.lat ?? null, lng: dstCoords?.lng ?? null },
      scheduledDeparture: first?.schDep ?? null,
      expectedDeparture: first?.expDep ?? null,
      scheduledArrival: last?.schArr ?? null,
      expectedArrival: last?.expArr ?? null,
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
      dataMode: "DEMO",
      provider: this.id,
      providerMessage:
        "DEMO MODE: Estimated position computed from timetable and operations updates. Configure TRAIN_TRACKING_PROVIDER=authorized with licensed API credentials for live railway enquiry data.",
      lastUpdatedAt: now,
      stale: false,
      stops,
      routePolyline: buildPolyline(train),
    };

    statusCache.set(cacheKey, { at: now, value });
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
      label: status.dataMode === "DEMO" ? "Estimated from timetable (DEMO)" : "Provider ETA",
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
  const mode = (process.env.TRAIN_TRACKING_PROVIDER ?? "demo").toLowerCase();
  if (mode === "authorized") {
    return new AuthorizedTrainTrackingProvider();
  }
  return new DemoTrainTrackingProvider();
}
