import { haversineKm } from "./geo";
import type { GeoPoint } from "./types";

/**
 * Estimates remaining distance along a polyline from the closest point on the route
 * to the end of the polyline. Falls back to Haversine only when polyline has < 2 points.
 */
export function distanceAlongRouteKm(polyline: GeoPoint[], current: GeoPoint, targetIdx?: number): number {
  if (polyline.length < 2) {
    const dest = polyline[0];
    return dest ? Number(haversineKm(current, dest).toFixed(1)) : 0;
  }

  let bestIdx = 0;
  let bestDist = Infinity;
  const endIdx = targetIdx !== undefined ? Math.min(polyline.length - 1, Math.max(0, targetIdx)) : polyline.length - 1;

  for (let i = 0; i <= endIdx; i++) {
    const d = haversineKm(current, polyline[i]!);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }

  let sum = haversineKm(current, polyline[bestIdx]!);
  for (let i = bestIdx; i < endIdx; i++) {
    sum += haversineKm(polyline[i]!, polyline[i + 1]!);
  }
  return Number(sum.toFixed(1));
}

/**
 * Computes an estimated arrival epoch given remaining distance and recent speed.
 * Uses a conservative default cruising speed (45 km/h) when speed is missing or near zero.
 */
export function estimateBusEtaEpoch(
  remainingKm: number,
  speedKmh: number | null,
  now: number,
): { eta: number; confidence: "HIGH" | "MEDIUM" | "LOW" } {
  if (remainingKm <= 0.2) return { eta: now, confidence: "HIGH" };
  const validSpeed = speedKmh !== null && speedKmh >= 10 && speedKmh <= 120;
  const effectiveSpeed = validSpeed ? speedKmh! : 45;
  const hours = remainingKm / effectiveSpeed;
  const eta = Math.round(now + hours * 3_600_000);
  const confidence = validSpeed ? (remainingKm <= 30 ? "HIGH" : "MEDIUM") : "LOW";
  return { eta, confidence };
}

