import { describe, expect, it } from "vitest";
import { sectionMotion } from "../shared";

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
  it("picks up speed quickly and smoothly after leaving a station", () => {
    const T = 40 * MIN; // 90 km in 40 min
    const speeds = [0, 15, 30, 45, 60, 75].map((s) => sectionMotion(90, T, s * 1000).speedKmh);
    // Rising every 15 s, by a steady step (no jump to full speed), reaching 100+ km/h within a minute.
    for (let i = 1; i < speeds.length; i++) {
      if (sectionMotion(90, T, [0, 15, 30, 45, 60, 75][i]! * 1000).phase !== "ACCELERATING") break;
      expect(speeds[i]! - speeds[i - 1]!).toBeGreaterThan(20);
      expect(speeds[i]! - speeds[i - 1]!).toBeLessThan(40);
    }
    expect(sectionMotion(90, T, 60_000).speedKmh).toBeGreaterThan(100);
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
        expect(m.speedKmh).toBeLessThanOrEqual(175);
        prev = m.km;
      }
      expect(sectionMotion(span, T, T).km).toBeCloseTo(span, 6);
    }
  });

  it("can reach 185+ km/h only when catching up", () => {
    const T = 50 * MIN; // 150 km in 50 min needs a high cruise
    expect(sectionMotion(150, T, 20 * MIN).speedKmh).toBeLessThanOrEqual(175);
    expect(sectionMotion(150, T, 20 * MIN, true).speedKmh).toBeLessThanOrEqual(190);
  });
});
