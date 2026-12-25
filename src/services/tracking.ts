import { io, type Socket } from "socket.io-client";
import { auth } from "@/firebase/config";
import { fetchRetry } from "@/services/fetchRetry";
import type { BusRunSeg, RoadMark, TrackAnchor, TrackMark } from "@shared";

export const TRACKING_API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, "") ||
  "https://surya-travels.onrender.com";

export type DataMode = "LIVE" | "SCHEDULE" | "UNAVAILABLE";
export type TrackingFreshness = "FRESH" | "DELAYED" | "STALE" | "OFFLINE";
export type BusTrackingStatus = "ACTIVE" | "PAUSED" | "COMPLETED" | "OFFLINE";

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

export interface TrainLineStop {
  where: "SIGNAL" | "LOOP";
  km: number;
  sectionKm: number;
  code: string | null;
  name: string | null;
  minutes: number;
  ms: number;
  kind: string;
  label: string;
  note?: string | null;
  otherNumber: string;
  otherName: string;
  from: number;
  until: number;
}

export interface TrainStationStatus {
  code: string;
  name: string;
  city: string;
  lat: number | null;
  lng: number | null;
  distanceKm: number;
  day: number;
  scheduledArrival: number | null;
  actualArrival: number | null;
  scheduledDeparture: number | null;
  actualDeparture: number | null;
  expectedArrival?: number | null;
  expectedDeparture?: number | null;
  haltMinutes: number | null;
  /** Line control: this train waits here for another train before going on. */
  hold?: { minutes: number; kind: string; label: string; toCode: string; otherNumber: string; otherName: string } | null;
  /** Line control: a stop out on the line between this station and the next (at a signal, or in a halt's passing loop). */
  lineStop?: TrainLineStop | null;
  slowRunning?: { label: string; minutes: number } | null;
  /** Line control: trains that wait here for this one (it crosses or overtakes them here). */
  passes?: { kind: string; at: number; otherNumber: string; otherName: string }[];
  /** Halts (substations) between this stop and the next that the train runs through without stopping. */
  /** How the train really runs (the moving position follows these; expected times are what is known now). */
  runArrival?: number | null;
  runDeparture?: number | null;
  /** A stop on the line ahead that is not known yet: only where it is and how long, for the moving train. */
  motionStop?: { sectionKm: number; ms: number } | null;
  passThrough?: { code: string; name: string; lat: number | null; lng: number | null; distanceKm: number; scheduledPass: number | null; expectedPass: number | null; scheduledLeave?: number | null; expectedLeave?: number | null; passed: boolean }[];
  delayMinutes: number;
  status: "COMPLETED" | "CURRENT" | "UPCOMING";
}

export interface DelayUpdate {
  at: number;
  delayMinutes: number;
  reason: string | null;
  reasonLabel: string | null;
  note: string | null;
  fromStation: string | null;
  fromName: string | null;
  /** A stop out on the line: how long the train stood there. */
  stopMinutes?: number;
  /** Time lost without stopping on the line (a late start, slow running, a longer halt). */
  lostMinutes?: number;
}

export interface TrainLiveStatus {
  trainNumber: string;
  trainId: string;
  trainName: string;
  journeyDate: string;
  source: { code: string; name: string; lat: number | null; lng: number | null };
  destination: { code: string; name: string; lat: number | null; lng: number | null };
  scheduledDeparture: number | null;
  expectedDeparture: number | null;
  scheduledArrival: number | null;
  expectedArrival: number | null;
  currentStationCode: string | null;
  currentStationName: string | null;
  currentSection: string | null;
  status: string;
  delayMinutes: number | null;
  progressPercent: number;
  distanceCoveredKm: number | null;
  distanceRemainingKm: number | null;
  totalDistanceKm: number | null;
  stationsCompleted: number;
  stationsRemaining: number;
  totalStations: number;
  estimatedLatitude: number | null;
  estimatedLongitude: number | null;
  positionType: "GPS" | "SECTION_ESTIMATE" | "STATION_ESTIMATE" | "UNKNOWN";
  speedKmh?: number | null;
  speedSource?: "GPS" | "TIMETABLE" | null;
  gps?: { accuracyM: number | null; heading: number | null; updatedAt: number } | null;
  nextStation?: { code: string; name: string; eta: number | null; kmAway: number } | null;
  delayReason?: { code: string | null; label: string | null; note: string | null; reportedAt: number | null; fromStation: string | null; fromName: string | null } | null;
  delayUpdates?: DelayUpdate[];
  dataMode: DataMode;
  provider: string;
  providerMessage: string | null;
  lastUpdatedAt: number;
  stale: boolean;
  stops: TrainStationStatus[];
  routePolyline: [number, number][];
  /** Where each station and halt is on routePolyline (the real railway line). */
  trackAnchors?: readonly TrackAnchor[];
  /** Level crossings, bridges and tunnels on the line. */
  trackMarks?: readonly TrackMark[];
  /** The line is left out of this message (the page already has it). */
  lite?: boolean;
  /** A Surya flagship train. */
  featured?: boolean;
  /** Start date of this train's run that is on the move now, when it is earlier than the one shown. */
  liveRunDate?: string | null;
}

export interface BusSearchResult {
  busId: string;
  fleetNo: string;
  name: string;
  operatorName: string;
  routeLabel: string;
  departureTime: string;
  dataMode: DataMode;
  trackingStatus: BusTrackingStatus;
  /** The run to open: the one on the road now, or the next. */
  runDate?: string;
}

export interface BusStopPoint {
  id: string;
  name: string;
  kind: "BOARDING" | "DROPPING" | "STOP";
  lat: number;
  lng: number;
  scheduledTime: number | null;
  eta: number | null;
  distanceKmFromStart: number;
  status: "COMPLETED" | "UPCOMING";
  scheduledArrival?: number | null;
  scheduledDeparture?: number | null;
  actualArrival?: number | null;
  actualDeparture?: number | null;
  expectedArrival?: number | null;
  expectedDeparture?: number | null;
  haltMinutes?: number | null;
}

export interface BusLiveLocation {
  busId: string;
  tripId: string;
  fleetNo: string;
  busName: string;
  operatorName: string;
  routeLabel: string;
  source: { cityId: string; name: string; lat: number; lng: number };
  destination: { cityId: string; name: string; lat: number; lng: number };
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  heading: number | null;
  accuracyMeters: number | null;
  lastUpdatedAt: number | null;
  trackingStatus: BusTrackingStatus;
  freshness: TrackingFreshness;
  dataSource: string;
  dataMode: DataMode;
  distanceTravelledKm: number | null;
  distanceRemainingKm: number | null;
  totalDistanceKm: number | null;
  progressPercent: number;
  delayMinutes: number | null;
  nextStop: { id: string; name: string; distanceKm: number; eta: number | null } | null;
  expectedArrival: number | null;
  scheduledDeparture: number | null;
  scheduledArrival: number | null;
  stops: BusStopPoint[];
  routePolyline: [number, number][];
  routeLegStarts?: number[];
  /** What is on the road: [km from the first stop, kind]. */
  roadMarks?: RoadMark[];
  /** A refresh without the road (the page keeps the one it has). */
  lite?: boolean;
  driverContactAvailable: boolean;
  event?: { kind: string; text: string; since: number | null } | null;
  incident?: { code: string; label: string; note: string; minutes: number; start: number; end: number } | null;
  delayReason?: string | null;
  delayUpdates?: { at: number; text: string; minutes: number; code: string }[];
  run?: BusRunSeg[];
  serverNow?: number;
}

async function requestJson<T>(path: string, init: RequestInit = {}, authRequired = false): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...((init.headers as Record<string, string>) ?? {}) };
  const user = auth.currentUser;
  if (user) {
    headers.Authorization = `Bearer ${await user.getIdToken()}`;
  } else if (authRequired) {
    throw new Error("Please sign in to continue.");
  }
  let res: Response;
  try {
    const url = `${TRACKING_API_BASE}${path}`;
    const request = () => ({ ...init, headers, signal: AbortSignal.timeout(45_000) });
    res = (init.method ?? "GET") === "GET" ? await fetchRetry(url, request, [1_000, 3_000, 6_000]) : await fetch(url, request());
  } catch {
    // Timeouts and network drops come through as browser errors ("signal timed out", "Failed to fetch").
    throw new Error("We could not reach Surya Travels servers just now. Please check your connection and try again.");
  }
  const data = (await res.json().catch(() => null)) as T & { error?: { message?: string } };
  if (!res.ok) {
    throw new Error(data?.error?.message || `Request failed (${res.status})`);
  }
  return data;
}

export const trackingApi = {
  searchTrains: (q: string) =>
    requestJson<{ results: TrainSearchSuggestion[]; dataMode: DataMode }>(`/api/tracking/trains/search?q=${encodeURIComponent(q)}`),
  getTrainStatus: (trainNumber: string, date: string, lite = false) =>
    requestJson<TrainLiveStatus>(`/api/tracking/trains/${encodeURIComponent(trainNumber)}/status?date=${encodeURIComponent(date)}${lite ? "&lite=1" : ""}`),
  searchBuses: (q: string) =>
    requestJson<{ results: BusSearchResult[] }>(`/api/tracking/buses/search?q=${encodeURIComponent(q)}`),
  getBusLocation: (busId: string, tripId: string, lite = false) =>
    requestJson<BusLiveLocation>(`/api/tracking/buses/${encodeURIComponent(busId)}/location?tripId=${encodeURIComponent(tripId)}${lite ? "&lite=1" : ""}`),
  startBusSession: (busId: string, tripId: string, demo = false) =>
    requestJson<{ sessionId: string; busId?: string; status: string; dataMode: DataMode }>(
      "/api/tracking/buses/start",
      { method: "POST", body: JSON.stringify({ busId, tripId, demo }) },
      true,
    ),
  postTrainLocation: (payload: {
    trainNumber: string;
    startDate: string;
    latitude: number;
    longitude: number;
    speed?: number | null;
    heading?: number | null;
    accuracy?: number | null;
    timestamp?: number;
  }) =>
    requestJson<{ ok: boolean; ignored: string | null; positionType: string; section: string | null; kmCovered: number | null; delayMinutes: number | null; speedKmh: number | null; nextStation: { code: string; name: string; eta: number | null; kmAway: number } | null }>(
      "/api/tracking/trains/location",
      { method: "POST", body: JSON.stringify(payload) },
      true,
    ),
  postBusLocation: (payload: {
    busId: string;
    tripId: string;
    latitude: number;
    longitude: number;
    speed?: number | null;
    heading?: number | null;
    accuracy?: number | null;
    timestamp?: number;
  }) =>
    requestJson<{ ok: boolean; location: BusLiveLocation }>(
      "/api/tracking/buses/location",
      { method: "POST", body: JSON.stringify(payload) },
      true,
    ),
  updateBusSession: (action: "pause" | "resume" | "end", busId: string, tripId: string) =>
    requestJson<{ sessionId: string; status: string; location: BusLiveLocation }>(
      `/api/tracking/buses/${action}`,
      { method: "POST", body: JSON.stringify({ busId, tripId }) },
      true,
    ),
  createShareLink: (busId: string, tripId: string, expiresInHours = 24) =>
    requestJson<{ shareToken: string; expiresAt: number; path: string }>(
      "/api/tracking/share",
      { method: "POST", body: JSON.stringify({ busId, tripId, expiresInHours }) },
      true,
    ),
  resolveShareLink: (token: string) => requestJson<BusLiveLocation>(`/api/tracking/share/${encodeURIComponent(token)}`),
  revokeShareLink: (token: string) =>
    requestJson<{ ok: boolean }>(`/api/tracking/share/${encodeURIComponent(token)}`, { method: "DELETE" }, true),
  getAdminFleet: () =>
    requestJson<{
      summary: { total: number; active: number; stale: number; delayed: number; offline: number; completed: number };
      vehicles: BusLiveLocation[];
      serverNow: number;
    }>("/api/tracking/admin/fleet", {}, true),
};

export async function createTrackingSocket(): Promise<Socket> {
  const token = auth.currentUser ? await auth.currentUser.getIdToken().catch(() => null) : null;
  return io(TRACKING_API_BASE, {
    transports: ["websocket", "polling"],
    auth: token ? { token } : undefined,
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1500,
  });
}

export function formatTimeIST(epoch: number | null | undefined): string {
  if (!epoch) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(epoch));
}

export function todayDateInput(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

export function relativeAge(epoch: number | null | undefined): string {
  if (!epoch) return "Never";
  const sec = Math.max(0, Math.round((Date.now() - epoch) / 1000));
  if (sec < 10) return "Just now";
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m ago`;
}

