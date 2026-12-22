import { describe, expect, it } from "vitest";
import { busDriveAt, busRunIncidents, type BusRunSeg, type BusRunStopIn, type RoadMark } from "../shared";

// 20 km in 24 minutes, after standing at a stop.
const MOVE: BusRunSeg = { t0: 60_000, t1: 60_000 + 24 * 60_000, km0: 5, km1: 25, kind: "MOVE" };
const segs: BusRunSeg[] = [{ t0: 0, t1: 60_000, km0: 5, km1: 5, kind: "DWELL", stop: 1 }, MOVE];
const marks: RoadMark[] = [[5.8, "S"], [6.4, "S"], [7.1, "B"], [7.15, "B"], [9, "S"], [12, "T"], [15, "H"], [18, "L"], [20, "S"], [22, "S"], [24.5, "B"]];
const at = (t: number, m = marks, seed = "bus|2026-12-23") => busDriveAt(segs, m, seed, t);
const everySecond = (m = marks, seed?: string) => {
  const out = [];
  for (let t = MOVE.t0; t < MOVE.t1; t += 1000) out.push({ t, ...at(t, m, seed) });
  return out;
};

describe("bus driving on the real road", () => {
  it("starts and arrives exactly when the run says, moving smoothly and never backwards", () => {
    for (const seed of ["a", "b", "c", "d", "e"]) {
      const run = everySecond(marks, seed);
      expect(run[0]!.km).toBeCloseTo(5, 5);
      expect(at(MOVE.t1 - 1, marks, seed).km).toBeCloseTo(25, 3);
      for (let i = 1; i < run.length; i++) {
        const step = (run[i]!.km - run[i - 1]!.km) * 1000;
        expect(step).toBeGreaterThanOrEqual(-1e-6);
        // Never a jump, and the speed shown is the speed driven.
        expect(Math.abs(step - (run[i]!.speedKmh + run[i - 1]!.speedKmh) / 7.2)).toBeLessThan(0.8);
        expect(Math.abs(run[i]!.speedKmh - run[i - 1]!.speedKmh)).toBeLessThanOrEqual(5);
        expect(run[i]!.speedKmh).toBeLessThanOrEqual(95);
      }
    }
  });

  it("goes slowly over bumps, tolls, crossings and hairpins, and faster in between", () => {
    const run = everySecond();
    const speedAt = (km: number) => run.reduce((a, b) => (Math.abs(b.km - km) < Math.abs(a.km - km) ? b : a)).speedKmh;
    for (const km of [7.1, 7.15, 24.5]) expect(speedAt(km)).toBeLessThanOrEqual(18);
    expect(speedAt(12)).toBeLessThanOrEqual(15);
    expect(speedAt(18)).toBeLessThanOrEqual(19);
    expect(speedAt(15)).toBeLessThanOrEqual(22);
    expect(Math.max(...run.map((r) => r.speedKmh))).toBeGreaterThan(55);
  });

  it("stands at some signals, the same ones for everybody", () => {
    const red = new Set<string>();
    let green = 0;
    for (let d = 1; d <= 20; d++) {
      const run = everySecond(marks, `bus|${d}`);
      const waits = run.filter((r) => r.at?.waiting);
      for (const w of waits) {
        expect(w.at!.kind).toBe("S");
        expect(w.speedKmh).toBe(0);
        expect(w.at!.km - w.km).toBeGreaterThanOrEqual(0);
        expect(w.at!.km - w.km).toBeLessThan(0.015);
        red.add(`${d}|${w.at!.km}`);
      }
      green += 5 - new Set(waits.map((w) => w.at!.km)).size;
      expect(everySecond(marks, `bus|${d}`)).toEqual(run);
    }
    expect(red.size).toBeGreaterThan(20);
    expect(green).toBeGreaterThan(20);
  });

  it("still arrives on time when the road has more to stop for than the time allows", () => {
    const many: RoadMark[] = Array.from({ length: 180 }, (_, i) => [5.1 + i * 0.11, i % 2 ? "S" : "B"]);
    expect(at(MOVE.t1 - 1, many).km).toBeCloseTo(25, 2);
    expect(at(MOVE.t0 + 12 * 60_000, many).km).toBeGreaterThan(10);
  });

  it("still slows for every bump when it is late, only less", () => {
    // 60 km in 43 minutes (84 km/h all told), with a row of rumble strips every 2 km.
    const late: BusRunSeg = { t0: 0, t1: 43 * 60_000, km0: 0, km1: 60, kind: "MOVE" };
    const strips: RoadMark[] = Array.from({ length: 29 }, (_, i) => [2 + i * 2, "B"]);
    const run = [];
    for (let t = 0; t < late.t1; t += 500) run.push(busDriveAt([late], strips, "late", t));
    for (const [km] of strips) {
      const over = run.reduce((a, b) => (Math.abs(b.km - km) < Math.abs(a.km - km) ? b : a)).speedKmh;
      const between = run.reduce((a, b) => (Math.abs(b.km - km - 1) < Math.abs(a.km - km - 1) ? b : a)).speedKmh;
      expect(over).toBeLessThanOrEqual(76);
      expect(between - over).toBeGreaterThan(5);
    }
    expect(run.at(-1)!.km).toBeCloseTo(60, 1);
  });

  it("holds the bus up at a real toll plaza, crossing or signal, or not at all", () => {
    const stop = (i: number, km: number): BusRunStopIn => ({ id: `${i}`, name: `Stop ${i}`, kind: "STOP", km, lat: 13, lng: 77, schArr: i * 3_600_000, schDep: i * 3_600_000 });
    const stops = Array.from({ length: 8 }, (_, i) => stop(i, i * 60));
    const road: RoadMark[] = stops.flatMap((s): RoadMark[] => [[s.km + 21, "T"], [s.km + 33, "L"], [s.km + 44, "S"]]);
    const kind = { TOLL: "T", LEVEL_CROSSING: "L", SIGNAL: "S" } as Record<string, string>;
    let checked = 0;
    for (let d = 0; d < 60; d++) {
      for (const x of busRunIncidents(`x|${d}`, stops, false, road)) {
        if (!kind[x.code]) continue;
        checked++;
        expect(road.some(([km, k]) => k === kind[x.code] && km === x.km)).toBe(true);
      }
      expect(busRunIncidents(`x|${d}`, stops, false, []).every((x) => !kind[x.code])).toBe(true);
    }
    expect(checked).toBeGreaterThan(10);
  });
});
