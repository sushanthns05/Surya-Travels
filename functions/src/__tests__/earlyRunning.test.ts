import { describe, expect, it } from "vitest";
import { applyEarlyRunning, naturalRunMs, type RunStop } from "../shared";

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

describe("running at line speed", () => {
  it("an on-time train reaches the next station as early as line speed allows, but never leaves early", () => {
    // Channarayapatna → Hassan: 36 km in 53 min in the timetable.
    const out = applyEarlyRunning([stop("CNPT", 147, -2, 0), stop("HAS", 183, 53, 55), stop("SKLR", 225, 100, null)]);
    expect(out[1]!.expArr).toBe(out[0]!.expDep! + naturalRunMs(36));
    expect(out[1]!.expArr!).toBeLessThan(out[1]!.schArr!);
    expect(out[1]!.expDep).toBe(out[1]!.schDep);
    expect(out[0]).toEqual(stop("CNPT", 147, -2, 0));
  });

  it("a late train catches up at 185+ km/h and leaves on time again once it has", () => {
    const out = applyEarlyRunning([stop("CNPT", 147, -2, 0, 10), stop("HAS", 183, 53, 55, 10)]);
    expect(out[1]!.expArr).toBe(out[0]!.expDep! + naturalRunMs(36, true));
    expect(out[1]!.expDep).toBe(out[1]!.schDep);
  });

  it("leaves a station late as reported there, however early it arrives", () => {
    // Delay of 35 min reported at HAS: the train still gets there early, but leaves 35 min late.
    const hasLate = stop("HAS", 183, 53, 55);
    hasLate.expDep! += 35 * MIN;
    const out = applyEarlyRunning([stop("CNPT", 147, -2, 0), hasLate], 0, 1);
    expect(out[1]!.expArr!).toBeLessThan(out[1]!.schArr!);
    expect(out[1]!.expDep).toBe(out[1]!.schDep! + 35 * MIN);
  });

  it("keeps a planned wait for another train, and runs a ghat slowly", () => {
    // Waits 20 min at HAS for a crossing (departure 20 min after its time, arrival on time).
    const held = stop("HAS", 183, 53, 55);
    held.expDep! += 20 * MIN;
    const out = applyEarlyRunning([stop("CNPT", 147, -2, 0), held]);
    expect(out[1]!.expDep).toBe(held.expDep);
    const ghat = applyEarlyRunning([stop("SKLR", 225, -2, 0), stop("SBHR", 271, 150, 152)]);
    expect(ghat[1]!.expArr).toBe(ghat[0]!.expDep! + naturalRunMs(46, false, true));
  });
});
