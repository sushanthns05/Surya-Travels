import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/firebase", () => ({ db: () => ({}) }));
vi.mock("../notifications/service", () => ({ createNotification: async () => undefined }));

import { allocatePassengers, availabilityOf, releaseAllocations, type PassengerAllocation, type TrainInventoryState } from "../trains/service";
import { berthSeq, freeOnLeg, handOverToGeneral, isFreeFor, legsOverlap, moveRecord, occupyBerth, simulatedBerth, takeBerth, unheldBerths, vacateBerth, type Leg } from "../trains/berths";
import { promoteQueue, type QueueBooking } from "../trains/waitlist";
import { berthPreferencesFor, computeTrainRefund, DEFAULT_CANCELLATION_RULES, idProofSchema, passengerShares, TRAIN_CLASSES, trainBookingInputSchema } from "../shared";

const STOPS = ["A", "B", "C", "D", "E"];
const inv = (capacity: number, extra: Partial<TrainInventoryState> = {}): TrainInventoryState => ({
  booked: 0, rac: 0, wl: 0, nextBerthSeq: 0, capacity, bookingOpen: true, exists: true, quota: "GN", racLimit: 1, wlLimit: 50,
  freeBerths: [], sold: [], nextQueueSeq: 0, berthLimit: capacity, stops: STOPS, segmentWise: true, ...extra,
});
const leg = (from: string, to: string): Leg => ({ from, to });
const book = (s: TrainInventoryState, l: Leg, n = 1, prefs: string[] = [], rule?: "NONE" | "CONFIRMED" | "SAME_COACH" | "ONE_LOWER") =>
  allocatePassengers(s, "SL", Array.from({ length: n }, () => 30), 5, { leg: l, prefs, rule });
const statuses = (a: PassengerAllocation[]) => a.map((x) => x.status);

describe("berth numbers", () => {
  it("converts every class's berth to its number and back", () => {
    for (const cls of TRAIN_CLASSES) for (let s = 1; s <= 300; s++) { const b = simulatedBerth(cls, s); expect(berthSeq(b.coach, b.berth)).toBe(s); }
    expect(berthSeq("Z1", 1)).toBeNull();
    expect(berthSeq(undefined, 1)).toBeNull();
  });
});

describe("berth preferences", () => {
  it("gives each passenger the type they asked for when it is free", () => {
    const a = book(inv(72), leg("A", "E"), 4, ["UPPER", "LOWER", "SIDE_LOWER", "MIDDLE"]);
    expect(a.map((x) => x.berthType)).toEqual(["UB", "LB", "SL", "MB"]);
    expect(new Set(a.map((x) => x.coach)).size).toBe(1);
  });
  it("offers only the types a class has, and window or aisle seats in chair cars", () => {
    expect(berthPreferencesFor("2A")).not.toContain("MIDDLE");
    expect(berthPreferencesFor("CC")).toEqual(["NO_PREF", "WINDOW", "AISLE"]);
    const a = allocatePassengers(inv(78), "CC", [30, 30], 5, { leg: leg("A", "E"), prefs: ["AISLE", "WINDOW"] });
    expect(a.map((x) => x.berthType)).toEqual(["AS", "WS"]);
  });
  it("still books when a preference can't be met", () => {
    expect(statuses(book(inv(1), leg("A", "E"), 1, ["UPPER"]))).toEqual(["CNF"]);
  });
  it("keeps a group in one coach instead of splitting it over the last berths of another", () => {
    const s = inv(144);
    for (let i = 1; i <= 70; i++) occupyBerth(s, "SL", i, leg("A", "E"));
    expect(new Set(book(s, leg("A", "E"), 4).map((x) => x.coach))).toEqual(new Set(["S2"]));
  });
});

describe("book only if", () => {
  it("refuses, and changes nothing, when the condition can't be met", () => {
    const s = inv(3);
    book(s, leg("A", "E"), 1); // berth 1, the only lower
    const before = structuredClone(s);
    expect(() => book(s, leg("A", "E"), 1, [], "ONE_LOWER")).toThrow(/lower berth/);
    expect(() => book(s, leg("A", "E"), 3, [], "CONFIRMED")).toThrow(/nothing was booked/);
    expect(s).toEqual(before);
    expect(statuses(book(s, leg("A", "E"), 2, [], "CONFIRMED"))).toEqual(["CNF", "CNF"]);
  });
  it("refuses to split a party that must be in one coach", () => {
    const s = inv(74);
    for (let i = 1; i <= 71; i++) occupyBerth(s, "SL", i, leg("A", "E"));
    expect(() => book(s, leg("A", "E"), 3, [], "SAME_COACH")).toThrow(/together/);
  });
  it("finds a lower berth for a party that asked for one", () => {
    expect(book(inv(72), leg("A", "E"), 2, ["UPPER", "NO_PREF"], "ONE_LOWER").map((x) => x.berthType)).toEqual(["UB", "LB"]);
  });
});

describe("segment-wise berths", () => {
  it("sells a berth again where the first passenger gets off, and nowhere before", () => {
    const s = inv(1);
    const [a] = book(s, leg("A", "C"));
    expect(freeOnLeg(s, leg("C", "E"))).toBe(1);
    expect(freeOnLeg(s, leg("B", "D"))).toBe(0);
    expect(availabilityOf(s, "SL", leg("C", "E"))).toEqual({ status: "AVAILABLE", count: 1 });
    expect(statuses(book(s, leg("B", "D")))).toEqual(["RAC"]);
    const [b] = book(s, leg("C", "E"));
    expect([b!.coach, b!.berth]).toEqual([a!.coach, a!.berth]);
    expect(s.booked).toBe(1);
  });
  it("sells each berth once when the switch is off, but keeps the records", () => {
    const s = inv(1, { segmentWise: false });
    book(s, leg("A", "C"));
    expect(freeOnLeg(s, leg("C", "E"))).toBe(0);
    expect(statuses(book(s, leg("C", "E")))).toEqual(["RAC"]);
    expect(s.sold).toEqual([{ s: 1, f: "A", t: "C" }]);
  });
  it("treats an unknown station and a berth without a record as the whole route", () => {
    const s = inv(2);
    book(s, leg("X", "C"));
    expect(freeOnLeg(s, leg("D", "E"))).toBe(1);
    s.booked = 2; s.nextBerthSeq = 2; // berth 2 sold before records existed
    expect(freeOnLeg(s, leg("D", "E"))).toBe(0);
  });
  it("keeps a shared berth held until its last passenger leaves", () => {
    const s = inv(1);
    const a = book(s, leg("A", "C"));
    const b = book(s, leg("C", "E"));
    releaseAllocations(s, a, leg("A", "C"));
    expect([s.booked, unheldBerths(s)]).toEqual([1, []]);
    expect(freeOnLeg(s, leg("A", "C"))).toBe(1);
    expect(freeOnLeg(s, leg("B", "D"))).toBe(0);
    releaseAllocations(s, b, leg("C", "E"));
    expect([s.booked, unheldBerths(s)]).toEqual([0, [1]]);
  });
  it("never sells berths held back by staff", () => {
    const s = inv(3, { blocked: 2 });
    expect(statuses(book(s, leg("A", "E"), 2))).toEqual(["CNF", "RAC"]);
    expect(isFreeFor(s, 2, leg("A", "E"))).toBe(true); // staff can still move someone there
  });
  it("passes a freed berth over someone whose journey it doesn't fit", () => {
    const s = inv(1);
    const a = book(s, leg("A", "C"));
    book(s, leg("C", "D"));
    const q = (id: string, l: Leg): QueueBooking => ({ id, ref: {} as never, uid: id, reference: id, status: "CONFIRMED", createdAtMs: 0, departureEpoch: 9e15, leg: l, passengers: book(s, l).map((allocation) => ({ allocation })) });
    const long = q("long", leg("A", "E"));
    const short = q("short", leg("A", "B"));
    releaseAllocations(s, a, leg("A", "C"));
    promoteQueue(s, "SL", 1, [long, short], 0);
    expect(short.passengers[0]!.allocation!.status).toBe("CNF");
    expect(long.passengers[0]!.allocation!.label).toBe("RAC 1");
    expect([s.rac, s.wl]).toEqual([1, 0]);
  });
  it("swapped passengers each keep a record of their own journey", () => {
    const s = inv(2);
    book(s, leg("A", "C"));
    book(s, leg("A", "E"));
    moveRecord(s, 1, 2, leg("A", "C"));
    moveRecord(s, 2, 1, leg("A", "E"));
    expect(freeOnLeg(s, leg("C", "E"))).toBe(1);
    expect(isFreeFor(s, 2, leg("C", "E"))).toBe(true);
    expect(isFreeFor(s, 1, leg("C", "E"))).toBe(false);
  });
});

describe("Tatkal berths moving to General", () => {
  const pair = (segmentWise: boolean) => ({ gn: inv(3, { segmentWise }), tq: inv(3, { quota: "TQ", nextBerthSeq: 3, berthLimit: 6, racLimit: 0, segmentWise }) });
  it("moves unsold berths, and sold ones too when berths are sold by segment", () => {
    for (const on of [false, true]) {
      const { gn, tq } = pair(on);
      book(tq, leg("A", "C"));
      expect(handOverToGeneral(tq, gn, "SL")).toBe(2);
      expect(gn.capacity + tq.capacity).toBe(6);
      expect(freeOnLeg(gn, leg("C", "E"))).toBe(on ? 6 : 5);
      expect(tq.handedOver ?? 0).toBe(on ? 1 : 0);
    }
  });
  it("keeps sold Tatkal berths for Tatkal passengers who are still waiting", () => {
    const { gn, tq } = pair(true);
    book(tq, leg("A", "C"), 3);
    tq.wl = 1;
    handOverToGeneral(tq, gn, "SL");
    expect([gn.capacity, tq.capacity, tq.sold!.length]).toEqual([3, 3, 3]);
  });
});

describe("random bookings, cancellations and hand-overs", () => {
  it("never puts two passengers on one berth over the same stretch", () => {
    let seed = 20261222;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
    for (let round = 0; round < 60; round++) {
      const segmentWise = round % 4 !== 0;
      const cap = 4 + rnd(12);
      const gn = inv(cap, { segmentWise, blocked: rnd(3), wlLimit: 9999 });
      const tq = inv(4, { quota: "TQ", nextBerthSeq: cap, berthLimit: cap + 4, racLimit: 0, wlLimit: 9999, segmentWise });
      const held: { a: PassengerAllocation; l: Leg; home: TrainInventoryState }[] = [];
      let closed = false;
      for (let step = 0; step < 80; step++) {
        const x = rnd(10);
        if (x < 6) {
          const from = rnd(4);
          const l = leg(STOPS[from]!, STOPS[from + 1 + rnd(4 - from)]!);
          const home = !closed && rnd(3) === 0 ? tq : gn;
          const free = freeOnLeg(home, l);
          const got = book(home, l, 1 + rnd(4), [["UPPER", "LOWER", "NO_PREF"][rnd(3)]!]);
          expect(got.filter((a) => a.status === "CNF").length).toBe(Math.min(free, got.length)); // what is shown is what is sold
          for (const a of got) if (a.status === "CNF") held.push({ a, l, home });
        } else if (x < 9 && held.length) {
          const [h] = held.splice(rnd(held.length), 1);
          vacateBerth(h!.home, h!.a as never, h!.l);
        } else if (!closed && step > 40) {
          closed = true;
          tq.wl = 0;
          handOverToGeneral(tq, gn, "SL");
          if (segmentWise) for (const h of held) h.home = gn;
        }
        for (let i = 0; i < held.length; i++)
          for (let k = i + 1; k < held.length; k++)
            if (held[i]!.a.coach === held[k]!.a.coach && held[i]!.a.berth === held[k]!.a.berth) expect(legsOverlap(gn, held[i]!.l, held[k]!.l)).toBe(false);
        expect(gn.capacity + tq.capacity).toBe(cap + 4);
        for (const s of [gn, tq]) {
          const berths = new Set((s.sold ?? []).map((e) => e.s));
          expect(s.booked).toBe(berths.size);
          expect(unheldBerths(s).length + s.booked).toBe(s.capacity);
          expect(unheldBerths(s).some((b) => berths.has(b))).toBe(false);
        }
      }
    }
  });
  it("moves whole berths between quotas without losing any", () => {
    const s = inv(3);
    occupyBerth(s, "SL", 2);
    expect([takeBerth(s, "SL")!.berth, takeBerth(s, "SL")!.berth, takeBerth(s, "SL")]).toEqual([1, 3, null]);
  });
});

describe("refund for some of the passengers", () => {
  const H = 3_600_000;
  const base = { basePaise: 300_001, discountPaise: 0, departureEpoch: 100 * H, now: 0, classCode: "SL" as const, tatkal: false };
  const q = (passengers: { age: number; status: "CNF" | "RAC" | "WL" | "CAN" | "CHILD_NO_BERTH" }[], selected: number[], extra = {}) => computeTrainRefund(DEFAULT_CANCELLATION_RULES, { ...base, passengers, selected, ...extra });
  const cnf = { age: 30, status: "CNF" as const };

  it("splits the fare exactly, with under-5s free", () => {
    expect(passengerShares(100_001, [30, 3, 40, 50])).toEqual([33_334, 0, 33_334, 33_333]);
    expect(passengerShares(100, [2])).toEqual([0]);
  });
  it("cancelling one after another refunds the same as cancelling together", () => {
    const together = q([cnf, cnf, cnf], [0, 1, 2]).refundPaise;
    const one = q([cnf, cnf, cnf], [0]).refundPaise + q([{ ...cnf, status: "CAN" }, cnf, cnf], [1]).refundPaise + q([{ ...cnf, status: "CAN" }, { ...cnf, status: "CAN" }, cnf], [2]).refundPaise;
    expect(Math.abs(together - one)).toBeLessThanOrEqual(3);
    expect(together).toBeGreaterThan(0);
  });
  it("charges waiting passengers only the clerkage even when others are confirmed", () => {
    const wl = { age: 30, status: "WL" as const };
    expect(q([cnf, wl, wl], [1]).refundPaise).toBe(100_000 - 6_000);
    expect(q([cnf, wl, wl], [0, 1]).refundPaise).toBe(q([cnf, wl, wl], [0]).refundPaise + 94_000);
  });
  it("gives nothing back on a confirmed Tatkal passenger, but refunds a waiting one", () => {
    const wl = { age: 30, status: "WL" as const };
    expect(q([cnf, wl, wl], [0], { tatkal: true }).refundPaise).toBe(0);
    expect(q([cnf, wl, wl], [0, 1], { tatkal: true }).refundPaise).toBe(94_000);
  });
  it("never refunds a passenger twice", () => {
    expect(q([{ ...cnf, status: "CAN" }, cnf, cnf], [0]).refundPaise).toBe(0);
  });
});

describe("photo ID", () => {
  it("takes the type and last 4 characters only", () => {
    expect(idProofSchema.parse({ type: "PAN", last4: " 34f " .trim() + "x" })).toEqual({ type: "PAN", last4: "34FX" });
    expect(idProofSchema.safeParse({ type: "AADHAAR", last4: "123456789012" }).success).toBe(false);
    expect(idProofSchema.safeParse({ type: "AADHAAR", last4: "12AB" }).success).toBe(false);
    expect(idProofSchema.safeParse({ type: "RATION", last4: "1234" }).success).toBe(false);
  });
  it("drops a full number sent under another name", () => {
    const r = trainBookingInputSchema.parse({ mode: "train", trainId: "t1", date: "2026-12-30", from: "SBC", to: "MYS", classCode: "SL", passengers: [{ name: "Asha Rao", age: 30, gender: "F", aadhaar: "123456789012" }], contact: { phone: "9876543210", email: "a@example.com" }, idempotencyKey: "abcdefgh-12345678", idProof: { type: "AADHAAR", last4: "9012", number: "123456789012" } });
    expect(JSON.stringify(r)).not.toContain("123456789012");
    expect(r.berthRule).toBe("NONE");
  });
});
