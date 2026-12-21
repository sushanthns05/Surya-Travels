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
  it("eases out of the station like a real train, then climbs, quicker at low speed and tapering near 175+", () => {
    const L = naturalRunMs(90);
    const v = (s: number) => sectionMotion(90, L, s * 1000).speedKmh;
    // Out of the platform and over the points at no more than 30 km/h.
    expect(v(10)).toBeLessThan(15);
    expect(v(60)).toBeLessThanOrEqual(30);
    // Speed only rises while it picks up, never with a jump.
    let prev = 0;
    for (let s = 0; s <= 420; s += 5) {
      const m = sectionMotion(90, L, s * 1000);
      if (m.phase !== "ACCELERATING") break;
      expect(m.speedKmh).toBeGreaterThanOrEqual(prev);
      expect(m.speedKmh - prev).toBeLessThanOrEqual(8); // under 0.45 m/s²
      prev = m.speedKmh;
    }
    // Quicker at low speed, slower near line speed.
    const t = (kmh: number) => {
      for (let s = 0; s < 900; s++) if (v(s) >= kmh) return s;
      return Infinity;
    };
    expect(t(100) - t(31)).toBeLessThan(90);
    expect(t(174) - t(150)).toBeGreaterThan(t(100) - t(31));
    // 175+ after about 4–6½ minutes, not sooner.
    expect(t(174)).toBeGreaterThan(240);
    expect(t(174)).toBeLessThan(390);
  });

  it("slows down gradually from about 15 km out, takes the points at 30 km/h and rolls to a gentle stop", () => {
    const L = naturalRunMs(90);
    expect(brakingStartsKmOut(90, L)).toBeGreaterThan(14);
    expect(brakingStartsKmOut(90, L)).toBeLessThan(16);
    let prev = Infinity;
    for (let ms = L - 12 * MIN; ms <= L; ms += 5_000) {
      const m = sectionMotion(90, L, ms);
      if (m.phase !== "BRAKING") continue;
      expect(m.speedKmh).toBeLessThanOrEqual(prev); // only falls on the way in
      if (prev !== Infinity) expect(prev - m.speedKmh).toBeLessThanOrEqual(8); // never a hard brake
      if (90 - m.km < 0.75) expect(m.speedKmh).toBeLessThanOrEqual(30);
      prev = m.speedKmh;
    }
    expect(sectionMotion(90, L, L).speedKmh).toBe(0);
    expect(sectionMotion(90, L, L).km).toBeCloseTo(90, 6);
    // Also on a slow timetable.
    const T = 50 * MIN;
    expect(brakingStartsKmOut(90, T)).toBeGreaterThan(14);
    expect(sectionMotion(90, T, T).speedKmh).toBe(0);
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
    for (let ms = 7.5 * MIN; ms < T - 12 * MIN; ms += 30_000) {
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
