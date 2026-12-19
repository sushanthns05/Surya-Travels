import { describe, expect, it } from "vitest";
import { emptyBusFilters, emptyTrainFilters, filterBuses, filterTrains, inBuckets, toggle } from "@/utils/filters";
import { bus, train } from "./fixtures";

describe("time buckets", () => {
  it("places times into half-open ranges", () => {
    expect(inBuckets("05:59", ["early"])).toBe(true);
    expect(inBuckets("06:00", ["early"])).toBe(false);
    expect(inBuckets("06:00", ["morning"])).toBe(true);
    expect(inBuckets("23:59", ["night"])).toBe(true);
    expect(inBuckets("13:00", [])).toBe(true);
  });
});

describe("train search filters", () => {
  const list = [
    train({ number: "90101", departure: "22:00", arrival: "06:00", durationMin: 480, classes: [{ classCode: "3A", status: "WAITLIST", count: 5, farePaise: 120000, simulated: true }] }),
    train({ number: "90102", departure: "07:00", arrival: "11:00", durationMin: 240 }),
    train({ number: "90103", departure: "13:30", arrival: "21:00", durationMin: 450, classes: [{ classCode: "CC", status: "AVAILABLE", count: 10, farePaise: 70000, simulated: true }, { classCode: "SL", status: "RAC", count: 3, farePaise: 25000, simulated: true }] }),
  ];

  it("sorts by departure by default", () => {
    expect(filterTrains(list, emptyTrainFilters(), "departure").map((t) => t.number)).toEqual(["90102", "90103", "90101"]);
  });
  it("sorts by lowest fare and shortest duration", () => {
    expect(filterTrains(list, emptyTrainFilters(), "fare").map((t) => t.number)).toEqual(["90103", "90102", "90101"]);
    expect(filterTrains(list, emptyTrainFilters(), "duration")[0].number).toBe("90102");
  });
  it("filters by departure window, class, fare and duration", () => {
    expect(filterTrains(list, { ...emptyTrainFilters(), departure: ["night"] }, "departure").map((t) => t.number)).toEqual(["90101"]);
    expect(filterTrains(list, { ...emptyTrainFilters(), classes: ["CC"] }, "departure").map((t) => t.number)).toEqual(["90103"]);
    expect(filterTrains(list, { ...emptyTrainFilters(), maxFareRupees: 300 }, "departure").map((t) => t.number)).toEqual(["90102", "90103"]);
    expect(filterTrains(list, { ...emptyTrainFilters(), maxDurationHours: 7 }, "departure").map((t) => t.number)).toEqual(["90102"]);
  });
  it("available-only respects the selected class", () => {
    expect(filterTrains(list, { ...emptyTrainFilters(), availableOnly: true }, "departure").map((t) => t.number)).toEqual(["90102", "90103"]);
    expect(filterTrains(list, { ...emptyTrainFilters(), availableOnly: true, classes: ["SL"] }, "departure").map((t) => t.number)).toEqual(["90102"]);
  });
});

describe("bus search filters", () => {
  const list = [
    bus({ busId: "a", operatorName: "Alpha", acType: "AC", seatType: "SLEEPER", minFarePaise: 120000, departure: "22:00", amenities: ["Wi-Fi", "Blanket"], rating: null }),
    bus({ busId: "b", operatorName: "Beta", acType: "NON_AC", seatType: "SEATER", minFarePaise: 50000, departure: "07:00", durationMin: 300, rating: { average: 4.2, count: 10 } }),
    bus({ busId: "c", operatorName: "Gamma", acType: "AC", seatType: "SEATER_SLEEPER", minFarePaise: 80000, departure: "20:00", seatsAvailable: 1, rating: { average: 4.6, count: 3 } }),
  ];
  it("filters AC / seat type / operator / amenities / price", () => {
    expect(filterBuses(list, { ...emptyBusFilters(), ac: ["AC"] }, "fare").map((b) => b.busId)).toEqual(["c", "a"]);
    expect(filterBuses(list, { ...emptyBusFilters(), seat: ["SEATER"] }, "fare").map((b) => b.busId)).toEqual(["b", "c"]);
    expect(filterBuses(list, { ...emptyBusFilters(), operators: ["Beta"] }, "fare").map((b) => b.busId)).toEqual(["b"]);
    expect(filterBuses(list, { ...emptyBusFilters(), amenities: ["Wi-Fi"] }, "fare").map((b) => b.busId)).toEqual(["a"]);
    expect(filterBuses(list, { ...emptyBusFilters(), maxFareRupees: 900 }, "fare").map((b) => b.busId)).toEqual(["b", "c"]);
  });
  it("hides buses without enough seats for the party", () => {
    expect(filterBuses(list, emptyBusFilters(), "fare", 2).map((b) => b.busId)).toEqual(["b", "a"]);
  });
  it("rating sort only uses genuine ratings and puts unrated buses last", () => {
    expect(filterBuses(list, emptyBusFilters(), "rating").map((b) => b.busId)).toEqual(["c", "b", "a"]);
  });
  it("toggle adds and removes values", () => {
    expect(toggle(["a"], "b")).toEqual(["a", "b"]);
    expect(toggle(["a", "b"], "a")).toEqual(["b"]);
  });
});
