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

  it("coastal towns, Humnabad and Bidar have direct buses to and from Bengaluru", () => {
    for (const town of ["udupi", "kundapura", "byndoor", "bhatkal", "murdeshwar", "honnavar", "kumta", "humnabad", "bidar"]) {
      expect(buses.filter((b) => busSegment(b, "bengaluru", town)).length, town).toBeGreaterThanOrEqual(5);
      expect(buses.filter((b) => busSegment(b, town, "bengaluru")).length, town).toBeGreaterThanOrEqual(5);
    }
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

describe("bus roads", () => {
  it("every route has its real road, and the bus is on it at each bus stand", async () => {
    const { busRoad } = await import("../catalog/demoCatalog");
    const { BUS_CORRIDORS, busRoadPointAtKm, roadCum } = await import("../shared");
    for (const c of BUS_CORRIDORS) {
      const legs = busRoad(c);
      expect(legs, `${c.from}-${c.to}`).toBeTruthy();
      const stands = [...c.start.map((p) => [p[2], p[3]]), ...c.via.map((p) => [p[3], p[4]]), ...c.end.map((p) => [p[2], p[3]])];
      const poly: [number, number][] = [];
      const legStarts: number[] = [];
      for (const l of legs!) {
        if (poly.length) poly.pop();
        legStarts.push(poly.length);
        poly.push(...l.pts);
      }
      const km = [0];
      for (const l of legs!) km.push(km[km.length - 1]! + l.km);
      const cum = roadCum(poly);
      stands.forEach(([lat, lng], i) => {
        const p = busRoadPointAtKm(poly, cum, legStarts, km, km[i]!);
        // Within about 600 m of the bus stand (the road passes in front of it).
        expect(Math.hypot((p.lat - lat!) * 110.5, (p.lng - lng!) * 108), `${c.from}-${c.to} stop ${i}`).toBeLessThan(0.6);
      });
    }
  });

  it("timetables use the real road distance", () => {
    const b = find("bengaluru", "karwar");
    expect(b.droppingPoints.at(-1)!.km).toBeGreaterThan(550);
    expect(busCities(b)).toEqual(expect.arrayContaining(["hubballi", "yellapur", "ankola"]));
    expect(busSegment(find("mangaluru", "karwar"), "udupi", "murdeshwar")).toBeTruthy();
    expect(find("bengaluru", "kalaburagi")).toBeTruthy();
  });
});
