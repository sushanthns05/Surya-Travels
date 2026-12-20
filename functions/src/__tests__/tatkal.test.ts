import { describe, expect, it } from "vitest";
import { allocateGroup, tatkalSeatIds } from "../buses/tatkal";
import { DEFAULT_TATKAL_SETTINGS, getLayout, tatkalOpensAt, tatkalSplit, tatkalStatusOf, trainTatkalRules, istToEpoch, type Bus } from "../shared";

describe("Train Tatkal split", () => {
  it("keeps 25% of each class for Tatkal by default", () => {
    expect(tatkalSplit(72, 25)).toEqual({ general: 54, tatkal: 18 });
    expect(tatkalSplit(64, 25)).toEqual({ general: 48, tatkal: 16 });
    expect(tatkalSplit(78, 25)).toEqual({ general: 58, tatkal: 20 });
    expect(tatkalSplit(72, 0)).toEqual({ general: 72, tatkal: 0 });
    expect(tatkalSplit(2, 25)).toEqual({ general: 1, tatkal: 1 });
    expect(DEFAULT_TATKAL_SETTINGS.train.quotaPercent).toBe(25);
  });

  it("opens the day before at the configured IST time, per class type", () => {
    expect(tatkalOpensAt("2027-03-16", "3A")).toBe(istToEpoch("2027-03-15", "10:00"));
    expect(tatkalOpensAt("2027-03-16", "SL")).toBe(istToEpoch("2027-03-15", "11:00"));
    expect(tatkalOpensAt("2027-03-16", "SL", { ...DEFAULT_TATKAL_SETTINGS.train, opensDaysBefore: 2, nonAcOpenTime: "09:30" })).toBe(istToEpoch("2027-03-14", "09:30"));
  });

  it("lets a train change its own Tatkal share, but not switch Tatkal on when it is off everywhere", () => {
    expect(trainTatkalRules(DEFAULT_TATKAL_SETTINGS.train, { tatkal: { quotaPercent: 30 } }).quotaPercent).toBe(30);
    expect(trainTatkalRules({ ...DEFAULT_TATKAL_SETTINGS.train, enabled: false }, { tatkal: { enabled: true } }).enabled).toBe(false);
  });

  it("reports the booking status customers see", () => {
    const base = { opensAtEpoch: 1000, closesAtEpoch: 5000, open: true, total: 18, waitlistOpen: true };
    expect(tatkalStatusOf({ ...base, now: 999, free: 18 })).toBe("NOT_OPEN");
    expect(tatkalStatusOf({ ...base, now: 1000, free: 18 })).toBe("AVAILABLE");
    expect(tatkalStatusOf({ ...base, now: 1000, free: 3 })).toBe("LIMITED_AVAILABILITY");
    expect(tatkalStatusOf({ ...base, now: 1000, free: 0 })).toBe("WAITLIST");
    expect(tatkalStatusOf({ ...base, now: 1000, free: 0, waitlistOpen: false })).toBe("SOLD_OUT");
    expect(tatkalStatusOf({ ...base, now: 5000, free: 10 })).toBe("CLOSED");
    expect(tatkalStatusOf({ ...base, now: 2000, free: 10, open: false })).toBe("CLOSED");
  });
});

describe("Bus Tatkal seats", () => {
  const layout = getLayout("2x2-seater-45")!;
  const bus = { id: "b1", ladiesSeats: [layout.seats[0]!.id], tatkal: null } as unknown as Bus;

  it("takes the configured share from the rear of the bus, never ladies' seats", () => {
    const ids = tatkalSeatIds(bus, layout, DEFAULT_TATKAL_SETTINGS.bus);
    expect(ids).toHaveLength(Math.round(layout.seats.length * 0.2));
    const rows = ids.map((id) => layout.seats.find((s) => s.id === id)!.row);
    const maxRow = Math.max(...layout.seats.map((s) => s.row));
    expect(Math.max(...rows)).toBe(maxRow);
    expect(ids).not.toContain(bus.ladiesSeats[0]);
    expect(tatkalSeatIds({ ...bus, tatkal: { seatIds: ["X1", layout.seats[5]!.id] } } as Bus, layout, DEFAULT_TATKAL_SETTINGS.bus)).toEqual([layout.seats[5]!.id]);
    expect(tatkalSeatIds(bus, layout, { ...DEFAULT_TATKAL_SETTINGS.bus, enabled: false })).toEqual([]);
  });

  it("seats a group side by side when it can, otherwise as close as possible", () => {
    const row = Math.max(...layout.seats.map((s) => s.row));
    const free = layout.seats.filter((s) => s.row >= row - 1);
    const two = allocateGroup(free, 2)!;
    expect(two[0]!.row).toBe(two[1]!.row);
    expect(Math.abs(two[0]!.col - two[1]!.col)).toBe(1);
    // Only scattered single seats left: the closest ones are chosen, all distinct.
    const scattered = layout.seats.filter((s, i) => i % 7 === 0);
    const four = allocateGroup(scattered, 4)!;
    expect(new Set(four.map((s) => s.id)).size).toBe(4);
    expect(allocateGroup(scattered.slice(0, 2), 3)).toBeNull();
  });
});
