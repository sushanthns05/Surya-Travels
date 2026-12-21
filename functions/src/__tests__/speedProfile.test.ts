import { describe, expect, it } from "vitest";
import { applyEarlyRunning, earlyAllowanceMs, naturalRunMs, sectionMotion, timetableRunMs, type RunStop } from "../shared";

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
  it("leaves a station by Surya's departure rules: 1 km/h, then +1, +2, +3 km/h every 10 s, then a gradual climb to 175+", () => {
    const L = naturalRunMs(90);
    const v = (s: number) => sectionMotion(90, L, s * 1000).speedKmh;
    expect(v(5)).toBe(1); // 1 km/h for the first 10 s
    expect(v(15)).toBe(2); // then +1 km/h every 10 s …
    expect(v(25)).toBe(3);
    expect(v(55)).toBe(6);
    expect(v(85)).toBe(9);
    expect(v(95)).toBe(10); // 10 km/h after 90 s
    expect(v(105)).toBe(12); // +2 km/h every 10 s to 30 km/h
    expect(v(195)).toBe(30); // 30 km/h after 190 s
    expect(v(205)).toBe(33); // +3 km/h every 10 s to 50 km/h
    expect(v(255)).toBe(48);
    expect(v(261)).toBeGreaterThanOrEqual(50); // 50 km/h after 260 s, then a steady pull
    // Then a steady, gradual climb (never more than 1 km/h a second), only ever rising.
    let prev = 0;
    for (let s = 0; s <= 900; s += 5) {
      const m = sectionMotion(90, L, s * 1000);
      if (m.phase !== "ACCELERATING") break;
      expect(m.speedKmh).toBeGreaterThanOrEqual(prev);
      expect(m.speedKmh - prev).toBeLessThanOrEqual(5); // steps of at most 3 km/h, then a steady pull
      prev = m.speedKmh;
    }
    const t = (kmh: number) => {
      for (let s = 0; s < 1200; s++) if (v(s) >= kmh) return s;
      return Infinity;
    };
    expect(t(174)).toBeGreaterThan(7 * 60);
    expect(t(174)).toBeLessThan(10 * 60);
  });

  it("comes in by Surya's arrival rules: eases off from 15 km, 30 km/h at 1 km, 10 km/h for the last 200 m, then stops", () => {
    const L = naturalRunMs(90);
    expect(brakingStartsKmOut(90, L)).toBeGreaterThan(14);
    expect(brakingStartsKmOut(90, L)).toBeLessThan(16);
    let prev = Infinity;
    for (let ms = L - 16 * MIN; ms <= L; ms += 5_000) {
      const m = sectionMotion(90, L, ms);
      if (m.phase !== "BRAKING") continue;
      const out = 90 - m.km;
      expect(m.speedKmh).toBeLessThanOrEqual(prev); // only falls on the way in
      if (prev !== Infinity) expect(prev - m.speedKmh).toBeLessThanOrEqual(8); // never a hard brake
      if (out <= 1) expect(m.speedKmh).toBeLessThanOrEqual(30);
      if (out <= 0.19 && out > 0.02) expect(m.speedKmh).toBe(10);
      if (out > 1.05 && out < 14) expect(m.speedKmh).toBeGreaterThan(30);
      prev = m.speedKmh;
    }
    expect(sectionMotion(90, L, L).speedKmh).toBe(0);
    expect(sectionMotion(90, L, L).km).toBeCloseTo(90, 6);
    // Also on a slow timetable.
    const T = 80 * MIN;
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
    for (let ms = 10 * MIN; ms < T - 13 * MIN; ms += 30_000) {
      const m = sectionMotion(90, T, ms);
      expect(m.phase).toBe("CRUISING");
      expect(m.speedKmh).toBeGreaterThanOrEqual(174);
      expect(m.speedKmh).toBeLessThanOrEqual(181);
    }
    const Tc = naturalRunMs(90, true);
    expect(Tc).toBeLessThan(T);
    expect(sectionMotion(90, Tc, 12 * MIN, true).speedKmh).toBeGreaterThanOrEqual(183);
    expect(sectionMotion(90, Tc, 12 * MIN, true).speedKmh).toBeLessThanOrEqual(190);
    // A ghat is run slowly.
    expect(sectionMotion(46, naturalRunMs(46, false, true), 20 * MIN, false, true).speedKmh).toBeLessThan(75);
  });

  it("keeps printed timetables on their own fixed curve", () => {
    // The live curve may change; timetables (and booked tickets) do not move with it.
    expect(timetableRunMs(67)).toBe(timetableRunMs(67));
    expect(timetableRunMs(67)).toBeLessThan(naturalRunMs(67));
  });

  it("arrives at most a few minutes early: usually 5–10, rarely up to 20", () => {
    const counts = { upTo10: 0, upTo15: 0, upTo20: 0, more: 0 };
    for (let i = 0; i < 2000; i++) {
      const m = earlyAllowanceMs(String(90000 + i), "2026-12-22", "KNGL") / MIN;
      expect(m).toBeGreaterThanOrEqual(5);
      if (m <= 10) counts.upTo10++;
      else if (m <= 15) counts.upTo15++;
      else if (m <= 20) counts.upTo20++;
      else counts.more++;
    }
    expect(counts.more).toBe(0);
    expect(counts.upTo10).toBeGreaterThan(1600);
    expect(counts.upTo20).toBeLessThan(120);
    // A slow timetable: 63 min for 67 km. The train reaches the station no more than its allowance early.
    const base = Date.UTC(2026, 11, 21, 13, 35);
    const st = (code: string, km: number, arr: number | null, dep: number | null): RunStop => ({
      code, name: code, city: "", distanceKm: km, day: 1,
      schArr: arr === null ? null : base + arr * MIN, schDep: dep === null ? null : base + dep * MIN,
      expArr: arr === null ? null : base + arr * MIN, expDep: dep === null ? null : base + dep * MIN,
    });
    const out = applyEarlyRunning([st("YPR", 6, 0, 5), st("KNGL", 73, 68, 70)], 0, -1, undefined, () => 7 * MIN);
    expect(out[1]!.expArr).toBe(base + 61 * MIN);
    expect(out[1]!.expDep).toBe(base + 70 * MIN);
  });
});
