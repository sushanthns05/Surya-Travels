import { describe, expect, it } from "vitest";
import { searchStations } from "../shared";
import { buildDemoTrains } from "../catalog/demoCatalog";

describe("Kalaburagi (Gulbarga)", () => {
  it("is found by its old name and common spellings", () => {
    for (const q of ["Gulbarga", "gulb", "Kalburgi", "Kalaburagi", "KLBG"]) expect(searchStations(q, 3)[0]?.code).toBe("KLBG");
  });

  it("has direct trains to SMVT Bengaluru and to Mangaluru, both ways", () => {
    const trains = buildDemoTrains();
    const direct = (a: string, b: string) =>
      trains.filter((t) => {
        const i = t.stationCodes.indexOf(a);
        const j = t.stationCodes.indexOf(b);
        return i >= 0 && j > i;
      });
    for (const [a, b] of [["SMVB", "KLBG"], ["KLBG", "SMVB"], ["KLBG", "MAJN"], ["MAJN", "KLBG"]] as const) expect(direct(a, b).length).toBeGreaterThanOrEqual(5);
    const named = trains.filter((t) => /^94[23]\d\d$/.test(t.number));
    expect(named).toHaveLength(20);
    expect(new Set(named.map((t) => t.number)).size).toBe(20);
  });
});
