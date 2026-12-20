import { describe, expect, it } from "vitest";
import { STATIONS, getStation } from "../shared";
import { getStationCoords } from "../tracking/geo";
import { buildDemoTrains, haltsBetween } from "../catalog/demoCatalog";

describe("substations (halts)", () => {
  const trains = buildDemoTrains();
  const halts = STATIONS.filter((s) => s.halt);

  it("has halts, each placed on the map between its two stations", () => {
    expect(halts.length).toBeGreaterThan(0);
    for (const h of halts) {
      expect(getStationCoords(h.code), h.code).not.toBeNull();
      expect(getStation(h.between![0])).toBeDefined();
      expect(getStation(h.between![1])).toBeDefined();
    }
  });

  it("is served only by Surya Local trains; Express, Superfast and others run through", () => {
    const calling = trains.filter((t) => t.stationCodes.some((c) => getStation(c)?.halt));
    expect(calling.length).toBeGreaterThan(0);
    expect(new Set(calling.map((t) => t.type))).toEqual(new Set(["Local"]));
    for (const h of halts) expect(calling.some((t) => t.stationCodes.includes(h.code)), h.code).toBe(true);
  });

  it("knows which halts a train runs through between two of its stops, in running order", () => {
    expect(haltsBetween("KGI", "MYA").map((h) => h.code)).toEqual(["HJL", "BID", "MAD"]);
    expect(haltsBetween("MYA", "KGI").map((h) => h.code)).toEqual(["MAD", "BID", "HJL"]);
    for (const h of haltsBetween("KGI", "MYA")) expect(h.fraction).toBeGreaterThan(0);
    expect(haltsBetween("KGI", "HJL")).toEqual([]);
  });

  it("puts 1 to 5 halts on each Local line", () => {
    const locals = trains.filter((t) => t.type === "Local");
    for (const t of locals) {
      const n = t.stationCodes.filter((c) => getStation(c)?.halt).length;
      expect(n, t.number).toBeGreaterThanOrEqual(1);
      expect(n, t.number).toBeLessThanOrEqual(5);
    }
  });
});
