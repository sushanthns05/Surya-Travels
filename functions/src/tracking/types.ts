import type { BusRunSeg } from "../shared/busRun";
import type { DelayUpdate, RoadMark, TrackAnchor, TrackMark } from "../shared";

export type DataMode = "LIVE" | "SCHEDULE" | "UNAVAILABLE";

export type TrackingFreshness = "FRESH" | "DELAYED" | "STALE" | "OFFLINE";

export type BusTrackingStatus = "ACTIVE" | "PAUSED" | "COMPLETED" | "OFFLINE";

export type TrainPositionType = "GPS" | "SECTION_ESTIMATE" | "STATION_ESTIMATE" | "UNKNOWN";

export type TrainLiveRunStatus =
  | "NOT_STARTED"
  | "ON_TIME"
  | "RUNNING_LATE"
  | "HALTED"
  | "REACHED_STATION"
  | "COMPLETED"
  | "CANCELLED"
  | "DATA_UNAVAILABLE";

export interface GeoPoint {
  lat: number;
  lng: number;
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
  /** Expected times now (scheduled time plus the current delay), for every stop. */
  expectedArrival: number | null;
  expectedDeparture: number | null;
  haltMinutes: number | null;
  /** Line control: this train waits here for another train before going on. */
  hold?: { minutes: number; kind: string; label: string; toCode: string; otherNumber: string; otherName: string } | null;
  /** A stop out on the line between this station and the next (at a signal, or in a halt's passing loop). */
  lineStop?: TrainLineStop | null;
  /** Slow running on the section from this stop (track work, caution, a slower train ahead). */
  slowRunning?: { label: string; minutes: number } | null;
  /** Line control: trains that wait here for this one (it crosses or overtakes them here). */
  passes?: { kind: string; at: number; otherNumber: string; otherName: string }[];
  /** Halts (substations) between this stop and the next that this train runs through without stopping. */
  /** How the train really runs (the moving position follows these; expected times are what is known now). */
  runArrival?: number | null;
  runDeparture?: number | null;
  /** A stop on the line ahead that is not known yet: only where it is and how long, for the moving train. */
  motionStop?: { sectionKm: number; ms: number } | null;
  passThrough?: { code: string; name: string; lat: number | null; lng: number | null; distanceKm: number; scheduledPass: number | null; expectedPass: number | null; scheduledLeave?: number | null; expectedLeave?: number | null; passed: boolean }[];
  delayMinutes: number;
  status: "COMPLETED" | "CURRENT" | "UPCOMING";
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
  status: TrainLiveRunStatus;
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
  positionType: TrainPositionType;
  /** km/h: live GPS speed, or the timetable's average speed on the current section. */
  speedKmh: number | null;
  speedSource: "GPS" | "TIMETABLE" | null;
  gps: { accuracyM: number | null; heading: number | null; updatedAt: number } | null;
  nextStation: { code: string; name: string; eta: number | null; kmAway: number } | null;
  /** Why the train is late (label null when only GPS shows the delay and no reason is recorded yet). */
  delayReason: { code: string | null; label: string | null; note: string | null; reportedAt: number | null; fromStation: string | null; fromName: string | null } | null;
  /** Delay updates published for this run, newest first. */
  delayUpdates: DelayUpdate[];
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
  /** Timetable arrival / departure at this stop (null at the first stop's arrival and the last stop's departure). */
  scheduledArrival: number | null;
  scheduledDeparture: number | null;
  /** When the bus's GPS actually reached / left this stop, once it has. */
  actualArrival: number | null;
  actualDeparture: number | null;
  /** Expected times from where the bus is now (timetable when there is no live GPS). */
  expectedArrival: number | null;
  expectedDeparture: number | null;
  /** Minutes the timetable allows here. */
  haltMinutes?: number | null;
}

export interface BusRunEvent {
  kind: "NOT_STARTED" | "BOARDING" | "ARRIVED" | "HALTED" | "DEPARTED" | "RUNNING" | "INCIDENT" | "REACHED" | string;
  text: string;
  since: number | null;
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
  dataSource: "DRIVER_GPS" | "GPS_DEVICE" | "PROVIDER_API" | "SIMULATED";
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
  /** Where each stretch between two stops starts in routePolyline (the real road). */
  routeLegStarts?: number[];
  /** Signals, speed bumps, tolls, railway crossings and sharp bends on the road: [km from the first stop, kind]. */
  roadMarks?: RoadMark[];
  driverContactAvailable: boolean;
  /** Without live GPS: what the bus is doing now, what is holding it up, and what has held it up. */
  event?: BusRunEvent | null;
  incident?: { code: string; label: string; note: string; minutes: number; start: number; end: number } | null;
  delayReason?: string | null;
  delayUpdates?: { at: number; text: string; minutes: number; code: string }[];
  /** The next few minutes of the run, to move the bus every second between refreshes. */
  run?: BusRunSeg[];
  serverNow?: number;
}


export interface TrainLineStop {
  where: "SIGNAL" | "LOOP";
  /** Distance from the train's first station. */
  km: number;
  /** Distance from this section's first station. */
  sectionKm: number;
  code: string | null;
  name: string | null;
  minutes: number;
  ms: number;
  kind: string;
  label: string;
  /** What happened, for an everyday stop on the line (kind INCIDENT). */
  note?: string | null;
  otherNumber: string;
  otherName: string;
  /** When the train is expected to stop there, and to move off again. */
  from: number;
  until: number;
}
