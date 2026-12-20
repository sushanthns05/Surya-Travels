import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/firebase", () => ({ db: () => ({}) }));
vi.mock("../notifications/service", () => ({ createNotification: async () => undefined }));

import { allocatePassengers, releaseAllocations, type TrainInventoryState } from "../trains/service";
import { CHART_LEAD_MS, promoteQueue, queueFields, type QueueBooking } from "../trains/waitlist";
import { computeRefund, DEFAULT_CANCELLATION_RULES } from "../shared";

const NOW = Date.UTC(2026, 11, 20, 6, 0);
const DEP = NOW + 2 * 24 * 3_600_000;
const inv = (): TrainInventoryState => ({ booked: 0, rac: 0, wl: 0, nextBerthSeq: 0, capacity: 2, bookingOpen: true, exists: true, quota: "GN", racLimit: 1, wlLimit: 5, freeBerths: [], nextQueueSeq: 0 });
const booking = (id: string, allocs: ReturnType<typeof allocatePassengers>): QueueBooking => ({
  id, ref: {} as never, uid: `u-${id}`, reference: `R-${id}`, status: "CONFIRMED", createdAtMs: 0, departureEpoch: DEP,
  passengers: allocs.map((allocation) => ({ allocation })),
});

describe("RAC and waiting list", () => {
  it("fills berths, then RAC, then the waiting list in order", () => {
    const s = inv();
    const a = allocatePassengers(s, "SL", [30, 30, 30, 30, 30], 5);
    expect(a.map((x) => x.status)).toEqual(["CNF", "CNF", "RAC", "WL", "WL"]);
    expect(a.map((x) => x.label.split(" /")[0])).toEqual(["CNF", "CNF", "RAC 1", "WL 1", "WL 2"]);
    expect(a.map((x) => x.queueSeq)).toEqual([undefined, undefined, 1, 2, 3]);
    expect(queueFields("inv", a, DEP)).toEqual({ waitKey: "inv", chartAt: DEP - CHART_LEAD_MS });
    expect(queueFields("inv", a.slice(0, 2), DEP)).toEqual({ waitKey: null, chartAt: DEP - CHART_LEAD_MS });
  });

  it("gives a cancelled berth to RAC and moves the waiting list up", () => {
    const s = inv();
    const first = allocatePassengers(s, "SL", [30, 30], 5); // both CNF
    const b2 = booking("b2", allocatePassengers(s, "SL", [30], 5)); // RAC 1
    const b3 = booking("b3", allocatePassengers(s, "SL", [30, 30], 5)); // WL 1, WL 2
    releaseAllocations(s, [first[0]]); // one berth freed
    const moved = promoteQueue(s, "SL", 1, [b3, b2], NOW);
    expect(b2.passengers[0].allocation!.status).toBe("CNF");
    expect(b2.passengers[0].allocation!.coach).toBe(first[0].coach);
    expect(b2.passengers[0].allocation!.berth).toBe(first[0].berth);
    expect(b2.passengers[0].allocation!.bookingLabel).toBe("RAC 1");
    expect(b3.passengers.map((p) => p.allocation!.label)).toEqual(["RAC 1", "WL 1"]);
    expect(b3.passengers[1].allocation!.bookingLabel).toBe("WL 2");
    expect(s).toMatchObject({ booked: 2, rac: 1, wl: 1 });
    expect(moved.find((m) => m.bookingId === "b2")!.changes[0]).toMatch(/confirmed/);
    expect(moved.find((m) => m.bookingId === "b3")!.changes.join()).toMatch(/RAC/);
  });

  it("renumbers the waiting list when someone ahead cancels", () => {
    const s = inv();
    allocatePassengers(s, "SL", [30, 30, 30], 5); // CNF, CNF, RAC
    const ahead = allocatePassengers(s, "SL", [30], 5); // WL 1
    const b = booking("b", allocatePassengers(s, "SL", [30], 5)); // WL 2
    releaseAllocations(s, ahead);
    promoteQueue(s, "SL", 1, [b], NOW);
    expect(b.passengers[0].allocation!.label).toBe("WL 1");
    expect(s.wl).toBe(1);
  });

  it("does not move passengers once the chart is prepared", () => {
    const s = inv();
    const first = allocatePassengers(s, "SL", [30, 30], 5);
    const b = booking("b", allocatePassengers(s, "SL", [30], 5));
    b.departureEpoch = NOW + CHART_LEAD_MS - 1;
    releaseAllocations(s, [first[0]]);
    promoteQueue(s, "SL", 1, [b], NOW);
    expect(b.passengers[0].allocation!.status).toBe("RAC");
  });

  it("charges only ₹60 clerkage per passenger to cancel an RAC or waitlisted ticket", () => {
    const q = computeRefund(DEFAULT_CANCELLATION_RULES, { mode: "train", basePaise: 100000, discountPaise: 0, departureEpoch: DEP, now: NOW, classCode: "SL", chargeablePassengers: 2, waitlisted: true });
    expect(q).toMatchObject({ allowed: true, refundPaise: 88000, cancellationChargePaise: 12000 });
    const late = computeRefund(DEFAULT_CANCELLATION_RULES, { mode: "train", basePaise: 100000, discountPaise: 0, departureEpoch: NOW + 10 * 60_000, now: NOW, classCode: "SL", chargeablePassengers: 2, waitlisted: true });
    expect(late.allowed).toBe(false);
  });
});
