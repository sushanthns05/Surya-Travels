import { describe, expect, it } from "vitest";
import { buildDemoBuses } from "../catalog/demoCatalog";
import { busCities, busFareShare, busSegment, busStartDateFor, busStops, getCity } from "../shared";

const buses = buildDemoBuses("2026-12-22");
const find = (from: string, to: string) => buses.find((b) => b.fromCityId === from && b.toCityId === to)!;

describe("Surya bus routes", () => {
  it("call at the towns on the way, in order, with times that only move forward", () => {
    for (const b of buses) {
      const stops = busStops(b);
      expect(stops[0]!.kind).toBe("BOARDING");
      expect(stops.at(-1)!.kind).toBe("DROPPING");
      for (let i = 1; i < stops.length; i++) {
        const t = (p: (typeof stops)[number]) => p.dayOffset * 1440 + Number(p.time.slice(0, 2)) * 60 + Number(p.time.slice(3));
        expect(t(stops[i]!)).toBeGreaterThan(t(stops[i - 1]!));
        expect(stops[i]!.km).toBeGreaterThan(stops[i - 1]!.km);
      }
      for (const c of busCities(b)) expect(getCity(c), c).toBeTruthy();
    }
  });

  it("Bengaluru → Chennai runs through Hosur, Krishnagiri and Vellore", () => {
    const b = find("bengaluru", "chennai");
    expect(busCities(b)).toEqual(expect.arrayContaining(["hosur", "krishnagiri", "vellore"]));
    expect(b.durationMin).toBeGreaterThan(5 * 60);
    expect(b.durationMin).toBeLessThan(9 * 60);
  });

  it("can be booked between towns on the way, never backwards, for a share of the fare", () => {
    const b = find("bengaluru", "chennai");
    const seg = busSegment(b, "hosur", "vellore")!;
    expect(seg.boarding[0]!.name).toContain("Hosur");
    expect(seg.dropping.at(-1)!.name).toContain("Vellore");
    expect(seg.fareShare).toBeGreaterThan(0.3);
    expect(seg.fareShare).toBeLessThan(0.7);
    expect(busSegment(b, "vellore", "hosur")).toBeNull();
    expect(busSegment(b, "bengaluru", "chennai")!.fareShare).toBe(1);
    const p = busFareShare(b, seg.boarding[0]!.id, seg.dropping[0]!.id)!;
    expect(p.share).toBe(seg.fareShare);
    expect(busFareShare(b, seg.dropping[0]!.id, seg.boarding[0]!.id)).toBeNull();
  });

  it("a town reached after midnight belongs to the run that left the day before", () => {
    const b = buses.find((x) => x.fromCityId === "bengaluru" && x.toCityId === "hyderabad" && busStops(x).some((s) => s.cityId === "kurnool" && s.dayOffset === 1))!;
    expect(b).toBeTruthy();
    expect(busStartDateFor(b, "kurnool", "2026-12-24")).toBe("2026-12-23");
    expect(busStartDateFor(b, "bengaluru", "2026-12-24")).toBe("2026-12-24");
  });
});
