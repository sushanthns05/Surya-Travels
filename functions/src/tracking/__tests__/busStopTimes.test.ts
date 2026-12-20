import { describe, expect, it } from "vitest";
import { formatBusLocation } from "../bus.service";
import { istToEpoch } from "../../shared";

const MIN = 60_000;
const DATE = "2026-12-21";
const at = (hhmm: string) => istToEpoch(DATE, hhmm, 0);

// Bengaluru (2 boarding points) → Mysuru (2 dropping points), along a straight line.
const meta = {
  id: "bus1",
  fleetNo: "KA01",
  name: "Surya Volvo",
  operatorName: "Surya Travels",
  fromCityId: "bengaluru",
  toCityId: "mysuru",
  departureTime: "07:00",
  arrivalTime: "10:00",
  isDemo: false,
  stops: [
    { id: "b1", name: "Majestic", kind: "BOARDING" as const, lat: 12.97, lng: 77.57, time: "07:00", dayOffset: 0 },
    { id: "b2", name: "Kengeri", kind: "BOARDING" as const, lat: 12.91, lng: 77.48, time: "07:30", dayOffset: 0 },
    { id: "d1", name: "Mandya", kind: "DROPPING" as const, lat: 12.52, lng: 76.9, time: "09:15", dayOffset: 0 },
    { id: "d2", name: "Mysuru", kind: "DROPPING" as const, lat: 12.3, lng: 76.65, time: "10:00", dayOffset: 0 },
  ],
};

describe("bus stop timings", () => {
  it("gives each stop its timetable arrival and departure", () => {
    const loc = formatBusLocation(meta, DATE, null, at("06:00"));
    const [b1, b2, d1, d2] = loc.stops;
    expect([b1!.scheduledArrival, b1!.scheduledDeparture]).toEqual([null, at("07:00")]);
    // A boarding point: the bus pulls in 2 min before its time and leaves at its time.
    expect([b2!.scheduledArrival, b2!.scheduledDeparture]).toEqual([at("07:28"), at("07:30")]);
    // A dropping point: it arrives at its time and stops 2 min.
    expect([d1!.scheduledArrival, d1!.scheduledDeparture]).toEqual([at("09:15"), at("09:17")]);
    expect([d2!.scheduledArrival, d2!.scheduledDeparture]).toEqual([at("10:00"), null]);
    // No live GPS: expected times are the timetable, and nothing has happened yet.
    expect(d1!.expectedArrival).toBe(at("09:15"));
    expect(b2!.actualArrival).toBeNull();
  });

  it("shows recorded arrival and departure times, and carries the lateness to the stops ahead", () => {
    const doc = {
      busId: "bus1",
      tripId: DATE,
      driverId: "d",
      latitude: 12.7,
      longitude: 77.15,
      speed: null,
      heading: null,
      accuracy: null,
      lastUpdatedAt: at("08:20"),
      trackingStatus: "PAUSED" as const,
      source: "DRIVER_GPS" as const,
      dataMode: "LIVE" as const,
    };
    // It left Majestic on time, reached Kengeri 7 min late and left 6 min late.
    const times = { b1: { dep: at("07:00") }, b2: { arr: at("07:35"), dep: at("07:36") } };
    const loc = formatBusLocation(meta, DATE, doc, at("08:20"), times);
    const [b1, b2, d1, d2] = loc.stops;
    expect(b1!.actualDeparture).toBe(at("07:00"));
    expect(b2!.actualArrival).toBe(at("07:35"));
    expect(b2!.actualDeparture).toBe(at("07:36"));
    expect(d1!.expectedArrival).toBe(at("09:15") + 6 * MIN);
    expect(d2!.expectedArrival).toBe(at("10:00") + 6 * MIN);
    expect(d1!.actualArrival).toBeNull();
  });

  it("never leaves a boarding point before its time when running early", () => {
    const doc = {
      busId: "bus1",
      tripId: DATE,
      driverId: "d",
      latitude: 12.95,
      longitude: 77.53,
      speed: null,
      heading: null,
      accuracy: null,
      lastUpdatedAt: at("07:10"),
      trackingStatus: "PAUSED" as const,
      source: "DRIVER_GPS" as const,
      dataMode: "LIVE" as const,
    };
    // Left Majestic 0 min late; a recorded early arrival somewhere would not pull the boarding departure earlier.
    const loc = formatBusLocation(meta, DATE, doc, at("07:10"), { b1: { dep: at("06:55") } });
    expect(loc.stops[1]!.expectedArrival).toBe(at("07:23"));
    expect(loc.stops[1]!.expectedDeparture).toBe(at("07:30"));
  });
});
