export type DataMode = "LIVE" | "DEMO" | "UNAVAILABLE";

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
  haltMinutes: number | null;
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
  dataMode: DataMode;
  provider: string;
  providerMessage: string | null;
  lastUpdatedAt: number;
  stale: boolean;
  stops: TrainStationStatus[];
  routePolyline: [number, number][];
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
  dataSource: "DRIVER_GPS" | "GPS_DEVICE" | "PROVIDER_API" | "SIMULATED_DEMO";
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
  driverContactAvailable: boolean;
}

