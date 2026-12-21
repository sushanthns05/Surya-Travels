import { describe, expect, it } from "vitest";
import { applyEarlyRunning, departSlipMs, earlyAllowanceMs, naturalRunMs, sectionMotion, timetableRunMs, type RunStop } from "../shared";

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
    // On a slow timetable it runs easier and, slower, needs less room to brake: it eases off nearer the station.
    const T = 80 * MIN;
    expect(brakingStartsKmOut(90, T)).toBeGreaterThan(3);
    expect(brakingStartsKmOut(90, T)).toBeLessThan(14);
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

  it("with time in hand gets in on time or a little early, rarely 20–30 minutes", () => {
    const c = { upTo3: 0, upTo7: 0, upTo15: 0, upTo20: 0, upTo30: 0 };
    for (let i = 0; i < 4000; i++) {
      const m = earlyAllowanceMs(String(90000 + i), "2026-12-22", "KNGL") / MIN;
      expect(m).toBeGreaterThanOrEqual(-1.5);
      expect(m).toBeLessThanOrEqual(30);
      if (m <= 3) c.upTo3++;
      else if (m <= 7) c.upTo7++;
      else if (m <= 15) c.upTo15++;
      else if (m <= 20) c.upTo20++;
      else c.upTo30++;
    }
    expect(c.upTo3).toBeGreaterThan(1900);
    expect(c.upTo3 + c.upTo7).toBeGreaterThan(3200);
    expect(c.upTo30).toBeLessThan(120);
    // A slow timetable: 63 min for 67 km. The train keeps to it, 4 min early, and waits for its departure time.
    const base = Date.UTC(2026, 11, 21, 13, 35);
    const st = (code: string, km: number, arr: number | null, dep: number | null): RunStop => ({
      code, name: code, city: "", distanceKm: km, day: 1,
      schArr: arr === null ? null : base + arr * MIN, schDep: dep === null ? null : base + dep * MIN,
      expArr: arr === null ? null : base + arr * MIN, expDep: dep === null ? null : base + dep * MIN,
    });
    const out = applyEarlyRunning([st("YPR", 6, 0, 5), st("KNGL", 73, 68, 70)], 0, -1, undefined, () => 4 * MIN);
    expect(out[1]!.expArr).toBe(base + 64 * MIN);
    expect(out[1]!.expDep).toBe(base + 70 * MIN);
    // Slow running on the stretch makes it later than that.
    const slow = applyEarlyRunning([st("YPR", 6, 0, 5), { ...st("KNGL", 73, 68, 70), expArr: base + 74 * MIN, expDep: base + 76 * MIN }], 0, -1, undefined, () => 4 * MIN, new Map([[1, 6 * MIN]]));
    expect(slow[1]!.expArr).toBe(base + 70 * MIN);
    // With no limit it runs at line speed.
    expect(applyEarlyRunning([st("YPR", 6, 0, 5), st("KNGL", 73, 68, 70)])[1]!.expArr).toBe(base + 5 * MIN + naturalRunMs(67));
  });

  it("gets in a minute late now and then, and about half the time leaves a minute or so after its booked time", () => {
    let lateIn = 0;
    let slipped = 0;
    for (let i = 0; i < 2000; i++) {
      if (earlyAllowanceMs(String(90000 + i), "2026-12-22", "SKLR") < 0) lateIn++;
      const d = departSlipMs(String(90000 + i), "2026-12-22", "SKLR");
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(100_000);
      if (d >= 40_000) slipped++;
    }
    expect(lateIn).toBeGreaterThan(200);
    expect(lateIn).toBeLessThan(700);
    expect(slipped).toBeGreaterThan(850);
    expect(slipped).toBeLessThan(1150);
    const base = Date.UTC(2026, 11, 21, 17, 15);
    const st = (code: string, km: number, arr: number | null, dep: number | null): RunStop => ({
      code, name: code, city: "", distanceKm: km, day: 1,
      schArr: arr === null ? null : base + arr * MIN, schDep: dep === null ? null : base + dep * MIN,
      expArr: arr === null ? null : base + arr * MIN, expDep: dep === null ? null : base + dep * MIN,
    });
    // Expected 10:45, gets in at 10:46; booked out at 11:00, leaves at 11:01. The next stop is reached later too.
    const out = applyEarlyRunning([st("HAS", 183, -37, -35), st("SKLR", 225, 0, 15), st("SBHR", 271, 150, 152)], 0, -1, undefined, (k) => (k === 1 ? -1 * MIN : 0), undefined, (k) => (k === 1 ? 60_000 : 0));
    expect(out[1]!.expArr).toBe(base + 1 * MIN);
    expect(out[1]!.expDep).toBe(base + 16 * MIN);
    expect(out[2]!.expArr).toBe(base + 150 * MIN);
  });

  it("with time in hand runs fast on the open line and slows for restrictions, not one low speed", () => {
    // 67 km in 59 min: about 68 km/h on average.
    const T = 59 * MIN;
    let max = 0;
    let min = Infinity;
    let restricted = 0;
    let prevKm = 0;
    for (let ms = 0; ms <= T; ms += 5_000) {
      const m = sectionMotion(67, T, ms);
      expect(m.km).toBeGreaterThanOrEqual(prevKm - 1e-9);
      prevKm = m.km;
      if (m.phase === "CRUISING") {
        max = Math.max(max, m.speedKmh);
        min = Math.min(min, m.speedKmh);
        if (m.restricted) restricted++;
      }
    }
    expect(max).toBeGreaterThan(80);
    expect(min).toBeLessThan(60);
    expect(restricted).toBeGreaterThan(0);
    expect(sectionMotion(67, T, T).km).toBeCloseTo(67, 3);
  });
});
