import { describe, it, expect } from "vitest";
import { gpsLocationSchema, validateGpsTimestamp } from "../gps.validation";
import { classifyFreshness, haversineKm, interpolatePoint } from "../geo";
import { distanceAlongRouteKm, estimateBusEtaEpoch } from "../eta.service";
import { DemoTrainTrackingProvider } from "../train.provider";

describe("GPS validation", () => {
  it("accepts valid coordinates", () => {
    const parsed = gpsLocationSchema.parse({
      busId: "demo-bus-ka01",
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

describe("DemoTrainTrackingProvider", () => {
  it("searches builtin demo trains and returns DEMO mode status", async () => {
    const provider = new DemoTrainTrackingProvider();
    const results = await provider.searchTrains("12007");
    expect(results.some((r) => r.trainNumber === "12007")).toBe(true);
    const status = await provider.getLiveStatus("12007", "2026-12-19", Date.now());
    expect(status.dataMode).toBe("DEMO");
    expect(status.stops.length).toBeGreaterThan(2);
    expect(status.provider).toBe("demo_timetable");
  });
});

