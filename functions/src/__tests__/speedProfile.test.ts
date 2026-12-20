import { describe, expect, it } from "vitest";
import { naturalRunMs, sectionMotion } from "../shared";

const MIN = 60_000;

/** Km before the end of the section where the train first starts braking. */
function brakingStartsKmOut(span: number, T: number): number {
  for (let ms = 0; ms <= T; ms += 5_000) {
    const m = sectionMotion(span, T, ms);
    if (m.phase === "BRAKING") return span - m.km;
  }
  return 0;
}

describe("train speed profile", () => {
  it("picks up speed steadily after leaving a station, reaching 175+ in about 3 minutes", () => {
    const T = 40 * MIN; // 90 km in 40 min
    const at = [0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150];
    const speeds = at.map((s) => sectionMotion(90, T, s * 1000).speedKmh);
    // Rising every 15 s by a steady, gentle step (no jumps).
    for (let i = 1; i < speeds.length; i++) {
      if (sectionMotion(90, T, at[i]! * 1000).phase !== "ACCELERATING") break;
      expect(speeds[i]! - speeds[i - 1]!).toBeGreaterThan(10);
      expect(speeds[i]! - speeds[i - 1]!).toBeLessThan(25);
    }
    expect(sectionMotion(90, T, 60_000).speedKmh).toBeLessThan(90);
    expect(sectionMotion(90, T, 120_000).speedKmh).toBeLessThan(175);
    // At line speed (the train running ahead of a slow timetable) it settles at 175+ once the climb is done.
    const L = naturalRunMs(90);
    expect(sectionMotion(90, L, 120_000).speedKmh).toBeLessThan(175);
    expect(sectionMotion(90, L, 200_000).speedKmh).toBeGreaterThanOrEqual(174);
  });

  it("starts slowing about 15 km before the station and stops firmly", () => {
    const T = 40 * MIN;
    expect(brakingStartsKmOut(90, T)).toBeGreaterThan(14);
    expect(brakingStartsKmOut(90, T)).toBeLessThan(16);
    // In the last 30 s it comes from approach speed to a stop.
    expect(sectionMotion(90, T, T - 30_000).speedKmh).toBeLessThan(110);
    expect(sectionMotion(90, T, T).speedKmh).toBe(0);
    expect(sectionMotion(90, T, T).km).toBeCloseTo(90, 6);
  });

  it("always covers the section exactly in the given time, short or long", () => {
    for (const [span, mins] of [
      [3, 6],
      [12, 9],
      [36, 53],
      [140, 55],
      [46, 90],
    ] as const) {
      const T = mins * MIN;
      let prev = -1;
      for (let ms = 0; ms <= T; ms += 10_000) {
        const m = sectionMotion(span, T, ms);
        expect(m.km).toBeGreaterThanOrEqual(prev - 1e-9);
        expect(m.speedKmh).toBeLessThanOrEqual(181);
        prev = m.km;
      }
      expect(sectionMotion(span, T, T).km).toBeCloseTo(span, 6);
    }
  });

  it("cruises at 175+ km/h at line speed, 185+ only when catching up", () => {
    const T = naturalRunMs(90);
    for (let ms = 3 * MIN; ms < T - 10 * MIN; ms += 30_000) {
      const m = sectionMotion(90, T, ms);
      expect(m.phase).toBe("CRUISING");
      expect(m.speedKmh).toBeGreaterThanOrEqual(174);
      expect(m.speedKmh).toBeLessThanOrEqual(181);
    }
    const Tc = naturalRunMs(90, true);
    expect(Tc).toBeLessThan(T);
    expect(sectionMotion(90, Tc, 10 * MIN, true).speedKmh).toBeGreaterThanOrEqual(183);
    expect(sectionMotion(90, Tc, 10 * MIN, true).speedKmh).toBeLessThanOrEqual(190);
    // A ghat is run slowly.
    expect(sectionMotion(46, naturalRunMs(46, false, true), 20 * MIN, false, true).speedKmh).toBeLessThan(75);
  });
});
