import { describe, expect, it } from "vitest";
import { buildDemoTrains } from "../catalog/demoCatalog";
import { runIncidents } from "../tracking/incidents";

const trains = buildDemoTrains("2026-12-20");
const DAYS = ["2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"];
const of = (n: string, d: string) => {
  const t = trains.find((x) => x.number === n)!;
  return runIncidents(t.number, d, t.stops.map((s) => ({ ...s, name: s.code })), t.stops[0]!.departure);
};

describe("everyday stops on the line", () => {
  it("gives a night run on the Karwar line two or three stops, spread along the journey", () => {
    for (const d of DAYS) {
      const list = of("592006", d); // Kengeri 18:40 → Karwar
      expect(list.length).toBeGreaterThanOrEqual(2);
      expect(list.length).toBeLessThanOrEqual(3);
      expect(new Set(list.map((x) => x.stopIndex)).size).toBe(list.length);
      for (const x of list) {
        expect(x.minutes).toBeGreaterThanOrEqual(3);
        expect(x.minutes).toBeLessThanOrEqual(15);
        expect(x.label.length).toBeGreaterThan(5);
      }
    }
  });

  it("is the same every time for a run, and differs from day to day", () => {
    expect(of("92611", "2026-12-22")).toEqual(of("92611", "2026-12-22"));
    const days = DAYS.map((d) => JSON.stringify(of("92611", d)));
    expect(new Set(days).size).toBeGreaterThan(1);
  });

  it("stops part way along a section, never at a station", () => {
    const t = trains.find((x) => x.number === "92611")!;
    for (const d of DAYS)
      for (const x of of("92611", d)) {
        const span = t.stops[x.stopIndex + 1]!.distanceKm - t.stops[x.stopIndex]!.distanceKm;
        expect(x.km).toBeGreaterThan(0);
        expect(x.km).toBeLessThan(span);
      }
  });

  it("can be turned off", () => {
    process.env.RUN_INCIDENTS = "false";
    try {
      expect(of("592006", "2026-12-22")).toEqual([]);
    } finally {
      delete process.env.RUN_INCIDENTS;
    }
  });
});
