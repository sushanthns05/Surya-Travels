import { describe, expect, it } from "vitest";
import { buildDemoTrains } from "../catalog/demoCatalog";
import { realTrain } from "../catalog/realTimetable";
import { runsOn, searchStations, timeToMinutes, trainForJourney, trainOn, type Train } from "../shared";

const running = buildDemoTrains().filter((t) => runsOn(t, "2026-12-24"));
const ends = (a: string, b: string) => running.filter((t) => t.stationCodes[0] === a && t.stationCodes.at(-1) === b && t.type !== "Local");
const EXPRESS = ["SBC", "KGI", "BID", "RMGM", "CPT", "MAD", "MYA", "PANP", "MYS"];
const back = (x: string[]) => [...x].reverse();
const minutes = (t: Train) => {
  const z = realTrain(t)!.stops.at(-1)!;
  return timeToMinutes(z.arrival!) + z.dayOffset * 1440 - timeToMinutes(t.stops[0]!.departure!);
};

describe("Mysuru line", () => {
  it("stops every Express at the 9 stations from KSR Bengaluru, and at the 8 from Kengeri", () => {
    for (const [a, b, codes] of [["SBC", "MYS", EXPRESS], ["MYS", "SBC", back(EXPRESS)]] as const) {
      const list = ends(a, b).filter((t) => !t.number.startsWith("142"));
      expect(list.length).toBeGreaterThanOrEqual(18);
      for (const t of list) expect(t.stationCodes, t.number).toEqual(codes);
      expect(list.filter((t) => t.type === "Express").length).toBeGreaterThanOrEqual(18);
    }
    for (const [a, b, codes] of [["KGI", "MYS", EXPRESS.slice(1)], ["MYS", "KGI", back(EXPRESS.slice(1))]] as const) {
      expect(ends(a, b)).toHaveLength(4);
      for (const t of ends(a, b)) expect(t.stationCodes, t.number).toEqual(codes);
    }
  });

  it("runs the OneTime Superfast once a day each way, quicker than any other train of the line", () => {
    const [out, home] = ["142002", "142003"].map((n) => running.find((t) => t.number === n)!);
    for (const t of [out!, home!]) expect(t).toMatchObject({ name: "Surya OneTime Mysuru Superfast Express", type: "Superfast", runningDays: [0, 1, 2, 3, 4, 5, 6] });
    expect(out!.stationCodes).toEqual(["SBC", "KGI", "CPT", "MYA", "MYS"]);
    expect(home!.stationCodes).toEqual(["MYS", "MYA", "CPT", "KGI", "SBC"]);
    for (const t of ends("SBC", "MYS").filter((x) => x !== out)) expect(minutes(out!), t.number).toBeLessThan(minutes(t));
  });
});

describe("Mangaluru Junction and Central", () => {
  it("are found by their old names and common spellings", () => {
    for (const q of ["Mangaluru", "Mangalore", "manglore"]) expect(searchStations(q).slice(0, 2).map((s) => s.code).sort(), q).toEqual(["MAJN", "MAQ"]);
    expect(searchStations("Mangalore Junction")[0]!.code).toBe("MAJN");
    expect(searchStations("Manglore Central")[0]!.code).toBe("MAQ");
    expect(searchStations("Mysore")[0]!.code).toBe("MYS");
    expect(searchStations("Bangalore")[0]!.code).toBe("SBC");
  });

  it("each have a day and a night train to and from KSR Bengaluru", () => {
    for (const x of ["MAJN", "MAQ"]) for (const [a, b] of [["SBC", x], [x, "SBC"]] as const) expect(ends(a, b).map((t) => t.type).sort(), `${a}-${b}`).toEqual(["Express", "Night Express"]);
  });
});

describe("a train whose stations changed", () => {
  const next = running.find((t) => t.number === "96001")!;
  const old = next.stops.filter((s) => ["SBC", "KGI", "MYA", "MYS"].includes(s.code));
  // Changed on 24 Dec at 12:00 IST: that morning's 05:00 run had left.
  const train: Train = { ...next, earlier: { until: Date.parse("2026-12-24T06:30:00Z"), stops: old, classes: next.classes } };
  const codes = (t: Train) => t.stops.map((s) => s.code);

  it("keeps its old stations on runs that had left, and has the new ones from the next run on", () => {
    expect(codes(trainOn(train, "2026-12-24", null))).toEqual(codes({ ...next, stops: old }));
    expect(codes(trainOn(train, "2026-12-25", null))).toEqual(EXPRESS);
    expect(codes(trainForJourney(train, "MYA", "2026-12-24", null))).toHaveLength(4);
    expect(codes(trainForJourney(train, "MYA", "2026-12-25", null))).toEqual(EXPRESS);
    expect(codes(trainForJourney(train, "BID", "2026-12-25", null))).toEqual(EXPRESS);
  });
});
