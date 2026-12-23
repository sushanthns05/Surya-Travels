import { afterEach, describe, expect, it } from "vitest";
import { STATIONS, getStation, istToEpoch, retimeMargin, setRealTimetable, timeToMinutes, trainForJourney, trainOn, type Train } from "../shared";
import { realTrain, trackKm, useRealTimetable } from "../catalog/realTimetable";
import { trackStation, trainTrack } from "../tracking/railTrack";
import { getStationCoords } from "../tracking/geo";
import { buildDemoTrains, haltsBetween } from "../catalog/demoCatalog";

describe("substations (halts)", () => {
  const trains = buildDemoTrains();
  const halts = STATIONS.filter((s) => s.halt);

  it("has halts, each placed on the map between its two stations", () => {
    expect(halts.length).toBeGreaterThan(0);
    for (const h of halts) {
      expect(getStationCoords(h.code), h.code).not.toBeNull();
      // Either at its own place on the map, or between two stations.
      if (h.lat !== undefined) continue;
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
    // The OneTime Superfast runs through the smaller Express stations too.
    expect(haltsBetween("KGI", "CPT").map((h) => h.code)).toEqual(["HJL", "BID"]);
    expect(haltsBetween("CPT", "MYA").map((h) => h.code)).toEqual(["MAD"]);
    expect(haltsBetween("MYS", "MYA").map((h) => h.code)).toEqual(["SRGP", "PANP"]);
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

describe("substations at real railway stations", () => {
  const trains = buildDemoTrains() as Train[];
  const real = STATIONS.filter((s) => s.halt && s.lat !== undefined);

  it("has its own code and place, on a line that a Local train stops on", () => {
    expect(real.length).toBeGreaterThan(500);
    expect(new Set(STATIONS.map((s) => s.code)).size).toBe(STATIONS.length);
    for (const s of real) {
      const at = trackStation(s.code)!;
      expect(at, s.code).toBeTruthy();
      // Within 500 m of where the station stands.
      expect(Math.hypot(at.lat - s.lat!, at.lng - s.lng!), s.code).toBeLessThan(0.005);
    }
  });

  it("is passed by an Express on the same line, in running order", () => {
    const down = haltsBetween("SKLR", "SBHR").map((h) => h.code);
    expect(down).toEqual(["DNGL", "YDK", "SVGL"]);
    expect(haltsBetween("SBHR", "SKLR").map((h) => h.code)).toEqual([...down].reverse());
    // The Mangaluru line has its own halts, not those of the Green Route.
    expect(haltsBetween("SKLR", "MAJN").map((h) => h.code)).toEqual(["SRGH", "GNDY", "UPNG"]);
    for (const t of trains.filter((x) => !x.serviceEndDate && x.type !== "Local"))
      for (let i = 1; i < t.stops.length; i++) {
        const h = haltsBetween(t.stops[i - 1]!.code, t.stops[i]!.code);
        expect(h.length).toBeLessThanOrEqual(5);
        for (const x of h) expect(x.fraction > 0 && x.fraction < 1, x.code).toBe(true);
      }
  });
});

describe("timetable on real distances", () => {
  const trains = buildDemoTrains() as Train[];
  const live = trains.filter((t) => !t.serviceEndDate);
  const abs = (t: string, day: number) => timeToMinutes(t) + day * 1440;
  afterEach(() => setRealTimetable(null));

  it("measures every stretch along its track", () => {
    for (const [a, b] of [["SKLR", "SBHR"], ["UD", "KUDA"], ["KGI", "MYA"]] as const) {
      const t = trainTrack([{ code: a, distanceKm: 0 }, { code: b, distanceKm: 100 }])!;
      expect(Math.abs(t.cum[t.cum.length - 1]! - trackKm(a, b)!)).toBeLessThan(0.3);
    }
    for (const t of live) for (let i = 1; i < t.stops.length; i++) expect(trackKm(t.stops[i - 1]!.code, t.stops[i]!.code), t.number).not.toBeNull();
  });

  it("keeps first departures, stations and halts; distances rise and no train beats line speed", () => {
    for (const t of live) {
      const r = realTrain(t);
      if (!r) continue;
      expect(r.stops[0]!.departure).toBe(t.stops[0]!.departure);
      expect(r.stops.map((s) => s.code)).toEqual(t.stops.map((s) => s.code));
      for (let i = 1; i < r.stops.length; i++) {
        const [p, s, o] = [r.stops[i - 1]!, r.stops[i]!, t.stops[i]!];
        expect(s.distanceKm, t.number).toBeGreaterThan(p.distanceKm);
        const dwell = (x: typeof s) => (x.departure && x.arrival ? (timeToMinutes(x.departure) - timeToMinutes(x.arrival) + 1440) % 1440 : 0);
        expect(dwell(s)).toBe(dwell(o));
        const left = abs(p.departure!, p.dayOffset) + (p.arrival && p.departure! < p.arrival ? 1440 : 0);
        const run = abs(s.arrival!, s.dayOffset) - left;
        expect(run, `${t.number} ${s.code}`).toBeGreaterThan(0);
        expect((trackKm(p.code, s.code)! / run) * 60).toBeLessThan(180);
      }
    }
  });

  it("makes no long-distance Express slower than its old pace over the real distance allows", () => {
    const t = live.find((x) => x.number === "592006")!;
    const r = realTrain(t)!;
    const [o, n] = [t.stops.at(-1)!, r.stops.at(-1)!];
    expect(n.distanceKm).toBe(622);
    expect(abs(n.arrival!, n.dayOffset)).toBeLessThan(abs(o.arrival!, o.dayOffset));
    expect(retimeMargin(t.number, "KAWR")).toBeLessThanOrEqual(10);
  });

  it("applies to runs that leave from the moment it starts, not to those on their way or edited by an admin", () => {
    const t = live.find((x) => x.number === "592006")!; // leaves Kengeri at 18:40
    useRealTimetable(istToEpoch("2026-12-23", "12:00", 0));
    expect(trainOn(t, "2026-12-22", null)).toBe(t);
    const next = trainOn(t, "2026-12-23", null);
    expect(next.stops.at(-1)!.distanceKm).toBe(622);
    expect(trainOn(next, "2026-12-23", null).stops).toEqual(next.stops);
    // Boarding at Karwar's side after midnight belongs to the run that left the evening before.
    expect(trainForJourney(t, "UD", "2026-12-24", null).stops).toEqual(next.stops);
    expect(trainForJourney(t, "UD", "2026-12-23", null)).toBe(t);
    const edited = { ...t, updatedBy: "admin" } as Train;
    expect(trainOn(edited, "2026-12-24", null)).toBe(edited);
  });

  it("keeps the fare per km", () => {
    const t = live.find((x) => x.number === "592006")!;
    const r = realTrain(t)!;
    const ratio = r.classes["2A"]!.fareRupees / t.classes["2A"]!.fareRupees;
    expect(ratio).toBeCloseTo(622 / 774, 1);
    expect(r.classes["2A"]!.capacity).toBe(t.classes["2A"]!.capacity);
  });
});
