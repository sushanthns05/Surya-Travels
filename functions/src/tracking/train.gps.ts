/**
 * Live GPS for Surya trains. The crew (loco pilot or guard, role "driver") or an admin sends the train's phone/GPS
 * position from the crew page every few seconds. The tracker then shows the real position and speed, and works
 * out the delay and the arrival times ahead from where the train really is, instead of from the timetable.
 */
import { z } from "../shared/zod";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { getStationCoords, haversineKm } from "./geo";
import { projectOnTrack, trainTrack } from "./railTrack";
import { validateGpsTimestamp } from "./gps.validation";
import type { GeoPoint } from "./types";

export const trainGpsSchema = z.object({
  trainNumber: z.string().trim().min(1).max(10).regex(/^[A-Za-z0-9-]+$/),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  speed: z.number().finite().min(0).max(250).nullable().optional(), // km/h, from the device
  heading: z.number().finite().min(0).max(360).nullable().optional(),
  accuracy: z.number().finite().min(0).max(5000).nullable().optional(), // metres
  timestamp: z.number().finite().optional(),
});
export type TrainGpsInput = z.infer<typeof trainGpsSchema>;

export interface TrainGpsFix {
  lat: number;
  lng: number;
  speedKmh: number | null;
  heading: number | null;
  accuracyM: number | null;
  at: number;
  uid: string;
  prev?: { lat: number; lng: number; at: number } | null;
}

/** A position counts as live for 3 minutes; after that the tracker falls back to the timetable. */
export const TRAIN_GPS_FRESH_MS = 3 * 60_000;
/** Faster than any Surya train can run: a fix implying this is a GPS glitch and is ignored. */
const MAX_PLAUSIBLE_KMH = 220;
/** Fixes less precise than this are stored but not used for position. */
export const MAX_USABLE_ACCURACY_M = 1500;

export const trainGpsId = (trainId: string, startDate: string) => `${trainId}_${startDate}`;

export async function assertCrewAuthorized(ctx: CallContext): Promise<void> {
  if (!ctx.uid) fail("unauthenticated", "Please sign in to send train GPS.");
  if (ctx.role) return; // admins
  const user = (await db().collection("users").doc(ctx.uid!).get()).data() as { role?: string; disabled?: boolean } | undefined;
  if (user?.role !== "driver" || user.disabled) fail("permission-denied", "Only Surya crew accounts can send train GPS.");
}

/** Stores a fix for one run. Returns the fix used (with speed worked out when the device gives none). */
export async function storeTrainFix(ctx: CallContext, trainId: string, input: TrainGpsInput): Promise<{ ok: boolean; fix?: TrainGpsFix; ignored?: string }> {
  const ts = validateGpsTimestamp(input.timestamp, ctx.now);
  if (!ts.ok) fail("invalid-argument", ts.reason ?? "Invalid GPS timestamp.");
  const ref = db().collection("trainGps").doc(trainGpsId(trainId, input.startDate));
  const prev = (await ref.get()).data() as TrainGpsFix | undefined;
  const point = { lat: Number(input.latitude.toFixed(6)), lng: Number(input.longitude.toFixed(6)) };
  let speed = input.speed ?? null;
  if (prev && ts.epoch > prev.at) {
    const hours = (ts.epoch - prev.at) / 3_600_000;
    const km = haversineKm(prev, point);
    const implied = hours > 0 ? km / hours : 0;
    // Ignore jumps no train can make (bad GPS fix); keep the last good position.
    if (hours * 3600 >= 3 && implied > MAX_PLAUSIBLE_KMH && (input.accuracy ?? 0) > 50) return { ok: false, ignored: "Position jump too large; GPS fix ignored." };
    if (speed === null && hours * 3600 >= 3) speed = Math.round(implied);
  } else if (prev && ts.epoch <= prev.at) {
    return { ok: false, ignored: "Older than the last position received." };
  }
  const fix: TrainGpsFix = {
    ...point,
    speedKmh: speed === null ? null : Math.round(speed),
    heading: input.heading ?? null,
    accuracyM: input.accuracy === null || input.accuracy === undefined ? null : Math.round(input.accuracy),
    at: ts.epoch,
    uid: ctx.uid!,
    prev: prev ? { lat: prev.lat, lng: prev.lng, at: prev.at } : null,
  };
  await ref.set({ ...fix, trainId, startDate: input.startDate });
  await db().collection("trainGpsHistory").add({ trainId, startDate: input.startDate, ...point, speedKmh: fix.speedKmh, accuracyM: fix.accuracyM, at: fix.at, uid: ctx.uid });
  return { ok: true, fix };
}

export async function readTrainFix(trainId: string, startDate: string): Promise<TrainGpsFix | null> {
  try {
    const s = await db().collection("trainGps").doc(trainGpsId(trainId, startDate)).get();
    return s.exists ? (s.data() as TrainGpsFix) : null;
  } catch {
    return null;
  }
}

export interface RouteProjection {
  /** Index of the stop the train last passed; the train is between it and the next stop. */
  segment: number;
  /** 0–1 along that section. */
  t: number;
  kmCovered: number;
  /** Straight-line distance from the line drawn between stations, km. */
  offRouteKm: number;
}

/**
 * Places a GPS point on the train's route: finds the section (pair of consecutive stops) the point is closest to
 * and how far along it is, giving the kilometres covered from the origin.
 */
export function projectOnRoute(stops: { code: string; distanceKm: number }[], p: GeoPoint): RouteProjection | null {
  // On the real railway line when the train is near it.
  const track = trainTrack(stops);
  const on = track ? projectOnTrack(track, p) : null;
  if (on && on.offKm < 2) {
    let i = 0;
    while (i < stops.length - 2 && on.km >= stops[i + 1]!.distanceKm) i++;
    const span = stops[i + 1]!.distanceKm - stops[i]!.distanceKm;
    return { segment: i, t: span > 0 ? (on.km - stops[i]!.distanceKm) / span : 0, kmCovered: Math.round(on.km * 10) / 10, offRouteKm: Math.round(on.offKm * 100) / 100 };
  }
  let best: RouteProjection | null = null;
  const kx = 111.32 * Math.cos((p.lat * Math.PI) / 180);
  const ky = 110.57;
  for (let i = 0; i < stops.length - 1; i++) {
    const a = getStationCoords(stops[i]!.code);
    const b = getStationCoords(stops[i + 1]!.code);
    if (!a || !b) continue;
    const ax = (a.lng - p.lng) * kx;
    const ay = (a.lat - p.lat) * ky;
    const bx = (b.lng - p.lng) * kx;
    const by = (b.lat - p.lat) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (!best || off < best.offRouteKm - 1e-9) {
      const km = stops[i]!.distanceKm + t * (stops[i + 1]!.distanceKm - stops[i]!.distanceKm);
      best = { segment: i, t, kmCovered: Math.round(km * 10) / 10, offRouteKm: Math.round(off * 100) / 100 };
    }
  }
  return best;
}
