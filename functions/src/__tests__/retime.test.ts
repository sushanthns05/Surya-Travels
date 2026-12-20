import { describe, expect, it } from "vitest";
import { buildDemoTrains } from "../catalog/demoCatalog";
import { isGhatSection, naturalRunMs, retimedStops, retimeMargin, timeToMinutes, trainForJourney, trainOn, type Train } from "../shared";

const trains = buildDemoTrains() as Train[];
const abs = (t: string, day: number) => timeToMinutes(t) + day * 1440;

describe("faster Express timetable", () => {
  const t = trains.find((x) => x.number === "92601")!;
  const fast = retimedStops(t);

  it("keeps the first departure and every halt, and reaches later stations earlier", () => {
    expect(fast[0]).toEqual(t.stops[0]);
    expect(fast.map((s) => s.code)).toEqual(t.stops.map((s) => s.code));
    for (let k = 1; k < fast.length - 1; k++) {
      const o = t.stops[k]!;
      const n = fast[k]!;
      const dwell = (x: typeof o) => (abs(x.departure!, x.dayOffset) - abs(x.arrival!, x.dayOffset) + 1440) % 1440;
      expect(dwell(n)).toBe(dwell(o));
      expect(abs(n.arrival!, n.dayOffset)).toBeLessThanOrEqual(abs(o.arrival!, o.dayOffset));
    }
  });

  it("gives each section its line-speed time plus 5–10 minutes (or the old time, if that was shorter)", () => {
    for (let k = 1; k < fast.length; k++) {
      const a = fast[k - 1]!;
      const b = fast[k]!;
      const run = abs(b.arrival!, b.dayOffset) - (abs(a.departure!, a.dayOffset) + (timeToMinutes(a.departure!) < timeToMinutes(a.arrival ?? a.departure!) ? 1440 : 0));
      const line = Math.ceil(naturalRunMs(b.distanceKm - a.distanceKm, false, isGhatSection(a.code, b.code)) / 60_000);
      const margin = retimeMargin(t.number, b.code);
      expect(margin).toBeGreaterThanOrEqual(5);
      expect(margin).toBeLessThanOrEqual(10);
      expect(run).toBeLessThanOrEqual(line + margin);
    }
  });

  it("covers Express, Superfast and Night Express only, from the switch-on date", () => {
    const local = trains.find((x) => x.type === "Passenger")!;
    expect(trainOn(local, "2026-12-30", "2026-12-24")).toBe(local);
    expect(trainOn(t, "2026-12-23", "2026-12-24")).toBe(t);
    expect(trainOn(t, "2026-12-24", null)).toBe(t);
    expect(trainOn(t, "2026-12-24", "2026-12-24").stops).toEqual(fast);
    // Udupi on 25 Dec is the 24 Dec trip on both timetables (00:47 vs 02:58, next day).
    expect(trainForJourney(t, "UD", "2026-12-25", "2026-12-24").stops).toEqual(fast);
    expect(trainForJourney(t, "UD", "2026-12-24", "2026-12-24")).toBe(t);
  });

  it("never makes any train slower", () => {
    for (const x of trains.filter((y) => ["Express", "Superfast", "Night Express"].includes(y.type))) {
      const n = retimedStops(x).at(-1)!;
      const o = x.stops.at(-1)!;
      expect(abs(n.arrival!, n.dayOffset)).toBeLessThanOrEqual(abs(o.arrival!, o.dayOffset));
    }
  });
});
