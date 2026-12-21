import { describe, expect, it } from "vitest";
import { buildDemoTrains, TIMETABLE_CHANGE_DATE } from "../catalog/demoCatalog";
import { runsOn, type Train } from "../shared";

const trains = buildDemoTrains("2026-12-20");
const on = (date: string) => trains.filter((t) => runsOn(t, date));
const serving = (list: Train[], a: string, b: string, ends = false) =>
  list.filter((t) => {
    if (ends) return t.stops[0]!.code === a && t.stops[t.stops.length - 1]!.code === b;
    const i = t.stationCodes.indexOf(a);
    const j = t.stationCodes.indexOf(b);
    return i >= 0 && j > i;
  });
const hour = (t: Train, code: string) => Number(t.stops.find((s) => s.code === code)!.departure!.slice(0, 2));

describe("timetable from 22 Dec 2026", () => {
  it("keeps every train running on 21 Dec, and the new ones start on 22 Dec", () => {
    expect(TIMETABLE_CHANGE_DATE).toBe("2026-12-22");
    const before = on("2026-12-21");
    expect(before.some((t) => t.number.startsWith("96"))).toBe(false);
    expect(before.length).toBe(trains.filter((t) => !t.serviceStartDate || t.serviceStartDate <= "2026-12-21").length);
    expect(on("2026-12-22").length).toBeLessThan(before.length);
  });

  it("runs 5 trains each way between KSR Bengaluru and Karwar: 2 morning, 3 night", () => {
    for (const [a, b] of [["SBC", "KAWR"], ["KAWR", "SBC"]] as const) {
      const list = serving(on("2026-12-22"), a, b, true);
      expect(list).toHaveLength(5);
      expect(list.filter((t) => hour(t, a) < 12)).toHaveLength(2);
      expect(list.filter((t) => hour(t, a) >= 18)).toHaveLength(3);
    }
  });

  it("runs 5 trains each way from Kengeri to Karwar, the NS SuperFast among them", () => {
    const d = on("2026-12-22");
    const out = serving(d, "KGI", "KAWR", true);
    const back = serving(d, "KAWR", "KGI", true);
    expect(out).toHaveLength(5);
    expect(back).toHaveLength(5);
    expect(out.map((t) => t.number)).toContain("592006");
    expect(back.map((t) => t.number)).toContain("592005");
  });

  it("runs an hourly train each way on the busiest routes", () => {
    const d = on("2026-12-22");
    for (const [a, b] of [["SBC", "MYS"], ["SBC", "SMET"], ["SBC", "MAS"], ["CSMT", "PUNE"], ["NDLS", "AGC"], ["NDLS", "CDG"]] as const) {
      for (const [x, y] of [[a, b], [b, a]]) {
        const hours = new Set(serving(d, x, y, true).filter((t) => t.number.startsWith("96")).map((t) => hour(t, x)));
        for (let h = 5; h <= 22; h++) expect(hours.has(h), `${x}→${y} ${h}:00`).toBe(true);
      }
    }
  });

  it("keeps at most 2 trains each way on an ordinary route, and no route loses all its trains", () => {
    const d = new Set(on("2026-12-22").map((t) => t.id));
    const groups = new Map<string, Train[]>();
    for (const t of trains) {
      if (t.number.startsWith("96") || t.routeId === "st-route-train-kengeri-karwar" || t.type === "Local" || t.featured) continue;
      if (["SBC", "KAWR"].includes(t.stops[0]!.code) && ["SBC", "KAWR"].includes(t.stops[t.stops.length - 1]!.code)) continue;
      const k = `${t.routeId}|${t.stops[0]!.code}`;
      groups.set(k, [...(groups.get(k) ?? []), t]);
    }
    for (const [k, g] of groups) {
      const kept = g.filter((t) => d.has(t.id)).length;
      expect(kept, k).toBeGreaterThanOrEqual(1);
      expect(kept, k).toBeLessThanOrEqual(2);
    }
  });

  it("a withdrawn train runs up to 21 Dec and not after", () => {
    const t = trains.find((x) => x.number === "92601")!;
    expect(t.serviceEndDate).toBe("2026-12-21");
    expect(runsOn(t, "2026-12-21")).toBe(true);
    expect(runsOn(t, "2026-12-22")).toBe(false);
    expect(trains.find((x) => x.number === "92611")!.serviceEndDate).toBeUndefined();
  });
});
