/** Trips with a change of flights, over the whole suggested timetable. */
import { describe, expect, it } from "vitest";
import { best, changeTime, LONGEST_WAIT, trips } from "../surya/connect";
import { offerId, readOfferId } from "../surya/provider";
import type { Run } from "../surya/timetable";
import { addDays } from "../../shared";
import { regionOf, suryaDraft } from "../../shared/suryaDraft";

const all = suryaDraft("2026-12-25", "2027-03-13");
const WEEK = [0, 1, 2, 3, 4, 5, 6].map((n) => addDays("2027-01-18", n));
const names = (t: Run[]) => t.map((r) => `${r.from.iata}-${r.to.iata}`).join(" ");
const week = (from: string, to: string, stops = 2) => WEEK.flatMap((d) => trips(all, from, to, d, stops));

describe("trips with a change", () => {
  it("reach every destination abroad from Bengaluru, in both directions", () => {
    const abroad = [...new Set(all.filter((f) => regionOf(f.number) !== "India").flatMap((f) => [f.from, f.to]))].filter((c) => c !== "BLR");
    expect(abroad).toHaveLength(178);
    expect(abroad.filter((c) => !week("BLR", c).length)).toEqual([]);
    expect(abroad.filter((c) => !week(c, "BLR").length)).toEqual([]);
  }, 60_000);
  it("go the sensible way, and need the changes to be allowed", () => {
    expect([...new Set(week("BLR", "LIM").map(names))]).toEqual(["BLR-MAD MAD-LIM"]);
    expect([...new Set(WEEK.flatMap((d) => best(trips(all, "IXE", "LHR", d, 2), 12)).map(names))]).toEqual(["IXE-BLR BLR-LHR"]);
    expect([...new Set(week("BLR", "DOM").map(names))]).toEqual(["BLR-MAD MAD-BGI BGI-DOM"]);
    expect(week("BLR", "DOM", 1)).toEqual([]);
    expect(week("BLR", "LIM", 0)).toEqual([]);
    expect(week("DOH", "DXB")).toEqual([]); // two short hops apart, not by way of India
  });
  it("leave time to change, wait about a day at most, and never pass an airport twice", () => {
    for (const [a, b] of [["IXE", "LIM"], ["LIM", "IXE"], ["HBX", "SYD"], ["DEL", "JFK"], ["BLR", "FUN"], ["DXB", "LHR"], ["IXG", "DOM"], ["BOM", "MAA"]] as const) for (const t of week(a, b)) {
      const stops = [t[0]!.from.iata, ...t.map((r) => r.to.iata)];
      expect(new Set(stops).size, stops.join("-")).toBe(stops.length);
      t.slice(1).forEach((r, i) => {
        const wait = r.departEpoch - t[i]!.arriveEpoch;
        expect(r.from.iata).toBe(t[i]!.to.iata);
        expect(wait).toBeGreaterThanOrEqual(changeTime(t[i]!, r));
        expect(wait).toBeLessThanOrEqual(LONGEST_WAIT);
      });
    }
  });
  it("leaves out a trip that is worse in every way", () => {
    const list = trips(all, "IXE", "LHR", WEEK[0]!, 2);
    const kept = best(list, 12);
    expect(list.length).toBeGreaterThan(kept.length);
    for (const t of kept) expect(list.some((x) => x !== t && x[0]!.departEpoch > t[0]!.departEpoch && x.at(-1)!.arriveEpoch <= t.at(-1)!.arriveEpoch && x.length <= t.length)).toBe(false);
  });
  it("are remembered in the offer id, which fits the longest trip", () => {
    const party = { adults: 9, childAges: [2, 3, 4, 5, 6, 7, 8, 9], infants: 4 };
    const legs = Array.from({ length: 8 }, (_, i) => ({ number: "5007", date: "2027-01-18", cabin: "economy" as const, ...(i % 2 ? { joins: true } : {}) }));
    const id = offerId(legs, party);
    expect(id).toMatch(/^[A-Za-z0-9_-]{6,160}$/);
    expect(readOfferId(id)).toEqual({ legs, party });
    expect(readOfferId("sa_C101-20270118e_1--0")).toBeNull(); // the first flight joins nothing
  });
});
