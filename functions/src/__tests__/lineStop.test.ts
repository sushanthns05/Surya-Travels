import { describe, expect, it } from "vitest";
import { applyEarlyRunning, lineStopArrivalMs, lineStopRunMs, naturalRunMs, sectionMotionWithStop, type RunStop } from "../shared";

const MIN = 60_000;

describe("stops out on the line", () => {
  const span = 60;
  const stop = { km: 33, ms: 8 * MIN };
  const T = lineStopRunMs(span, stop);

  it("runs to the signal, stands there for the wait, then picks up again and arrives on time", () => {
    const r1 = lineStopArrivalMs(span, T, stop);
    const before = sectionMotionWithStop(span, T, r1 - 60_000, false, false, stop);
    expect(before.phase).toBe("BRAKING");
    expect(before.km).toBeLessThan(33);
    const waiting = sectionMotionWithStop(span, T, r1 + 4 * MIN, false, false, stop);
    expect(waiting).toMatchObject({ km: 33, speedKmh: 0, phase: "STOPPED" });
    const off = sectionMotionWithStop(span, T, r1 + 8 * MIN + 30_000, false, false, stop);
    expect(off.phase).toBe("ACCELERATING");
    expect(off.km).toBeGreaterThan(33);
    const end = sectionMotionWithStop(span, T, T, false, false, stop);
    expect(end.km).toBeCloseTo(60, 6);
    expect(end.speedKmh).toBe(0);
    // Distance never goes backwards.
    let prev = -1;
    for (let ms = 0; ms <= T; ms += 10_000) {
      const m = sectionMotionWithStop(span, T, ms, false, false, stop);
      expect(m.km).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = m.km;
    }
  });

  it("costs the wait plus a second stop and start", () => {
    expect(T).toBeGreaterThan(naturalRunMs(span) + stop.ms);
    expect(T).toBeLessThan(naturalRunMs(span) + stop.ms + 16 * MIN);
  });

  it("line-speed arrival at the next station includes the stop on the line", () => {
    const base = Date.UTC(2026, 11, 22, 10, 0);
    const st = (code: string, km: number, arr: number | null, dep: number | null): RunStop => ({
      code, name: code, city: "", distanceKm: km, day: 1,
      schArr: arr === null ? null : base + arr * MIN, schDep: dep === null ? null : base + dep * MIN,
      expArr: arr === null ? null : base + arr * MIN, expDep: dep === null ? null : base + dep * MIN,
    });
    const out = applyEarlyRunning([st("AAA", 0, null, 0), st("BBB", 60, 90, 92)], 0, -1, new Map([[1, stop]]));
    expect(out[1]!.expArr).toBe(base + T);
  });
});
