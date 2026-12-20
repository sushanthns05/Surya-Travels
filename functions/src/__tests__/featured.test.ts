import { describe, expect, it } from "vitest";
import { buildDemoTrains } from "../catalog/demoCatalog";
import { pickStartDate } from "../trains/tracking";

const trains = buildDemoTrains("2026-12-21");
const byNumber = (n: string) => trains.find((t) => t.number === n)!;
const ist = (date: string, time: string) => Date.parse(`${date}T${time}:00+05:30`);

describe("Surya NS SuperFast Express (featured)", () => {
  it("runs Kengeri – Karwar as 592006 from 18:40, and back to Kengeri as 592005 from 18:20, via Subrahmanya Road", () => {
    const down = byNumber("592006");
    const up = byNumber("592005");
    expect(down).toMatchObject({ name: "Surya NS SuperFast Express", type: "Superfast", featured: true, serviceStartDate: null });
    expect(down.stops[0]).toMatchObject({ code: "KGI", departure: "18:40" });
    expect(up.stops.at(-1)).toMatchObject({ code: "KGI", departure: null });
    expect(up.stops[0]).toMatchObject({ code: "KAWR", departure: "18:20" });
    const route = ["KGI", "YPR", "KNGL", "CNPT", "HAS", "SKLR", "SBHR", "PUT", "BANT", "SL", "MULK", "UD", "BKJ", "KUDA", "BYNR", "BTJL", "MRDW", "HNA", "KT", "GOK", "ANKL", "KAWR"];
    expect(down.stationCodes).toEqual(route);
    expect(up.stationCodes).toEqual([...route].reverse());
    // Overnight: reaches the far end early next morning.
    expect(down.stops.at(-1)!.dayOffset).toBe(1);
    expect(up.stops.at(-1)!.dayOffset).toBe(1);
    // 2-minute halts except at the main stations.
    const halt = (s: { arrival: string | null; departure: string | null }) => {
      const [a, b] = [s.arrival!, s.departure!].map((x) => Number(x.slice(0, 2)) * 60 + Number(x.slice(3)));
      return (b - a + 1440) % 1440;
    };
    for (const s of down.stops.slice(1, -1)) expect(halt(s), s.code).toBe(s.code === "YPR" ? 5 : 2);
  });

  it("is in service already, so last night's run is the one tracked after midnight", () => {
    // 592005 left Karwar at 18:20 on 20 Dec; at 00:30 on 21 Dec it is still running.
    expect(pickStartDate(byNumber("592005"), ist("2026-12-21", "00:30"))).toBe("2026-12-20");
    // After it reaches Bengaluru, the next run (that evening) is shown.
    expect(pickStartDate(byNumber("592005"), ist("2026-12-21", "07:00"))).toBe("2026-12-21");
  });
});
