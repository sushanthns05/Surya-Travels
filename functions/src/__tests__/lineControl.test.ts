import { describe, expect, it } from "vitest";
import { planLine, type PlanRun } from "../shared";

const T0 = Date.UTC(2027, 0, 4, 4, 30); // 10:00 IST
const min = (m: number) => T0 + m * 60_000;

// A Mail starts at X at 10:00 for Y; a Superfast coming from W passes X towards Y at 10:01, on a single line.
const mail: PlanRun = { key: "mail", trainId: "mail", number: "90001", name: "Mail", type: "Mail", startDate: "2027-01-04", stops: [
  { code: "X", km: 0, arr: null, dep: min(0) },
  { code: "Y", km: 20, arr: min(20), dep: null },
] };
const superfast: PlanRun = { key: "sf", trainId: "sf", number: "90003", name: "Superfast", type: "Superfast", startDate: "2027-01-04", stops: [
  { code: "W", km: 0, arr: null, dep: min(-15) },
  { code: "X", km: 15, arr: min(-1), dep: min(1) },
  { code: "Y", km: 35, arr: min(20), dep: null },
] };

describe("line control", () => {
  it("can hold a train at its first station when origins are not fixed", () => {
    const r = planLine([mail, superfast], { tracksOf: () => 1 });
    expect(r.runs.get("mail")?.holds[0]?.stopIndex).toBe(0);
  });

  it("always lets a train leave its first station on time when origins are fixed", () => {
    const r = planLine([mail, superfast], { tracksOf: () => 1, fixedOrigins: true });
    expect(r.runs.get("mail")?.holds ?? []).toHaveLength(0);
    // The through train waits at X instead, and follows the Mail at least 4 minutes behind.
    const h = r.runs.get("sf")!.holds[0]!;
    expect(h.code).toBe("X");
    expect(h.other.number).toBe("90001");
    expect(h.departAt).toBeGreaterThanOrEqual(min(4));
  });
});
