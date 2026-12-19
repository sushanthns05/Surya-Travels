import crypto from "node:crypto";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { writeAuditAsync } from "../lib/audit";
import type { CallContext } from "../lib/context";
import { getCity, istToEpoch, todayIST, type Bus } from "../shared";
import {
  classifyFreshness,
  getCityCoords,
  haversineKm,
  interpolatePoint,
} from "./geo";
import { distanceAlongRouteKm, estimateBusEtaEpoch } from "./eta.service";
import { validateGpsTimestamp, type GpsLocationInput } from "./gps.validation";
import { emitBusLocationUpdate } from "./socket.server";
import type {
  BusLiveLocation,
  BusStopPoint,
  BusTrackingStatus,
  GeoPoint,
} from "./types";

/** Built-in demo buses so search & tracking work clearly in DEMO mode even before Firestore seeding. */
const BUILTIN_DEMO_BUSES: Array<{
  id: string;
  fleetNo: string;
  name: string;
  operatorName: string;
  fromCityId: string;
  toCityId: string;
  departureTime: string;
  arrivalTime: string;
  stops: Array<{
    id: string;
    name: string;
    kind: "BOARDING" | "DROPPING" | "STOP";
    lat: number;
    lng: number;
  }>;
}> = [
  {
    id: "demo-bus-ka01",
    fleetNo: "KA-01-ST-4012",
    name: "Surya Volvo Multi-Axle (Demo)",
    operatorName: "Surya Travels Express",
    fromCityId: "bengaluru",
    toCityId: "mysuru",
    departureTime: "07:00",
    arrivalTime: "10:15",
    stops: [
      {
        id: "b1",
        name: "Majestic Bus Stand, Bengaluru",
        kind: "BOARDING",
        lat: 12.9776,
        lng: 77.5713,
      },
      {
        id: "b2",
        name: "Kengeri Satellite Town",
        kind: "BOARDING",
        lat: 12.9078,
        lng: 77.4765,
      },
      {
        id: "s1",
        name: "Ramanagara Bypass",
        kind: "STOP",
        lat: 12.715,
        lng: 77.2813,
      },
      {
        id: "s2",
        name: "Mandya Highway Stop",
        kind: "STOP",
        lat: 12.5269,
        lng: 76.8981,
      },
      {
        id: "d1",
        name: "Mysuru Suburban Bus Stand",
        kind: "DROPPING",
        lat: 12.3106,
        lng: 76.6529,
      },
    ],
  },
  {
    id: "demo-bus-ka19",
    fleetNo: "KA-19-ST-8820",
    name: "Coastal Sleeper (Demo)",
    operatorName: "Surya Travels Coastal",
    fromCityId: "bengaluru",
    toCityId: "mangaluru",
    departureTime: "21:30",
    arrivalTime: "06:30",
    stops: [
      {
        id: "b1",
        name: "Yesvantpur, Bengaluru",
        kind: "BOARDING",
        lat: 13.0238,
        lng: 77.5504,
      },
      {
        id: "s1",
        name: "Hassan Bypass",
        kind: "STOP",
        lat: 13.0068,
        lng: 76.1023,
      },
      {
        id: "s2",
        name: "Sakleshpur Ghat",
        kind: "STOP",
        lat: 12.9442,
        lng: 75.7866,
      },
      {
        id: "d1",
        name: "Mangaluru KSRTC Stand",
        kind: "DROPPING",
        lat: 12.8855,
        lng: 74.8419,
      },
    ],
  },
];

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
  dataMode: "LIVE" | "DEMO";
}

function defaultStopsForBus(
  bus: Bus,
): Array<{
  id: string;
  name: string;
  kind: "BOARDING" | "DROPPING" | "STOP";
  lat: number;
  lng: number;
}> {
  const from = getCityCoords(bus.fromCityId) ?? { lat: 12.9716, lng: 77.5946 };
  const to = getCityCoords(bus.toCityId) ?? { lat: 12.2958, lng: 76.6394 };
  const pts = [
    ...bus.boardingPoints.map((p, i, arr) => ({
      id: p.id,
      name: p.name,
      kind: "BOARDING" as const,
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

async function resolveBusMeta(busId: string) {
  const builtin = BUILTIN_DEMO_BUSES.find(
    (b) => b.id === busId || b.fleetNo.toLowerCase() === busId.toLowerCase(),
  );
  if (builtin) {
    return {
      ...builtin,
      isDemo: true,
    };
  }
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

function formatBusLocation(
  meta: NonNullable<Awaited<ReturnType<typeof resolveBusMeta>>>,
  tripId: string,
  doc: BusTrackingDoc | null,
  now: number,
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

  const stops: BusStopPoint[] = stopsRaw.map((s, idx) => ({
    id: s.id,
    name: s.name,
    kind: s.kind,
    lat: s.lat,
    lng: s.lng,
    scheduledTime:
      idx === 0 ? schDep : idx === stopsRaw.length - 1 ? schArr : null,
    eta:
      idx === nextStopIdx && nextEtaInfo
        ? nextEtaInfo.eta
        : idx === stopsRaw.length - 1 && finalEtaInfo
          ? finalEtaInfo.eta
          : null,
    distanceKmFromStart: cum[idx] ?? 0,
    status:
      hasLiveDoc && (cum[idx] ?? 0) <= travelledKm + 0.5
        ? "COMPLETED"
        : "UPCOMING",
  }));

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
    dataSource: doc?.source ?? (meta.isDemo ? "SIMULATED_DEMO" : "DRIVER_GPS"),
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
    routePolyline: stopsRaw.map((s) => [s.lat, s.lng]),
    driverContactAvailable: false,
  };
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
    dataMode: "LIVE" | "DEMO" | "UNAVAILABLE";
    trackingStatus: BusTrackingStatus;
  }> = [];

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
          journey?: { busId?: string };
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
              dataMode: meta.isDemo ? "DEMO" : "LIVE",
              trackingStatus: "OFFLINE",
            });
          }
        }
      }
    }

    const snap = await db()
      .collection("buses")
      .where("active", "==", true)
      .limit(50)
      .get();
    for (const d of snap.docs) {
      const b = { id: d.id, ...(d.data() as Omit<Bus, "id">) };
      if (seen.has(b.id)) continue;
      const from = getCity(b.fromCityId)?.name ?? b.fromCityId;
      const to = getCity(b.toCityId)?.name ?? b.toCityId;
      const hay = `${b.fleetNo} ${b.name} ${from} ${to}`.toLowerCase();
      if (!term || hay.includes(term)) {
        seen.add(b.id);
        results.push({
          busId: b.id,
          fleetNo: b.fleetNo,
          name: b.name,
          operatorName: b.name,
          routeLabel: `${from} → ${to}`,
          departureTime: b.departureTime,
          dataMode: b.isDemo ? "DEMO" : "UNAVAILABLE",
          trackingStatus: "OFFLINE",
        });
      }
    }
  } catch {
    // Firestore unavailable; fall through to builtin demo catalog
  }

  for (const b of BUILTIN_DEMO_BUSES) {
    if (seen.has(b.id)) continue;
    const from = getCity(b.fromCityId)?.name ?? b.fromCityId;
    const to = getCity(b.toCityId)?.name ?? b.toCityId;
    const hay =
      `${b.fleetNo} ${b.name} ${b.operatorName} ${from} ${to}`.toLowerCase();
    if (!term || hay.includes(term)) {
      results.push({
        busId: b.id,
        fleetNo: b.fleetNo,
        name: b.name,
        operatorName: b.operatorName,
        routeLabel: `${from} → ${to}`,
        departureTime: b.departureTime,
        dataMode: "DEMO",
        trackingStatus: "OFFLINE",
      });
    }
  }

  return results.slice(0, 25);
}

export async function getBusLiveLocation(
  busId: string,
  tripId: string,
  now: number,
): Promise<BusLiveLocation> {
  const meta = await resolveBusMeta(busId);
  if (!meta) fail("not-found", "Bus not found.");

  let doc: BusTrackingDoc | null = null;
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

  return formatBusLocation(meta!, tripId, doc, now);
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
  if (userData?.assignedBusId && userData.assignedBusId !== busId) {
    fail(
      "permission-denied",
      "You are not authorized to update another driver's vehicle.",
    );
  }
}

export async function startTrackingSession(
  ctx: CallContext,
  input: { busId: string; tripId: string; demo?: boolean },
) {
  await assertDriverAuthorized(ctx, input.busId, input.tripId);
  const meta = await resolveBusMeta(input.busId);
  if (!meta) fail("not-found", "Bus not found.");

  const id = `${input.busId}_${input.tripId}`;
  const sessionRef = db().collection("trackingSessions").doc(id);
  const trackRef = db().collection("busTracking").doc(id);
  const dataMode = input.demo ? "DEMO" : "LIVE";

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
  return { sessionId: id, status: "ACTIVE", dataMode };
}

export async function updateSessionStatus(
  ctx: CallContext,
  input: {
    busId: string;
    tripId: string;
    status: "ACTIVE" | "PAUSED" | "COMPLETED";
  },
) {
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
  input: GpsLocationInput,
) {
  await assertDriverAuthorized(ctx, input.busId, input.tripId);
  const tsCheck = validateGpsTimestamp(input.timestamp, ctx.now);
  if (!tsCheck.ok)
    fail("invalid-argument", tsCheck.reason ?? "Invalid GPS timestamp.");

  const meta = await resolveBusMeta(input.busId);
  if (!meta) fail("not-found", "Bus not found.");

  const id = `${input.busId}_${input.tripId}`;
  const sessionSnap = await db().collection("trackingSessions").doc(id).get();
  const sessionData = sessionSnap.data() as
    | { status?: string; dataMode?: "LIVE" | "DEMO"; driverId?: string }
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
    dataMode: sessionData?.dataMode === "DEMO" ? "DEMO" : "LIVE",
  };

  await db().collection("busTracking").doc(id).set(doc, { merge: true });
  // Append to separate history collection (never unbounded array in one doc)
  await db()
    .collection("busTrackingHistory")
    .add({
      ...doc,
      recordedAt: FieldValue.serverTimestamp(),
    });

  const loc = formatBusLocation(meta!, input.tripId, doc, ctx.now);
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
  const snap = await db().collection("busTracking").limit(100).get();
  const vehicles: BusLiveLocation[] = [];
  for (const d of snap.docs) {
    const doc = d.data() as BusTrackingDoc;
    const meta = await resolveBusMeta(doc.busId);
    if (!meta) continue;
    vehicles.push(formatBusLocation(meta, doc.tripId, doc, ctx.now));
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
