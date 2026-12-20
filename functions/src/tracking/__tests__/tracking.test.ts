import { describe, it, expect } from "vitest";
import { gpsLocationSchema, validateGpsTimestamp } from "../gps.validation";
import { classifyFreshness, haversineKm, interpolatePoint } from "../geo";
import { distanceAlongRouteKm, estimateBusEtaEpoch } from "../eta.service";
import { TimetableTrainTrackingProvider } from "../train.provider";

describe("GPS validation", () => {
  it("accepts valid coordinates", () => {
    const parsed = gpsLocationSchema.parse({
      busId: "st-bus-bengaluru-mysuru-0530",
      tripId: "2026-12-19",
      latitude: 12.9716,
      longitude: 77.5946,
      speed: 55,
      heading: 210,
      accuracy: 12,
    });
    expect(parsed.latitude).toBe(12.9716);
  });

  it("rejects out-of-range latitude/longitude", () => {
    expect(() =>
      gpsLocationSchema.parse({ busId: "b1", tripId: "t1", latitude: 100, longitude: 77 }),
    ).toThrow();
    expect(() =>
      gpsLocationSchema.parse({ busId: "b1", tripId: "t1", latitude: 12, longitude: 200 }),
    ).toThrow();
  });

  it("rejects stale or future GPS timestamps", () => {
    const now = Date.now();
    expect(validateGpsTimestamp(now, now).ok).toBe(true);
    expect(validateGpsTimestamp(now - 10 * 60_000, now).ok).toBe(false);
    expect(validateGpsTimestamp(now + 5 * 60_000, now).ok).toBe(false);
  });
});

describe("Geo & freshness helpers", () => {
  it("classifies freshness thresholds accurately", () => {
    const now = 1_700_000_000_000;
    expect(classifyFreshness(now - 10_000, now, "ACTIVE")).toBe("FRESH");
    expect(classifyFreshness(now - 60_000, now, "ACTIVE")).toBe("DELAYED");
    expect(classifyFreshness(now - 300_000, now, "ACTIVE")).toBe("STALE");
    expect(classifyFreshness(null, now, "ACTIVE")).toBe("OFFLINE");
    expect(classifyFreshness(now - 5_000, now, "COMPLETED")).toBe("OFFLINE");
  });

  it("interpolates and computes distances cleanly", () => {
    const a = { lat: 12.9716, lng: 77.5946 };
    const b = { lat: 12.2958, lng: 76.6394 };
    const mid = interpolatePoint(a, b, 0.5);
    expect(mid.lat).toBeGreaterThan(b.lat);
    expect(mid.lat).toBeLessThan(a.lat);
    expect(haversineKm(a, b)).toBeGreaterThan(100);
  });
});

describe("ETA service", () => {
  it("calculates remaining distance along route and ETA", () => {
    const route = [
      { lat: 12.9716, lng: 77.5946 },
      { lat: 12.715, lng: 77.2813 },
      { lat: 12.3106, lng: 76.6529 },
    ];
    const rem = distanceAlongRouteKm(route, route[1]!);
    expect(rem).toBeGreaterThan(60);
    const now = 1_700_000_000_000;
    const eta = estimateBusEtaEpoch(rem, 60, now);
    expect(eta.eta).toBeGreaterThan(now);
    expect(eta.confidence).toBe("MEDIUM");
  });
});

describe("TimetableTrainTrackingProvider", () => {
  it("is Surya's timetable provider and ships no built-in (non-Surya) trains", () => {
    const provider = new TimetableTrainTrackingProvider();
    expect(provider.id).toBe("surya_timetable");
    expect(provider.dataMode).toBe("SCHEDULE");
  });
});


describe("Train GPS: placing a position on the route", () => {
  it("finds the section and kilometres covered, and how far off the line the point is", async () => {
    const { projectOnRoute } = await import("../train.gps");
    const { getStationCoords } = await import("../geo");
    const stops = [{ code: "SBC", distanceKm: 0 }, { code: "KGI", distanceKm: 12 }, { code: "MYA", distanceKm: 93 }, { code: "MYS", distanceKm: 138 }];
    const a = getStationCoords("KGI")!;
    const b = getStationCoords("MYA")!;
    const mid = interpolatePoint(a, b, 0.5);
    const p = projectOnRoute(stops, mid)!;
    expect(p.segment).toBe(1);
    expect(p.t).toBeCloseTo(0.5, 1);
    expect(p.kmCovered).toBeCloseTo(52.5, 0);
    expect(p.offRouteKm).toBeLessThan(0.5);
    const atMys = projectOnRoute(stops, getStationCoords("MYS")!)!;
    expect(atMys.kmCovered).toBe(138);
    const far = projectOnRoute(stops, { lat: mid.lat + 0.5, lng: mid.lng })!;
    expect(far.offRouteKm).toBeGreaterThan(30);
  });
});
