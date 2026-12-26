import { describe, expect, it } from "vitest";
import { buildDemoTrains } from "../catalog/demoCatalog";
import { realTrain, trackKm } from "../catalog/realTimetable";
import { buildTrainList, returnNumber, TRAIN_LIST_DATE } from "../catalog/trainList";
import { computePlan } from "../tracking/planCompute";
import { listStartDate, nearestRuns } from "../trains/trainListSwitch";
import { journeyTimes, segment } from "../trains/service";
import { getStation, istToEpoch, lastRunOver, runsOn, timeToMinutes, trainOn, type Train } from "../shared";

const trains = buildTrainList();
const by = new Map(trains.map((t) => [t.number, t]));
const minutes = (t: Train) => {
  const [a, z] = [t.stops[0]!, t.stops[t.stops.length - 1]!];
  return journeyTimes(t, a, z, "2026-12-26").durationMin;
};
const route = (n: string) => by.get(n)!.stationCodes.join("-");

describe("Train list from 26 December 2026", () => {
  it("has the 978 routes of the list with their returns, and a train every 2 hours on 6 busy routes", () => {
    const listed = trains.filter((t) => Number(t.number) >= 14101 && Number(t.number) <= 15078);
    expect(listed).toHaveLength(978);
    expect(new Set(listed.map((t) => t.name)).size).toBe(978);
    expect(trains).toHaveLength((978 + 6 * 9) * 2);
    expect(by.size).toBe(trains.length);
    for (const t of trains) {
      const back = by.get(returnNumber(t.number))!;
      expect(back.name, t.number).toBe(t.name);
      expect([...back.stationCodes].reverse(), t.number).toEqual(t.stationCodes);
    }
    for (const n of ["15101", "15121", "15141", "15161", "15181", "15201"]) {
      const at = Array.from({ length: 9 }, (_, k) => timeToMinutes(by.get(String(Number(n) + k))!.stops[0]!.departure!));
      at.forEach((m, k) => k && expect(m - at[k - 1]!).toBe(120));
    }
  });

  it("keeps the departure times given in the list", () => {
    const at = (n: string) => [by.get(n)!.name, by.get(n)!.stops[0]!.code, by.get(n)!.stops[0]!.departure, by.get(n)!.stationCodes.at(-1)];
    expect(at("14109")).toEqual(["Surya Eshwar Express", "SBC", "18:50", "KAWR"]);
    expect(at("14110")).toEqual(["Surya Beshwar Express", "YPR", "15:30", "MRDW"]);
    expect(at("14127")).toEqual(["Surya NS SuperFast Express", "KGI", "20:30", "KAWR"]);
    expect(at("14128")).toEqual(["Surya Minchan Express", "SMET", "17:50", "KAWR"]);
    // Set by Surya on 26 December: 24109 leaves Karwar at 18:00 and is in Bengaluru at 05:30, 24132 leaves at 21:45.
    expect(at("24109")).toEqual(["Surya Eshwar Express", "KAWR", "18:00", "SBC"]);
    expect(by.get("24109")!.stops.at(-1)).toMatchObject({ arrival: "05:30", dayOffset: 1 });
    expect(at("24132")).toEqual(["Surya Jaladhi Express", "KAWR", "21:45", "SMVB"]);
    expect(route("14127")).toContain("KGI-YPR-KNGL-CNPT-HAS-SKLR-SBHR");
  });

  it("never lets two trains leave a station at the same time, and keeps trains between the same two stations apart", () => {
    const starts = new Map<string, number[]>();
    const pairs = new Map<string, number[]>();
    for (const t of trains) {
      const m = timeToMinutes(t.stops[0]!.departure!);
      const add = (map: Map<string, number[]>, k: string) => map.set(k, [...(map.get(k) ?? []), m]);
      add(starts, t.stationCodes[0]!);
      if (Number(t.number.slice(1)) < 5079) add(pairs, `${t.stationCodes[0]}>${t.stationCodes.at(-1)}`);
    }
    for (const [k, v] of starts) v.sort((a, b) => a - b).forEach((m, i) => i && expect(m - v[i - 1]!, k).toBeGreaterThanOrEqual(5));
    for (const [k, v] of pairs) v.sort((a, b) => a - b).forEach((m, i) => i && expect(m - v[i - 1]!, k).toBeGreaterThanOrEqual(120));
  });

  it("runs at the pace of a good express: 14109 leaves KSR at 18:50 and reaches Byndoor between 03:30 and 04:00", () => {
    const byndoor = by.get("14109")!.stops.find((x) => x.code === "BYNR")!;
    expect(byndoor).toMatchObject({ arrival: "03:35", dayOffset: 1 });
    const back = by.get("24109")!;
    const hours = (t: Train, a: string, z: string) => journeyTimes(t, t.stops.find((x) => x.code === a)!, t.stops.find((x) => x.code === z)!, "2026-12-26").durationMin / 60;
    expect(Math.abs(hours(back, "BYNR", "SBC") - hours(by.get("14109")!, "SBC", "BYNR"))).toBeLessThan(0.5);
    for (const t of trains) {
      const km = t.stops.at(-1)!.distanceKm;
      const kmh = (km / minutes(t)) * 60;
      expect(kmh, t.number).toBeLessThanOrEqual(76);
      if (km > 100 && t.type !== "Local") expect(kmh, t.number).toBeGreaterThanOrEqual(40);
    }
  });

  it("never takes less time than the same route took before", () => {
    const old = buildDemoTrains().filter((t) => runsOn(t, "2026-12-25")).map((t) => realTrain(t) ?? t);
    const best = new Map<string, number>();
    for (const t of old) best.set(t.stationCodes.join("-"), Math.min(best.get(t.stationCodes.join("-")) ?? Infinity, minutes(t)));
    const same = trains.filter((t) => best.has(t.stationCodes.join("-")));
    for (const t of same) expect(minutes(t), t.number).toBeGreaterThanOrEqual(best.get(t.stationCodes.join("-"))!);
    expect(same).toHaveLength(trains.length - 4); // all but 14110 and 14128, which are new routes
  });

  it("has known stations, real track lengths, and times and distances that only go up", () => {
    for (const t of trains) {
      let last = -1;
      t.stops.forEach((s, i) => {
        expect(getStation(s.code), s.code).toBeTruthy();
        const arr = s.arrival === null ? null : timeToMinutes(s.arrival) + s.dayOffset * 1440;
        const dep = s.departure === null ? null : timeToMinutes(s.departure) + s.dayOffset * 1440;
        for (const m of [arr, dep]) if (m !== null) {
          expect(m, `${t.number} ${s.code}`).toBeGreaterThan(last);
          last = m;
        }
        if (i) {
          expect(s.distanceKm, t.number).toBeGreaterThan(t.stops[i - 1]!.distanceKm);
          expect(trackKm(t.stops[i - 1]!.code, s.code), `${t.number} ${s.code}`).not.toBeNull();
        }
      });
      expect(Object.keys(t.classes).length, t.number).toBeGreaterThan(0);
    }
  });

  it("keeps its times whatever timetable switches are on", () => {
    const t = by.get("14109")!;
    expect(realTrain(t)).toBe(t);
    expect(trainOn(t, "2026-12-27", "2026-12-24")).toBe(t);
  });

  it("starts on 26 December, or the day after it is loaded later", () => {
    expect(listStartDate(istToEpoch("2026-12-25", "21:00"))).toBe(TRAIN_LIST_DATE);
    expect(listStartDate(istToEpoch("2026-12-25", "23:59"))).toBe("2026-12-26");
    expect(listStartDate(istToEpoch("2026-12-26", "00:05"))).toBe("2026-12-27");
  });

  it("lets a withdrawn train finish its last run before it disappears", () => {
    const t = { ...by.get("14109")!, serviceEndDate: "2026-12-25" }; // reaches Karwar at 06:06 on the 26th
    expect(lastRunOver(t, istToEpoch("2026-12-26", "05:00"))).toBe(false);
    expect(lastRunOver(t, istToEpoch("2026-12-26", "12:30"))).toBe(true);
    expect(lastRunOver(by.get("14109")!, istToEpoch("2027-06-01", "00:00"))).toBe(false);
  });
});

describe("Which new train a ticket moves to", () => {
  const now = istToEpoch("2026-12-25", "20:00");
  const ticket = (from: string, to: string, date: string, departure: string, classCode: string) => ({ journey: { from, to, classCode, journeyDate: date, startDate: date, departure, departureEpoch: istToEpoch(date, departure), trainId: "st-92611" } });

  it("the one leaving nearest the booked time, with the same class and stations", () => {
    const [first] = nearestRuns(ticket("SBC", "KAWR", "2026-12-28", "18:30", "SL"), trains, now, null);
    expect(first).toMatchObject({ trainId: "st-14109", date: "2026-12-28", from: "SBC", to: "KAWR" });
    const mysuru = nearestRuns(ticket("SBC", "MYS", "2026-12-28", "13:00", "CC"), trains, now, null);
    const gaps = mysuru.map((r) => Math.abs(r.departureEpoch - istToEpoch("2026-12-28", "13:00")));
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b));
    expect(gaps[0]).toBeLessThanOrEqual(60 * 60_000);
    for (const r of mysuru) expect(segment(by.get(r.trainId.slice(3))!, "SBC", "MYS")).toBeTruthy();
  });

  it("no train before the list starts, none that leaves within the hour, and none for other stations", () => {
    for (const r of nearestRuns(ticket("SBC", "MYS", "2026-12-26", "00:30", "CC"), trains, now, null)) expect(r.departureEpoch).toBeGreaterThanOrEqual(istToEpoch("2026-12-26", "05:00"));
    const late = istToEpoch("2026-12-28", "12:30");
    for (const r of nearestRuns(ticket("SBC", "MYS", "2026-12-28", "13:00", "CC"), trains, late, null)) expect(r.departureEpoch - late).toBeGreaterThanOrEqual(3_600_000);
    expect(nearestRuns(ticket("KAWR", "NOPE", "2026-12-28", "10:00", "SL"), trains, now, null)).toEqual([]);
  });
});

describe("Line plan while the old trains finish", () => {
  it("plans the last old runs exactly as before, and the new list on its own", () => {
    const old = buildDemoTrains("2026-12-20").filter((t) => /^(92|93|59)/.test(t.number)).map((t) => ({ ...t, serviceEndDate: t.serviceEndDate ?? "2026-12-25" }));
    const base = { from: "2026-12-25", to: "2026-12-27", delays: [], cancelled: [], overrides: [], retimeFrom: null, realFrom: 1 } as const;
    const input = (list: Train[]) => ({ ...base, delays: [], cancelled: [], overrides: [], trains: list });
    const alone = computePlan(input(old));
    const both = computePlan(input([...old, ...trains]));
    const listed = computePlan(input(trains));
    for (const [k, v] of alone.runs) expect(both.runs.get(k), k).toEqual(v);
    for (const [k, v] of listed.runs) expect(both.runs.get(k), k).toEqual(v);
    const waits = [...listed.runs].filter(([k]) => k.endsWith("2026-12-27")).map(([, v]) => v.holds.reduce((n, h) => n + h.minutes, 0));
    expect(Math.max(0, ...waits)).toBeLessThanOrEqual(120);
  });
});
