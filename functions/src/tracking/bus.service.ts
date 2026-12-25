import crypto from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { writeAuditAsync } from "../lib/audit";
import type { CallContext } from "../lib/context";
import {
  addDays,
  buildBusRun,
  busCities,
  busDriveAt,
  type RoadMark,
  busCorridor,
  busPointAtKm,
  busRoadPointAtKm,
  busRunIncidents,
  roadCum,
  busStops,
  getCity,
  istToEpoch,
  todayIST,
  type Bus,
  type BusRunStopIn,
} from "../shared";
import { busRoad, busRoadMarks } from "../catalog/demoCatalog";
import {
  classifyFreshness,
  getCityCoords,
  haversineKm,
  interpolatePoint,
} from "./geo";
import { distanceAlongRouteKm, estimateBusEtaEpoch } from "./eta.service";
import { validateGpsTimestamp, type GpsLocationInput } from "./gps.validation";
import { emitBusLocationUpdate } from "./socket.server";
import { supabaseEnabled } from "../lib/supabase";
import {
  getAllBusTrackingRows,
  getBusTrackingRow,
  getTripHistoryRows,
  insertBusTrackingHistoryRow,
  upsertBusTrackingRow,
} from "./supabase.store";
import type {
  BusLiveLocation,
  BusStopPoint,
  BusTrackingStatus,
  GeoPoint,
} from "./types";



interface BusTrackingDoc {
  busId: string;
  tripId: string;
  driverId: string;
  latitude: number;
  longitude: number;
  speed: number | null;
  heading: number | null;
  accuracy: number | null;
  lastUpdatedAt: number;
  trackingStatus: BusTrackingStatus;
  source: "DRIVER_GPS" | "GPS_DEVICE" | "PROVIDER_API";
  dataMode: "LIVE" | "SCHEDULE";
}

/** When the bus actually reached (arr) and left (dep) each stop of a trip, by stop id, from its GPS. */
type StopTimes = Record<string, { arr?: number | null; dep?: number | null }>;

async function readStopTimes(id: string): Promise<StopTimes> {
  try {
    const snap = await db().collection("busStopTimes").doc(id).get();
    return ((snap.exists ? (snap.data() as { stops?: StopTimes }).stops : null) ?? {}) as StopTimes;
  } catch {
    return {};
  }
}

/**
 * Records the moment the bus reaches a stop (within 0.5 km of it along the route) and the moment it leaves
 * (more than 0.5 km past it), from a GPS fix. Times already recorded are kept. Returns the updated times.
 */
async function recordStopTimes(id: string, stops: Array<{ id: string }>, cum: number[], travelledKm: number, at: number): Promise<StopTimes> {
  const times = await readStopTimes(id);
  let changed = false;
  stops.forEach((s, idx) => {
    const km = cum[idx] ?? 0;
    const t = { ...(times[s.id] ?? {}) };
    if (idx > 0 && t.arr == null && travelledKm >= km - 0.5) {
      t.arr = at;
      changed = true;
    }
    if (idx < stops.length - 1 && t.dep == null && travelledKm > km + 0.5) {
      t.dep = at;
      if (idx > 0 && t.arr == null) t.arr = at;
      changed = true;
    }
    times[s.id] = t;
  });
  if (changed) {
    await db()
      .collection("busStopTimes")
      .doc(id)
      .set({ stops: times, updatedAt: at }, { merge: true })
      .catch(() => undefined);
  }
  return times;
}

type MetaStop = {
  id: string;
  name: string;
  kind: "BOARDING" | "DROPPING" | "STOP";
  lat: number;
  lng: number;
  time?: string;
  dayOffset?: number;
  /** Road km from the first stop, minutes halted, city: buses with a full route. */
  km?: number;
  haltMin?: number;
  cityId?: string;
};

function defaultStopsForBus(bus: Bus): MetaStop[] {
  // Buses with their full route: every bus stand, where it really is.
  if (bus.boardingPoints[0]?.lat != null && bus.droppingPoints.every((p) => p.lat != null))
    return busStops(bus).map((p) => ({ id: p.id, name: p.name, kind: p.kind, lat: p.lat!, lng: p.lng!, time: p.time, dayOffset: p.dayOffset ?? 0, km: p.km, haltMin: p.haltMin, cityId: p.cityId }));
  const from = getCityCoords(bus.fromCityId) ?? { lat: 12.9716, lng: 77.5946 };
  const to = getCityCoords(bus.toCityId) ?? { lat: 12.2958, lng: 76.6394 };
  const pts = [
    ...bus.boardingPoints.map((p, i, arr) => ({
      id: p.id,
      name: p.name,
      kind: "BOARDING" as const,
      time: p.time,
      dayOffset: p.dayOffset ?? 0,
      ...interpolatePoint(
        from,
        to,
        arr.length > 1 ? (i / arr.length) * 0.15 : 0,
      ),
    })),
    ...bus.droppingPoints.map((p, i, arr) => ({
      id: p.id,
      name: p.name,
      kind: "DROPPING" as const,
      time: p.time,
      dayOffset: p.dayOffset ?? 0,
      ...interpolatePoint(
        from,
        to,
        0.85 + (arr.length > 1 ? (i / arr.length) * 0.15 : 0.15),
      ),
    })),
  ];
  return pts.length >= 2
    ? pts
    : [
        {
          id: "src",
          name: getCity(bus.fromCityId)?.name ?? bus.fromCityId,
          kind: "BOARDING",
          lat: from.lat,
          lng: from.lng,
        },
        {
          id: "dst",
          name: getCity(bus.toCityId)?.name ?? bus.toCityId,
          kind: "DROPPING",
          lat: to.lat,
          lng: to.lng,
        },
      ];
}

/**
 * The real road the bus drives, joined up from its route's mapped stretches, with the point where each stretch
 * starts. Only for a bus that calls at its route's bus stands in order (not one an admin has re-stopped).
 */
function roadForBus(bus: Bus): { poly: [number, number][]; legStarts: number[]; marks: RoadMark[] } | null {
  const found = busCorridor(bus.fromCityId, bus.toCityId);
  if (!found) return null;
  const legs = busRoad(found.corridor);
  if (!legs) return null;
  const c = found.corridor;
  const names = [...c.start.map((p) => p[0]), ...c.via.map((p) => p[1]), ...c.end.map((p) => p[0])];
  const stops = busStops(bus).map((p) => p.name);
  const ordered = found.reversed ? [...names].reverse() : names;
  if (stops.length !== ordered.length || stops.some((n, i) => n !== ordered[i])) return null;
  const parts = found.reversed ? [...legs].reverse().map((l) => [...l.pts].reverse()) : legs.map((l) => l.pts);
  const poly: [number, number][] = [];
  const legStarts: number[] = [];
  for (const part of parts) {
    if (poly.length) poly.pop(); // the stretches share their bus stand
    legStarts.push(poly.length);
    poly.push(...part);
  }
  const legMarks = busRoadMarks(c);
  const km = busStops(bus).map((p) => p.km ?? 0);
  const marks: RoadMark[] = [];
  parts.forEach((_, i) => {
    const leg = found.reversed ? [...(legMarks[legs.length - 1 - i] ?? [])].reverse() : (legMarks[i] ?? []);
    for (const [share, kind] of leg) marks.push([Math.round((km[i]! + (found.reversed ? 1 - share : share) * (km[i + 1]! - km[i]!)) * 1000) / 1000, kind]);
  });
  return { poly, legStarts, marks };
}

const roadCumCache = new Map<string, number[]>();

async function resolveBusMeta(busId: string) {
  try {
    const snap = await db().collection("buses").doc(busId).get();
    if (snap.exists) {
      const b = { id: snap.id, ...(snap.data() as Omit<Bus, "id">) };
      return {
        id: b.id,
        fleetNo: b.fleetNo,
        name: b.name,
        operatorName: b.name,
        fromCityId: b.fromCityId,
        toCityId: b.toCityId,
        departureTime: b.departureTime,
        arrivalTime:
          b.droppingPoints[b.droppingPoints.length - 1]?.time ?? "12:00",
        stops: defaultStopsForBus(b),
        road: roadForBus(b),
        durationMin: b.durationMin,
        cities: busCities(b),
        isDemo: b.isDemo,
      };
    }
  } catch {
    // Firestore unavailable
  }
  return null;
}

function buildPolylineMetrics(stops: Array<{ lat: number; lng: number }>) {
  const cum: number[] = [0];
  for (let i = 1; i < stops.length; i++) {
    cum.push(
      Number((cum[i - 1]! + haversineKm(stops[i - 1]!, stops[i]!)).toFixed(1)),
    );
  }
  return { cum, totalKm: cum[cum.length - 1] ?? 0 };
}

export function formatBusLocation(
  meta: NonNullable<Awaited<ReturnType<typeof resolveBusMeta>>>,
  tripId: string,
  doc: BusTrackingDoc | null,
  now: number,
  stopTimes: StopTimes = {},
): BusLiveLocation {
  const stopsRaw = meta.stops;
  const polyline: GeoPoint[] = stopsRaw.map((s) => ({
    lat: s.lat,
    lng: s.lng,
  }));
  const { cum, totalKm } = buildPolylineMetrics(stopsRaw);
  const srcStop = stopsRaw[0]!;
  const dstStop = stopsRaw[stopsRaw.length - 1]!;
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(tripId) ? tripId : todayIST(now);
  const schDep = istToEpoch(datePart, meta.departureTime || "07:00", 0);
  const schArr = istToEpoch(
    datePart,
    meta.arrivalTime || "12:00",
    meta.arrivalTime < meta.departureTime ? 1 : 0,
  );

  const hasLiveDoc = Boolean(doc);
  const trackingStatus: BusTrackingStatus = doc
    ? doc.trackingStatus
    : "OFFLINE";
  const lastUpdatedAt = doc?.lastUpdatedAt ?? null;
  const freshness = classifyFreshness(lastUpdatedAt, now, trackingStatus);
  const lat = doc?.latitude ?? srcStop.lat;
  const lng = doc?.longitude ?? srcStop.lng;
  const currentPt = { lat, lng };

  const remainingKm = hasLiveDoc
    ? distanceAlongRouteKm(polyline, currentPt)
    : totalKm;
  const travelledKm = Math.max(0, Number((totalKm - remainingKm).toFixed(1)));
  const progressPercent =
    totalKm > 0 && hasLiveDoc
      ? Math.min(100, Math.max(0, Math.round((travelledKm / totalKm) * 100)))
      : 0;

  let nextStopIdx = stopsRaw.length - 1;
  for (let i = 0; i < stopsRaw.length; i++) {
    if (cum[i]! > travelledKm + 0.5) {
      nextStopIdx = i;
      break;
    }
  }

  const nextStopMeta = stopsRaw[nextStopIdx]!;
  const distToNext = Number(
    Math.max(0, (cum[nextStopIdx] ?? totalKm) - travelledKm).toFixed(1),
  );
  const nextEtaInfo =
    hasLiveDoc && trackingStatus === "ACTIVE"
      ? estimateBusEtaEpoch(distToNext, doc?.speed ?? null, now)
      : null;
  const finalEtaInfo =
    hasLiveDoc && trackingStatus === "ACTIVE"
      ? estimateBusEtaEpoch(remainingKm, doc?.speed ?? null, now)
      : null;

  // Timetable at each stop: a boarding point's time is when the bus leaves it (it pulls in 2 min before); a
  // dropping point's time is when it arrives (it stops 2 min).
  const HALT = 2 * 60_000;
  const last = stopsRaw.length - 1;
  const sched = stopsRaw.map((s, idx) => {
    const t =
      s.time !== undefined
        ? istToEpoch(datePart, s.time, s.dayOffset ?? 0)
        : idx === 0
          ? schDep
          : idx === last
            ? schArr
            : null;
    if (t === null) return { arr: null, dep: null };
    if (s.kind === "DROPPING" || idx === last) return { arr: t, dep: idx === last ? null : t + HALT };
    return { arr: idx === 0 ? null : t - HALT, dep: t };
  });
  const reachedKm = (idx: number) => cum[idx] ?? 0;
  // How late the bus is running now: from its ETA at the next stop when live, else from the last stop it reached.
  let lateMs = 0;
  const nextSch = sched[nextStopIdx]?.arr ?? sched[nextStopIdx]?.dep ?? null;
  if (nextEtaInfo && nextSch !== null) {
    lateMs = nextEtaInfo.eta - nextSch;
  } else {
    for (let i = last; i >= 0; i--) {
      const at = stopTimes[stopsRaw[i]!.id];
      const done = at?.dep ?? at?.arr ?? null;
      const ref = at?.dep != null ? sched[i]!.dep : sched[i]!.arr ?? sched[i]!.dep;
      if (done != null && ref != null) {
        lateMs = done - ref;
        break;
      }
    }
  }

  const stops: BusStopPoint[] = stopsRaw.map((s, idx) => {
    const at = stopTimes[s.id] ?? {};
    const sc = sched[idx]!;
    const actualArrival = idx === 0 ? null : (at.arr ?? null);
    const actualDeparture = idx === last ? null : (at.dep ?? null);
    const expectedArrival = actualArrival ?? (sc.arr === null ? null : sc.arr + lateMs);
    // A bus never leaves a boarding point before its time, so passengers are not left behind.
    const expectedDeparture =
      actualDeparture ??
      (sc.dep === null
        ? null
        : s.kind === "BOARDING"
          ? Math.max(sc.dep, (expectedArrival ?? sc.dep) + 60_000)
          : Math.max(sc.dep + Math.min(0, lateMs), (expectedArrival ?? sc.dep) + HALT));
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      lat: s.lat,
      lng: s.lng,
      scheduledTime: idx === 0 ? schDep : idx === last ? schArr : (sc.dep ?? sc.arr),
      eta:
        idx === nextStopIdx && nextEtaInfo
          ? nextEtaInfo.eta
          : idx === last && finalEtaInfo
            ? finalEtaInfo.eta
            : null,
      distanceKmFromStart: reachedKm(idx),
      status:
        (hasLiveDoc && reachedKm(idx) <= travelledKm + 0.5) || at.arr != null || at.dep != null
          ? "COMPLETED"
          : "UPCOMING",
      scheduledArrival: sc.arr,
      scheduledDeparture: sc.dep,
      actualArrival,
      actualDeparture,
      expectedArrival,
      expectedDeparture,
    };
  });

  return {
    busId: meta.id,
    tripId,
    fleetNo: meta.fleetNo,
    busName: meta.name,
    operatorName: meta.operatorName,
    routeLabel: `${getCity(meta.fromCityId)?.name ?? meta.fromCityId} → ${getCity(meta.toCityId)?.name ?? meta.toCityId}`,
    source: {
      cityId: meta.fromCityId,
      name: getCity(meta.fromCityId)?.name ?? meta.fromCityId,
      lat: srcStop.lat,
      lng: srcStop.lng,
    },
    destination: {
      cityId: meta.toCityId,
      name: getCity(meta.toCityId)?.name ?? meta.toCityId,
      lat: dstStop.lat,
      lng: dstStop.lng,
    },
    latitude: hasLiveDoc ? lat : null,
    longitude: hasLiveDoc ? lng : null,
    speedKmh: doc?.speed ?? null,
    heading: doc?.heading ?? null,
    accuracyMeters: doc?.accuracy ?? null,
    lastUpdatedAt,
    trackingStatus,
    freshness,
    dataSource: doc?.source ?? (meta.isDemo ? "SIMULATED" : "DRIVER_GPS"),
    dataMode: doc ? doc.dataMode : "UNAVAILABLE",
    distanceTravelledKm: hasLiveDoc ? travelledKm : null,
    distanceRemainingKm: totalKm > 0 ? remainingKm : null,
    totalDistanceKm: totalKm > 0 ? totalKm : null,
    progressPercent,
    delayMinutes: finalEtaInfo
      ? Math.max(0, Math.round((finalEtaInfo.eta - schArr) / 60_000))
      : null,
    nextStop: hasLiveDoc
      ? {
          id: nextStopMeta.id,
          name: nextStopMeta.name,
          distanceKm: distToNext,
          eta: nextEtaInfo?.eta ?? null,
        }
      : null,
    expectedArrival: finalEtaInfo?.eta ?? schArr,
    scheduledDeparture: schDep,
    scheduledArrival: schArr,
    stops,
    routePolyline: meta.road ? meta.road.poly : stopsRaw.map((s) => [s.lat, s.lng]),
    routeLegStarts: meta.road?.legStarts,
    roadMarks: meta.road?.marks,
    driverContactAvailable: false,
  };
}

type Meta = NonNullable<Awaited<ReturnType<typeof resolveBusMeta>>>;

/** Timetable at each stop of a full-route bus: arrival and departure (epoch ms). */
function busSchedule(meta: Meta, date: string): BusRunStopIn[] {
  const last = meta.stops.length - 1;
  return meta.stops.map((s, i) => {
    const t = istToEpoch(date, s.time ?? meta.departureTime, s.dayOffset ?? 0);
    const halt = (s.haltMin ?? 0) * 60_000;
    const schArr = i === 0 ? null : s.kind === "DROPPING" ? t : t - halt;
    const schDep = i === last ? null : s.kind === "DROPPING" ? t + 2 * 60_000 : t;
    return {
      id: s.id,
      name: s.name,
      kind: s.kind,
      km: s.km ?? 0,
      lat: s.lat,
      lng: s.lng,
      schArr,
      schDep,
      haltMin: s.haltMin,
      state: s.cityId ? getCity(s.cityId)?.state : undefined,
      sameCity: i > 0 && !!s.cityId && s.cityId === meta.stops[i - 1]!.cityId,
    };
  });
}

/** The bus's run on `date` and what is known about it at `now` (shared by tracking and the operations views). */
export function busRunAt(meta: Meta, date: string, now: number) {
  const stops = busSchedule(meta, date);
  const seed = `${meta.id}|${date}`;
  const hour = Number((meta.departureTime || "12:00").slice(0, 2));
  const night = hour >= 19 || hour < 5;
  const all = process.env.RUN_INCIDENTS === "false" ? [] : busRunIncidents(seed, stops, night, meta.road?.marks.length ? meta.road.marks : undefined);
  const truth = buildBusRun(seed, stops, all, { real: true });
  // What has happened so far is known; what is still ahead of the bus is not.
  const known = new Set(truth.incidents.filter((x) => x.start <= now).map((x) => `${x.leg}|${x.code}`));
  const arrKnown = truth.arr.map((t) => (t !== null && t <= now ? t : null));
  const depKnown = truth.dep.map((t) => (t !== null && t <= now ? t : null));
  const forecast = buildBusRun(seed, stops, all, { real: false, keep: (x) => known.has(`${x.leg}|${x.code}`), fixed: { upTo: stops.length - 1, arr: arrKnown, dep: depKnown } });
  return { stops, truth, forecast, arrKnown, depKnown };
}

function simulateBusLocation(meta: Meta, tripId: string, now: number): BusLiveLocation {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(tripId) ? tripId : todayIST(now);
  const { stops, truth, forecast, arrKnown, depKnown } = busRunAt(meta, date, now);
  const last = stops.length - 1;
  const totalKm = stops[last]!.km;
  const motion = busDriveAt(truth.segs, meta.road?.marks ?? [], `${meta.id}|${date}`, now);
  const started = depKnown[0] !== null;
  const finished = arrKnown[last] !== null;
  const road = meta.road;
  let cum = road ? roadCumCache.get(meta.id) : undefined;
  if (road && (!cum || cum.length !== road.poly.length)) roadCumCache.set(meta.id, (cum = roadCum(road.poly)));
  const pos = road && cum ? busRoadPointAtKm(road.poly, cum, road.legStarts, stops.map((s) => s.km), motion.km) : busPointAtKm(stops, motion.km);
  const nextIdx = started && !finished ? stops.findIndex((_, i) => i > 0 && arrKnown[i] === null) : finished ? -1 : 0;
  const atStop = motion.seg?.kind === "DWELL" && motion.seg.stop != null ? motion.seg.stop : null;

  const expArr = (i: number) => arrKnown[i] ?? (stops[i]!.schArr === null ? null : Math.max(stops[i]!.schArr!, forecast.arr[i] ?? stops[i]!.schArr!));
  const expDep = (i: number) => depKnown[i] ?? (stops[i]!.schDep === null ? null : Math.max(stops[i]!.schDep!, forecast.dep[i] ?? stops[i]!.schDep!));

  const out: BusStopPoint[] = stops.map((s, i) => ({
    id: s.id,
    name: s.name,
    kind: s.kind,
    lat: s.lat,
    lng: s.lng,
    scheduledTime: s.schDep ?? s.schArr,
    eta: arrKnown[i] === null && i > 0 ? expArr(i) : null,
    distanceKmFromStart: s.km,
    status: (i === 0 ? depKnown[0] !== null : arrKnown[i] !== null) ? "COMPLETED" : "UPCOMING",
    scheduledArrival: s.schArr,
    scheduledDeparture: s.schDep,
    actualArrival: i === 0 ? null : arrKnown[i]!,
    actualDeparture: i === last ? null : depKnown[i]!,
    expectedArrival: i === 0 ? null : expArr(i),
    expectedDeparture: i === last ? null : expDep(i),
    haltMinutes: s.haltMin ?? null,
  }));

  // How late the bus is, from what is known: at the next stop, or at the end once it is there.
  const refIdx = finished ? last : nextIdx > 0 ? nextIdx : -1;
  const delayMinutes = refIdx > 0 ? Math.max(0, Math.round(((expArr(refIdx) ?? 0) - stops[refIdx]!.schArr!) / 60_000)) : 0;

  // Things that held the bus up, shown from the moment they happen.
  const seen = truth.incidents.filter((x) => x.start <= now);
  const current = motion.seg?.incident != null ? truth.incidents[motion.seg.incident]! : null;
  const updates: { at: number; text: string; minutes: number; code: string }[] = seen.map((x) => ({
    at: x.start,
    text: `${x.label}: ${x.note.charAt(0).toLowerCase()}${x.note.slice(1)}`,
    minutes: x.minutes,
    code: x.code,
  }));
  stops.forEach((s, i) => {
    const d = depKnown[i];
    if (d !== null && s.schDep !== null && d - s.schDep >= 2 * 60_000 && s.kind !== "DROPPING")
      updates.push({ at: d, text: `Left ${s.name} ${Math.round((d - s.schDep) / 60_000)} min late${i === 0 || s.kind === "BOARDING" ? " (waiting for boarding passengers)" : ""}`, minutes: Math.round((d - s.schDep) / 60_000), code: "LATE_START" });
  });
  updates.sort((a, b) => b.at - a.at);

  let event: { kind: string; text: string; since: number | null };
  const fmt = (t: number) => new Date(t + 330 * 60_000).toISOString().slice(11, 16);
  if (!started) {
    const boardingNow = now >= stops[0]!.schDep! - 15 * 60_000;
    event = boardingNow
      ? { kind: "BOARDING", text: `Boarding at ${stops[0]!.name}`, since: null }
      : { kind: "NOT_STARTED", text: `Leaves ${stops[0]!.name} at ${fmt(stops[0]!.schDep!)}`, since: null };
  } else if (finished) {
    event = { kind: "REACHED", text: `Reached ${stops[last]!.name}`, since: arrKnown[last] };
  } else if (current) {
    event = { kind: "INCIDENT", text: current.label, since: current.start };
  } else if (atStop !== null) {
    const s = stops[atStop]!;
    const arrived = arrKnown[atStop]!;
    event =
      now - arrived < 60_000
        ? { kind: "ARRIVED", text: `Arrived at ${s.name}`, since: arrived }
        : { kind: "HALTED", text: (s.haltMin ?? 0) >= 15 ? `Meal break at ${s.name}` : s.kind === "BOARDING" ? `Boarding at ${s.name}` : s.kind === "DROPPING" ? `Passengers getting off at ${s.name}` : `Halted at ${s.name}`, since: arrived };
  } else {
    const prev = [...depKnown.keys()].filter((i) => depKnown[i] !== null).pop() ?? 0;
    const left = depKnown[prev]!;
    event =
      now - left < 60_000
        ? { kind: "DEPARTED", text: `Departed ${stops[prev]!.name}`, since: left }
        : { kind: "RUNNING", text: `On the way to ${stops[nextIdx]?.name ?? stops[last]!.name}`, since: left };
  }

  const nextStop = nextIdx > 0 ? { id: stops[nextIdx]!.id, name: stops[nextIdx]!.name, distanceKm: Math.round(Math.max(0, stops[nextIdx]!.km - motion.km) * 10) / 10, eta: expArr(nextIdx) } : null;
  const travelled = Math.round(motion.km * 10) / 10;
  return {
    busId: meta.id,
    tripId: date,
    fleetNo: meta.fleetNo,
    busName: meta.name,
    operatorName: meta.operatorName,
    routeLabel: `${getCity(meta.fromCityId)?.name ?? meta.fromCityId} → ${getCity(meta.toCityId)?.name ?? meta.toCityId}`,
    source: { cityId: meta.fromCityId, name: getCity(meta.fromCityId)?.name ?? meta.fromCityId, lat: stops[0]!.lat, lng: stops[0]!.lng },
    destination: { cityId: meta.toCityId, name: getCity(meta.toCityId)?.name ?? meta.toCityId, lat: stops[last]!.lat, lng: stops[last]!.lng },
    latitude: pos.lat,
    longitude: pos.lng,
    speedKmh: started && !finished ? motion.speedKmh : 0,
    heading: null,
    accuracyMeters: null,
    lastUpdatedAt: now,
    trackingStatus: finished ? "COMPLETED" : started ? "ACTIVE" : "OFFLINE",
    freshness: "FRESH",
    dataSource: "SIMULATED",
    dataMode: "SCHEDULE",
    distanceTravelledKm: travelled,
    distanceRemainingKm: Math.round(Math.max(0, totalKm - motion.km) * 10) / 10,
    totalDistanceKm: totalKm,
    progressPercent: Math.round((Math.min(totalKm, motion.km) / Math.max(1, totalKm)) * 100),
    delayMinutes,
    nextStop,
    expectedArrival: expArr(last),
    scheduledDeparture: stops[0]!.schDep,
    scheduledArrival: stops[last]!.schArr,
    stops: out,
    routePolyline: road ? road.poly : stops.map((s) => [s.lat, s.lng]),
    routeLegStarts: road?.legStarts,
    roadMarks: road?.marks,
    driverContactAvailable: false,
    event,
    incident: current ? { code: current.code, label: current.label, note: current.note, minutes: current.minutes, start: current.start, end: current.end } : null,
    delayReason: delayMinutes > 0 ? (updates[0]?.text.split(":")[0] ?? null) : null,
    delayUpdates: updates.slice(0, 12),
    // The next few minutes of the run, so the page can move the bus every second between refreshes.
    run: truth.segs.filter((g) => g.t1 >= now - 120_000 && g.t0 <= now + 15 * 60_000),
    serverNow: now,
  };
}

/** The run of a bus that is on the road now, or its next one: yesterday's if it is still running. */
function currentRunDate(departureTime: string, durationMin: number, now: number): string {
  const today = todayIST(now);
  const y = addDays(today, -1);
  return istToEpoch(y, departureTime) + (durationMin + 30) * 60_000 > now ? y : today;
}

export async function searchTrackedBuses(query: string) {
  const term = query.trim().toLowerCase();
  const seen = new Set<string>();
  const results: Array<{
    busId: string;
    fleetNo: string;
    name: string;
    operatorName: string;
    routeLabel: string;
    departureTime: string;
    dataMode: "LIVE" | "SCHEDULE" | "UNAVAILABLE";
    trackingStatus: BusTrackingStatus;
    /** The run to open: the one on the road now, or the next. */
    runDate: string;
  }> = [];
  const now = Date.now();

  try {
    // Support lookup by booking reference
    if (/^[A-Za-z0-9]{6,20}$/.test(query.trim())) {
      const bookingSnap = await db()
        .collection("bookings")
        .where("reference", "==", query.trim().toUpperCase())
        .limit(1)
        .get();
      if (!bookingSnap.empty) {
        const b = bookingSnap.docs[0]!.data() as {
          mode?: string;
          journey?: { busId?: string; journeyDate?: string };
        };
        if (b.mode === "bus" && b.journey?.busId) {
          const meta = await resolveBusMeta(b.journey.busId);
          if (meta) {
            seen.add(meta.id);
            results.push({
              busId: meta.id,
              fleetNo: meta.fleetNo,
              name: meta.name,
              operatorName: meta.operatorName,
              routeLabel: `${getCity(meta.fromCityId)?.name ?? meta.fromCityId} → ${getCity(meta.toCityId)?.name ?? meta.toCityId}`,
              departureTime: meta.departureTime,
              dataMode: "SCHEDULE",
              trackingStatus: "OFFLINE",
              runDate: b.journey.journeyDate ?? currentRunDate(meta.departureTime, meta.durationMin, now),
            });
          }
        }
      }
    }

    const snap = await db().collection("buses").where("active", "==", true).get();
    const words = term.split(/\s+/).filter(Boolean);
    for (const d of snap.docs) {
      const b = { id: d.id, ...(d.data() as Omit<Bus, "id">) };
      if (seen.has(b.id)) continue;
      const from = getCity(b.fromCityId)?.name ?? b.fromCityId;
      const to = getCity(b.toCityId)?.name ?? b.toCityId;
      // Every town the bus calls at, and its bus stands, so "Hosur" or "Madiwala" finds it.
      const hay = `${b.fleetNo} ${b.name} ${busCities(b).map((c) => getCity(c)?.name ?? c).join(" ")} ${busStops(b).map((p) => p.name).join(" ")}`.toLowerCase();
      if (!words.length || words.every((w) => hay.includes(w))) {
        seen.add(b.id);
        results.push({
          busId: b.id,
          fleetNo: b.fleetNo,
          name: b.name,
          operatorName: b.name,
          routeLabel: `${from} → ${to}`,
          departureTime: b.departureTime,
          dataMode: "SCHEDULE",
          trackingStatus: "OFFLINE",
          runDate: currentRunDate(b.departureTime, b.durationMin, now),
        });
      }
    }
  } catch {
    // Firestore unavailable
  }

  return results.slice(0, 40);
}

export async function getBusLiveLocation(
  busId: string,
  tripId: string,
  now: number,
): Promise<BusLiveLocation> {
  const meta = await resolveBusMeta(busId);
  if (!meta) fail("not-found", "Bus not found.");
  // No date given: the run on the road now (one that left last night), or the next one.
  if (tripId === "current") tripId = currentRunDate(meta!.departureTime, meta!.durationMin, now);

  let doc: BusTrackingDoc | null = null;
  if (supabaseEnabled()) {
    const row = await getBusTrackingRow(busId, tripId);
    if (row && row.latitude !== null && row.longitude !== null) {
      doc = {
        busId: row.bus_id,
        tripId: row.trip_id,
        driverId: row.driver_id ?? "",
        latitude: row.latitude,
        longitude: row.longitude,
        speed: row.speed,
        heading: row.heading,
        accuracy: row.accuracy,
        lastUpdatedAt: Number(row.last_updated_at),
        trackingStatus: row.tracking_status,
        source: row.source,
        dataMode: row.data_mode === "LIVE" ? "LIVE" : "SCHEDULE",
      };
    }
  }
  if (!doc) {
    try {
      const snap = await db()
        .collection("busTracking")
        .doc(`${busId}_${tripId}`)
        .get();
      if (snap.exists) {
        doc = snap.data() as BusTrackingDoc;
      }
    } catch {
      // Proceed cleanly with UNAVAILABLE state
    }
  }

  // Without a driver's GPS the bus is shown where it is on its run.
  if (!doc && meta!.stops.every((s) => s.km != null)) return simulateBusLocation(meta!, tripId, now);
  const stopTimes = doc ? await readStopTimes(`${busId}_${tripId}`) : {};
  return formatBusLocation(meta!, tripId, doc, now, stopTimes);
}

export async function getBusRouteAndStops(busId: string) {
  const meta = await resolveBusMeta(busId);
  if (!meta) fail("not-found", "Bus not found.");
  return {
    busId: meta!.id,
    fleetNo: meta!.fleetNo,
    name: meta!.name,
    routeLabel: `${getCity(meta!.fromCityId)?.name ?? meta!.fromCityId} → ${getCity(meta!.toCityId)?.name ?? meta!.toCityId}`,
    stops: meta!.stops,
    routePolyline: meta!.stops.map((s) => [s.lat, s.lng] as [number, number]),
  };
}

/**
 * The bus a crew member means. They know its number (ST-B0001, also typed as "st b0001" or "STB1"), while everything
 * is stored under the bus's own id, which is accepted too. Unknown text is returned as it is, for "Bus not found".
 */
export async function crewBusId(typed: string): Promise<string> {
  const text = typed.trim();
  if (!text || text.includes("/")) return text;
  if ((await db().collection("buses").doc(text).get()).exists) return text;
  const surya = /^st[\s-]*b[\s-]*(\d{1,6})$/i.exec(text);
  const fleetNo = surya ? `ST-B${surya[1]!.padStart(4, "0")}` : text.toUpperCase();
  const found = (await db().collection("buses").where("fleetNo", "==", fleetNo).get()).docs;
  const running = found.filter((d) => d.data().active);
  const match = running.length ? running : found;
  if (match.length > 1) fail("failed-precondition", `More than one bus has the number ${fleetNo}. Ask the operations team to correct it.`);
  return match[0]?.id ?? text;
}

/** Verifies driver authorization for a bus/trip session. Admins are always allowed. */
async function assertDriverAuthorized(
  ctx: CallContext,
  busId: string,
  tripId: string,
): Promise<void> {
  if (!ctx.uid)
    fail("unauthenticated", "Please sign in to access driver tracking.");
  if (ctx.role) return; // ops/super admin authorized

  // Check explicit trackingSessions assignment if one exists for this bus/trip
  const sessionRef = db()
    .collection("trackingSessions")
    .doc(`${busId}_${tripId}`);
  const snap = await sessionRef.get();
  if (snap.exists) {
    const data = snap.data() as { driverId?: string };
    if (data.driverId && data.driverId !== ctx.uid) {
      fail(
        "permission-denied",
        "You are not assigned to this bus/trip tracking session.",
      );
    }
  }

  // Otherwise check driver claim/profile role
  const userSnap = await db().collection("users").doc(ctx.uid!).get();
  const userData = userSnap.data() as
    | { role?: string; assignedBusId?: string }
    | undefined;
  const isDriver = userData?.role === "driver";
  if (!isDriver) {
    fail(
      "permission-denied",
      "Driver or administrator authorization is required to publish GPS locations.",
    );
  }
  if (userData?.assignedBusId && (await crewBusId(userData.assignedBusId)) !== busId) {
    fail(
      "permission-denied",
      "You are not authorized to update another driver's vehicle.",
    );
  }
}

export async function startTrackingSession(
  ctx: CallContext,
  typed: { busId: string; tripId: string; demo?: boolean },
) {
  const input = { ...typed, busId: await crewBusId(typed.busId) };
  await assertDriverAuthorized(ctx, input.busId, input.tripId);
  const meta = await resolveBusMeta(input.busId);
  if (!meta) fail("not-found", "Bus not found.");

  const id = `${input.busId}_${input.tripId}`;
  const sessionRef = db().collection("trackingSessions").doc(id);
  const trackRef = db().collection("busTracking").doc(id);
  const dataMode = "LIVE";

  await sessionRef.set(
    {
      busId: input.busId,
      tripId: input.tripId,
      driverId: ctx.uid,
      status: "ACTIVE",
      dataMode,
      startedAt: ctx.now,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await trackRef.set(
    {
      busId: input.busId,
      tripId: input.tripId,
      driverId: ctx.uid,
      trackingStatus: "ACTIVE",
      dataMode,
      lastUpdatedAt: ctx.now,
      source: "DRIVER_GPS",
    },
    { merge: true },
  );

  await writeAuditAsync(ctx, {
    action: "tracking.session.start",
    entityType: "busTracking",
    entityId: id,
    after: { status: "ACTIVE", dataMode },
  });
  return { sessionId: id, busId: input.busId, status: "ACTIVE", dataMode };
}

export async function updateSessionStatus(
  ctx: CallContext,
  typed: {
    busId: string;
    tripId: string;
    status: "ACTIVE" | "PAUSED" | "COMPLETED";
  },
) {
  const input = { ...typed, busId: await crewBusId(typed.busId) };
  await assertDriverAuthorized(ctx, input.busId, input.tripId);
  const id = `${input.busId}_${input.tripId}`;
  await Promise.all([
    db()
      .collection("trackingSessions")
      .doc(id)
      .set(
        {
          status: input.status,
          updatedAt: FieldValue.serverTimestamp(),
          ...(input.status === "COMPLETED" ? { endedAt: ctx.now } : {}),
        },
        { merge: true },
      ),
    db()
      .collection("busTracking")
      .doc(id)
      .set(
        { trackingStatus: input.status, lastUpdatedAt: ctx.now },
        { merge: true },
      ),
  ]);

  const loc = await getBusLiveLocation(input.busId, input.tripId, ctx.now);
  emitBusLocationUpdate(loc);
  await writeAuditAsync(ctx, {
    action: `tracking.session.${input.status.toLowerCase()}`,
    entityType: "busTracking",
    entityId: id,
    after: { status: input.status },
  });
  return { sessionId: id, status: input.status, location: loc };
}

export async function ingestBusLocation(
  ctx: CallContext,
  typed: GpsLocationInput,
) {
  const input = { ...typed, busId: await crewBusId(typed.busId) };
  await assertDriverAuthorized(ctx, input.busId, input.tripId);
  const tsCheck = validateGpsTimestamp(input.timestamp, ctx.now);
  if (!tsCheck.ok)
    fail("invalid-argument", tsCheck.reason ?? "Invalid GPS timestamp.");

  const meta = await resolveBusMeta(input.busId);
  if (!meta) fail("not-found", "Bus not found.");

  const id = `${input.busId}_${input.tripId}`;
  const sessionSnap = await db().collection("trackingSessions").doc(id).get();
  const sessionData = sessionSnap.data() as
    | { status?: string; dataMode?: "LIVE" | "SCHEDULE"; driverId?: string }
    | undefined;
  if (sessionData?.status === "COMPLETED") {
    fail("failed-precondition", "This tracking session has already ended.");
  }

  const doc: BusTrackingDoc = {
    busId: input.busId,
    tripId: input.tripId,
    driverId: ctx.uid!,
    latitude: Number(input.latitude.toFixed(6)),
    longitude: Number(input.longitude.toFixed(6)),
    speed: input.speed ?? null,
    heading: input.heading ?? null,
    accuracy: input.accuracy ?? null,
    lastUpdatedAt: tsCheck.epoch,
    trackingStatus: "ACTIVE",
    source: "DRIVER_GPS",
    dataMode: sessionData?.dataMode === "SCHEDULE" ? "SCHEDULE" : "LIVE",
  };

  if (supabaseEnabled()) {
    const ok = await upsertBusTrackingRow({
      id,
      bus_id: doc.busId,
      trip_id: doc.tripId,
      driver_id: doc.driverId,
      latitude: doc.latitude,
      longitude: doc.longitude,
      speed: doc.speed,
      heading: doc.heading,
      accuracy: doc.accuracy,
      last_updated_at: doc.lastUpdatedAt,
      tracking_status: doc.trackingStatus,
      source: doc.source,
      data_mode: "LIVE",
    });
    await insertBusTrackingHistoryRow({
      bus_id: doc.busId,
      trip_id: doc.tripId,
      driver_id: doc.driverId,
      latitude: doc.latitude,
      longitude: doc.longitude,
      speed: doc.speed,
      heading: doc.heading,
      accuracy: doc.accuracy,
      last_updated_at: doc.lastUpdatedAt,
      source: doc.source,
      data_mode: "LIVE",
    });
    if (!ok) {
      await db().collection("busTracking").doc(id).set(doc, { merge: true });
    }
  } else {
    await db().collection("busTracking").doc(id).set(doc, { merge: true });
    // Append to separate history collection (never unbounded array in one doc)
    await db()
      .collection("busTrackingHistory")
      .add({
        ...doc,
        recordedAt: FieldValue.serverTimestamp(),
      });
  }

  // Record arrivals and departures at stops from this fix, then build the location with them.
  const first = formatBusLocation(meta!, input.tripId, doc, ctx.now);
  const stopTimes = await recordStopTimes(
    id,
    meta!.stops,
    first.stops.map((s) => s.distanceKmFromStart),
    first.distanceTravelledKm ?? 0,
    doc.lastUpdatedAt,
  );
  const loc = formatBusLocation(meta!, input.tripId, doc, ctx.now, stopTimes);
  // Look up active share tokens for this trip
  const shareSnap = await db()
    .collection("trackingSubscriptions")
    .where("busId", "==", input.busId)
    .where("tripId", "==", input.tripId)
    .where("revoked", "==", false)
    .limit(20)
    .get()
    .catch(() => null);
  const tokens = shareSnap ? shareSnap.docs.map((d) => d.id) : [];
  emitBusLocationUpdate(loc, tokens);

  return { ok: true, location: loc };
}

export async function getTripHistory(tripId: string, limitCount = 100) {
  const safeLimit = Math.min(200, Math.max(1, limitCount));
  if (supabaseEnabled()) {
    const rows = await getTripHistoryRows(tripId, safeLimit);
    if (rows) {
      return rows.map((r) => ({
        latitude: r.latitude,
        longitude: r.longitude,
        speed: r.speed,
        heading: r.heading,
        accuracy: r.accuracy,
        lastUpdatedAt: Number(r.last_updated_at),
        dataMode: r.data_mode,
      }));
    }
  }
  const snap = await db()
    .collection("busTrackingHistory")
    .where("tripId", "==", tripId)
    .orderBy("lastUpdatedAt", "desc")
    .limit(safeLimit)
    .get();
  return snap.docs.map((d) => {
    const data = d.data() as BusTrackingDoc;
    return {
      latitude: data.latitude,
      longitude: data.longitude,
      speed: data.speed,
      heading: data.heading,
      accuracy: data.accuracy,
      lastUpdatedAt: data.lastUpdatedAt,
      dataMode: data.dataMode,
    };
  });
}

export async function createShareToken(
  ctx: CallContext,
  input: { busId: string; tripId: string; expiresInHours?: number },
) {
  if (!ctx.uid)
    fail("unauthenticated", "Please sign in to create a share link.");
  const token = crypto.randomBytes(18).toString("base64url");
  const hours = Math.min(72, Math.max(1, input.expiresInHours ?? 24));
  const expiresAt = ctx.now + hours * 3_600_000;
  await db().collection("trackingSubscriptions").doc(token).set({
    busId: input.busId,
    tripId: input.tripId,
    createdBy: ctx.uid,
    createdAt: ctx.now,
    expiresAt,
    revoked: false,
  });
  return { shareToken: token, expiresAt, path: `/track/share/${token}` };
}

export async function resolveShareToken(
  token: string,
  now: number,
): Promise<BusLiveLocation> {
  const snap = await db().collection("trackingSubscriptions").doc(token).get();
  if (!snap.exists) fail("not-found", "Share link not found or invalid.");
  const d = snap.data() as {
    busId: string;
    tripId: string;
    expiresAt: number;
    revoked?: boolean;
  };
  if (d.revoked) fail("permission-denied", "This share link has been revoked.");
  if (d.expiresAt < now)
    fail("failed-precondition", "This share link has expired.");
  return getBusLiveLocation(d.busId, d.tripId, now);
}

export async function revokeShareToken(ctx: CallContext, token: string) {
  if (!ctx.uid) fail("unauthenticated", "Please sign in.");
  const ref = db().collection("trackingSubscriptions").doc(token);
  const snap = await ref.get();
  if (!snap.exists) fail("not-found", "Share link not found.");
  const d = snap.data() as { createdBy?: string };
  if (d.createdBy !== ctx.uid && !ctx.role)
    fail("permission-denied", "Not authorized to revoke this share link.");
  await ref.update({ revoked: true, revokedAt: ctx.now });
  return { ok: true };
}

export async function getAdminFleetOverview(ctx: CallContext) {
  if (!ctx.role) fail("permission-denied", "Admin access required.");
  const vehicles: BusLiveLocation[] = [];
  if (supabaseEnabled()) {
    const rows = await getAllBusTrackingRows(100);
    if (rows) {
      for (const r of rows) {
        const meta = await resolveBusMeta(r.bus_id);
        if (!meta) continue;
        const doc: BusTrackingDoc = {
          busId: r.bus_id,
          tripId: r.trip_id,
          driverId: r.driver_id ?? "",
          latitude: r.latitude ?? 0,
          longitude: r.longitude ?? 0,
          speed: r.speed,
          heading: r.heading,
          accuracy: r.accuracy,
          lastUpdatedAt: Number(r.last_updated_at),
          trackingStatus: r.tracking_status,
          source: r.source,
          dataMode: r.data_mode === "LIVE" ? "LIVE" : "SCHEDULE",
        };
        vehicles.push(formatBusLocation(meta, doc.tripId, doc, ctx.now));
      }
    }
  }
  if (vehicles.length === 0) {
    const snap = await db().collection("busTracking").limit(100).get();
    for (const d of snap.docs) {
      const doc = d.data() as BusTrackingDoc;
      const meta = await resolveBusMeta(doc.busId);
      if (!meta) continue;
      vehicles.push(formatBusLocation(meta, doc.tripId, doc, ctx.now));
    }
  }
  const active = vehicles.filter(
    (v) => v.trackingStatus === "ACTIVE" && v.freshness !== "OFFLINE",
  ).length;
  const stale = vehicles.filter((v) => v.freshness === "STALE").length;
  const delayed = vehicles.filter((v) => (v.delayMinutes ?? 0) > 10).length;
  const offline = vehicles.filter(
    (v) => v.freshness === "OFFLINE" || v.trackingStatus === "OFFLINE",
  ).length;
  const completed = vehicles.filter(
    (v) => v.trackingStatus === "COMPLETED",
  ).length;

  return {
    summary: {
      total: vehicles.length,
      active,
      stale,
      delayed,
      offline,
      completed,
    },
    vehicles,
    serverNow: ctx.now,
  };
}
