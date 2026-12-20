import { describe, expect, it } from "vitest";
import { applyEarlyRunning, type RunStop } from "../shared";

const MIN = 60_000;
const base = Date.UTC(2026, 11, 20, 10, 0);
const stop = (code: string, km: number, arr: number | null, dep: number | null, late = 0): RunStop => ({
  code,
  name: code,
  city: "",
  distanceKm: km,
  day: 1,
  schArr: arr === null ? null : base + arr * MIN,
  schDep: dep === null ? null : base + dep * MIN,
  expArr: arr === null ? null : base + (arr + late) * MIN,
  expDep: dep === null ? null : base + (dep + late) * MIN,
});

describe("early running", () => {
  it("an on-time train reaches the next station a little early but never leaves early", () => {
    // Channarayapatna → Hassan: 36 km in 53 min, then 2 min stop.
    const out = applyEarlyRunning([stop("CNPT", 147, -2, 0), stop("HAS", 183, 53, 55), stop("SKLR", 225, 100, null)]);
    const early = (out[1]!.schArr! - out[1]!.expArr!) / MIN;
    expect(early).toBeGreaterThanOrEqual(1);
    expect(early).toBeLessThanOrEqual(5);
    expect(out[1]!.expDep).toBe(out[1]!.schDep);
    expect(out[0]).toEqual(stop("CNPT", 147, -2, 0));
  });

  it("no early running on a ghat, on a short hop, or for a late train", () => {
    const ghat = applyEarlyRunning([stop("SKLR", 225, -2, 0), stop("SBHR", 271, 90, 92)]);
    expect(ghat[1]!.expArr).toBe(ghat[1]!.schArr);
    const short = applyEarlyRunning([stop("A", 0, null, 0), stop("B", 5, 8, 10)]);
    expect(short[1]!.expArr).toBe(short[1]!.schArr);
    const late = applyEarlyRunning([stop("CNPT", 147, -2, 0, 10), stop("HAS", 183, 53, 55, 10)]);
    expect(late[1]!.expArr).toBe(late[1]!.schArr! + 10 * MIN);
  });

  it("never runs above line speed to gain time", () => {
    // 150 km in 55 min is already about 164 km/h.
    const out = applyEarlyRunning([stop("A", 0, null, 0), stop("B", 150, 55, 57)]);
    const runH = (out[1]!.expArr! - out[0]!.expDep!) / 3_600_000;
    expect(150 / runH).toBeLessThanOrEqual(175);
  });
});
