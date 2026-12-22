import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/firebase", () => ({ db: () => ({}) }));
vi.mock("../notifications/service", () => ({ createNotification: async () => undefined }));

import { allocatePassengers, currentBookingFree, releaseAllocations, type TrainInventoryState } from "../trains/service";
import { freeStretches, vacantByCoach } from "../trains/vacantBerths";
import { CHART_LEAD_MS, queueFields } from "../trains/waitlist";
import { claimAmounts, claimBlocked } from "../bookings/claims";
import type { BookingDoc } from "../bookings/service";
import { operationsSettingsSchema } from "../admin/schemas";
import { boardingOf, canTransferQuota, currentBookingClosesAt, DEFAULT_BOOKING_SETTINGS, isAfterChart } from "../shared";

const STOPS = ["A", "B", "C", "D"];
const inv = (capacity: number, extra: Partial<TrainInventoryState> = {}): TrainInventoryState => ({
  booked: 0, rac: 0, wl: 0, nextBerthSeq: 0, capacity, bookingOpen: true, exists: true, quota: "GN", racLimit: 1, wlLimit: 50,
  freeBerths: [], sold: [], nextQueueSeq: 0, berthLimit: capacity, stops: STOPS, segmentWise: false, ...extra,
});
const NOW = Date.UTC(2026, 11, 25, 6, 0);
const HOUR = 3_600_000;

describe("current booking", () => {
  it("starts when the chart is prepared and closes before departure", () => {
    expect(isAfterChart(NOW + CHART_LEAD_MS + 1, NOW)).toBe(false);
    expect(isAfterChart(NOW + CHART_LEAD_MS, NOW)).toBe(true);
    expect(currentBookingClosesAt(NOW, { currentBookingCloseMinutes: 30 })).toBe(NOW - 30 * 60_000);
  });

  it("keeps a vacant berth for every RAC passenger", () => {
    const s = inv(3);
    const first = allocatePassengers(s, "SL", [30, 30, 30], 5, { leg: { from: "A", to: "D" } });
    allocatePassengers(s, "SL", [30], 5, { leg: { from: "A", to: "D" } }); // RAC 1
    expect(currentBookingFree(s)).toBe(0);
    releaseAllocations(s, [first[0]!, first[1]!], { from: "A", to: "D" });
    expect(currentBookingFree(s)).toBe(1);
  });

  it("has no later chart to wait for", () => {
    const a = allocatePassengers(inv(2), "SL", [30], 5, { leg: { from: "A", to: "D" } });
    expect(queueFields("inv", a, NOW + 2 * HOUR, NOW)).toEqual({ waitKey: null, chartAt: null, chartPrepared: true });
    expect(queueFields("inv", a, NOW + 24 * HOUR, NOW)).toEqual({ waitKey: null, chartAt: NOW + 24 * HOUR - CHART_LEAD_MS });
  });
});

describe("vacant berth chart", () => {
  it("finds the stretches of the route nobody holds", () => {
    expect(freeStretches(STOPS, [{ s: 1, f: "A", t: "B" }, { s: 1, f: "C", t: "D" }])).toEqual([{ from: "B", to: "C" }]);
    expect(freeStretches(STOPS, [{ s: 1, f: "B", t: "C" }])).toEqual([{ from: "A", to: "B" }, { from: "C", to: "D" }]);
    expect(freeStretches(STOPS, [{ s: 1, f: "A", t: "D" }])).toEqual([]);
    // A station that is no longer on the route counts as the whole route.
    expect(freeStretches(STOPS, [{ s: 1, f: "X", t: "D" }])).toEqual([]);
  });

  it("lists whole berths, and shared stretches only with segment-wise booking", () => {
    const s = inv(3);
    allocatePassengers(s, "SL", [30], 5, { leg: { from: "A", to: "B" } });
    expect(vacantByCoach("SL", [s])[0]!.berths).toHaveLength(2);
    const shared = vacantByCoach("SL", [{ ...s, segmentWise: true }])[0]!.berths;
    expect(shared).toHaveLength(3);
    expect(shared.filter((b) => b.free)).toEqual([expect.objectContaining({ free: [{ from: "B", to: "D" }] })]);
  });
});

describe("boarding station and transfer", () => {
  it("falls back to the original station", () => {
    const j = { from: "SBC", fromName: "Bengaluru", departure: "06:00", journeyDate: "2026-12-25", departureEpoch: 5 };
    expect(boardingOf(j)).toEqual({ code: "SBC", name: "Bengaluru", departure: "06:00", date: "2026-12-25", epoch: 5 });
    expect(boardingOf({ ...j, boardAt: { code: "MYS", name: "Mysuru", departure: "09:00", date: "2026-12-25", epoch: 9 } }).code).toBe("MYS");
  });
  it("keeps personal quotas with the person they were issued to", () => {
    expect(["GN", "LD", "SS", undefined].map((q) => canTransferQuota(q))).toEqual([true, true, true, true]);
    expect(["TQ", "PT", "HP", "DP", "EQ"].some((q) => canTransferQuota(q))).toBe(false);
  });
});

describe("refund claims", () => {
  const journey = { from: "A", fromName: "A", departureEpoch: NOW, arrivalEpoch: NOW + 5 * HOUR } as unknown as BookingDoc["journey"];
  const fine = { trainCancelled: false, delayMinutes: 0 };
  it("are checked against Surya's records", () => {
    const why = (r: Parameters<typeof claimBlocked>[0], e = fine, now = NOW - HOUR) => claimBlocked(r, { journey }, e, DEFAULT_BOOKING_SETTINGS, now);
    expect(why("TRAIN_CANCELLED")).toMatch(/don't show/);
    expect(why("TRAIN_CANCELLED", { ...fine, trainCancelled: true })).toBeNull();
    expect(why("LONG_DELAY", { ...fine, delayMinutes: 179 })).toMatch(/179 minutes/);
    expect(why("LONG_DELAY", { ...fine, delayMinutes: 180 })).toBeNull();
    expect(why("NOT_TRAVELLED")).toMatch(/cancel the booking/);
    expect(why("NOT_TRAVELLED", fine, NOW)).toBeNull();
  });

  it("suggest everything for a cancelled train, the fare for a long delay and nothing otherwise", () => {
    const p = (status: string) => ({ name: "P", age: 30, gender: "F", allocation: { status, label: status } });
    const b = { mode: "train", passengers: [p("CNF"), p("WL")], fare: { basePaise: 100_000, discountPaise: 0, convenienceFeePaise: 2_000, taxPaise: 360, totalPaise: 102_360 } } as unknown as BookingDoc;
    expect(claimAmounts(b, "TRAIN_CANCELLED", [0, 1])).toEqual({ suggestedPaise: 102_360, maxPaise: 102_360 });
    expect(claimAmounts(b, "LONG_DELAY", [0])).toEqual({ suggestedPaise: 50_000, maxPaise: 50_000 });
    expect(claimAmounts(b, "NOT_TRAVELLED", [0]).suggestedPaise).toBe(0);
    expect(claimAmounts(b, "NOT_TRAVELLED", [0, 1]).suggestedPaise).toBe(44_000); // the waitlisted passenger, less ₹60
  });
});

describe("settings", () => {
  it("accept a partial change and refuse unsafe limits", () => {
    const parse = (booking: object) => operationsSettingsSchema.partial().safeParse({ booking }).success;
    expect(parse({ currentBooking: false })).toBe(true);
    expect(parse({ currentBookingCloseMinutes: 0 })).toBe(false);
    expect(parse({ transferHoursBefore: 1 })).toBe(false);
  });
});
