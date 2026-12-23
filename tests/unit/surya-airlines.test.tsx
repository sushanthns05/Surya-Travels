/** Surya Airlines in the browser: its form asks for every decision, and the 3D map aircraft follows reports only. */
import { describe, expect, it } from "vitest";
import { hasFreeCancel, suryaFlightSchema } from "@shared/suryaFlights";
import { SURYA_DRAFT, suryaDraft } from "@shared/suryaDraft";
import { parseFlightNumber } from "@shared/flights";
import { bearing, between, type Spot } from "@/components/flights/three/mapPlane";
import { sunHeight } from "@/components/flights/three/sun";

const spot = (lat: number, lon: number, heading: number | null = null): Spot => ({ lat, lon, heading, trend: null });
describe("the aircraft on the map", () => {
  it("starts and ends at the reported places, on the shortest way between them", () => {
    const [a, b] = [spot(12.95, 77.67, 350), spot(28.57, 77.1, 10)];
    expect(between(a, b, 0)).toMatchObject({ lat: expect.closeTo(12.95, 5), lon: expect.closeTo(77.67, 5), heading: 350 });
    expect(between(a, b, 1)).toMatchObject({ lat: expect.closeTo(28.57, 5), lon: expect.closeTo(77.1, 5), heading: 10 });
    // Turning from 350° to 10° goes through north, not all the way round.
    expect(between(a, b, 0.5).heading).toBeCloseTo(0, 5);
  });
  it("points along its way when no heading was reported", () => {
    expect(bearing(spot(0, 0), spot(0, 10))).toBeCloseTo(90);
    expect(between(spot(0, 0), spot(10, 0), 0.5).heading).toBeCloseTo(0);
  });
});
it("knows day from night", () => {
  expect(sunHeight(Date.UTC(2027, 2, 21, 6, 45), 12.97, 77.6)).toBeGreaterThan(70); // about noon in Bengaluru
  expect(sunHeight(Date.UTC(2027, 2, 21, 18, 45), 12.97, 77.6)).toBeLessThan(-60);
});
describe("a Surya flight", () => {
  const cabin = { cabin: "economy", seats: 180, farePaise: 400_000, taxPaise: 50_000, infantPaise: 0, checkedBags: 1, cabinBags: 1 };
  const flight = { number: "101", from: "BLR", to: "DEL", departTime: "10:00", arriveTime: "12:45", arriveDay: 0, days: [1, 1, 0], firstDate: "2026-12-25", lastDate: "2027-03-31", cabins: [cabin], refund: { allowed: true, feePaise: 0, untilHours: 24 }, onSale: true };
  it("needs its seats, fare, days and dates from staff", () => {
    expect(suryaFlightSchema.parse(flight).days).toEqual([0, 1]);
    for (const bad of [{ cabins: [] }, { cabins: [{ ...cabin, seats: undefined }] }, { cabins: [{ ...cabin, farePaise: 0 }] }, { cabins: [cabin, cabin] }, { days: [] }, { departTime: "25:00" }, { to: "BLR" }, { lastDate: "2026-12-24" }]) expect(suryaFlightSchema.safeParse({ ...flight, ...bad }).success, JSON.stringify(bad)).toBe(false);
  });
  it("is found by its number, however it is typed", () => {
    for (const t of ["SURYA 101", "surya101", "Surya-0101"]) expect(parseFlightNumber(t)).toEqual({ airline: "SURYA", number: "101" });
    expect(parseFlightNumber("AI 101")).toEqual({ airline: "AI", number: "101" });
  });
});
describe("the draft timetable", () => {
  const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  it("can be flown: each aircraft leaves from where it landed, with time to turn round, and sleeps in Bengaluru", () => {
    for (const a of SURYA_DRAFT) {
      expect([a.legs[0]![1], a.legs[a.legs.length - 1]![2]], a.name).toEqual(["BLR", "BLR"]);
      a.legs.slice(1).forEach((l, i) => { const p = a.legs[i]!; expect(l[1], l[0]).toBe(p[2]); expect(min(l[3]) - min(p[4]), l[0]).toBeGreaterThanOrEqual(a.turnMin); });
    }
  });
  it("is valid, has a way back for every flight, and arrives closed for booking", () => {
    const all = suryaDraft("2027-01-15", "2027-03-27", "India");
    expect(all).toHaveLength(20);
    expect(new Set(all.map((f) => f.number)).size).toBe(20);
    for (const f of all) {
      expect(suryaFlightSchema.parse(f)).toEqual(f);
      expect(f.onSale).toBe(false);
      expect(all.some((x) => x.from === f.to && x.to === f.from), f.number).toBe(true);
    }
  });
});
describe("free cancellation", () => {
  it("needs 7 days before a flight in India and 15 before one abroad, counted from the booking date in India", () => {
    const booked = Date.parse("2026-12-23T23:30:00+05:30");
    expect(["2026-12-29", "2026-12-30"].map((d) => hasFreeCancel(booked, d, false))).toEqual([false, true]);
    expect(["2027-01-06", "2027-01-07"].map((d) => hasFreeCancel(booked, d, true))).toEqual([false, true]);
  });
});
