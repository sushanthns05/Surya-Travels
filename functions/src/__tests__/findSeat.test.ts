import { describe, expect, it } from "vitest";
import { bookedAs, bookedPosition, chanceFrom, computeTotals, computeTrainRefund, concessionsFor, DEFAULT_CANCELLATION_RULES, DEFAULT_CONCESSIONS, passengerShares, waitlistChance } from "../shared";
import { addOutcomes, outcomesOf } from "../trains/waitlistChance";
import { busCityOf } from "../trains/findSeat";

const fees = { convenienceFeeFlatRupees: 0, convenienceFeePercent: 0, gstPercentOnFee: 0 };

describe("concessions", () => {
  const rules = { DISABILITY: 50, SENIOR: 40, CHILD: 25, WOMAN: 10 };
  const party = [{ age: 65, gender: "F" }, { age: 30, gender: "F" }, { age: 30, gender: "M" }, { age: 8, gender: "M" }, { age: 3, gender: "F" }];

  it("are 0% until an admin sets them, and never apply to Tatkal", () => {
    expect(concessionsFor(party, "GN", 100_000, DEFAULT_CONCESSIONS)).toEqual([]);
    expect(concessionsFor(party, "TQ", 100_000, rules)).toEqual([]);
    expect(concessionsFor(party, "PT", 100_000, rules)).toEqual([]);
  });

  it("give each passenger only the largest one, in whole rupees, and nothing without a gender", () => {
    const list = concessionsFor(party, "GN", 33_300, rules);
    expect(list.map((c) => [c.passenger, c.kind, c.amountPaise])).toEqual([[0, "SENIOR", 13_300], [1, "WOMAN", 3_300], [3, "CHILD", 8_300]]);
    expect(concessionsFor([{ age: 30 }], "GN", 33_300, rules)).toEqual([]);
    expect(concessionsFor([{ age: 65, gender: "F" }, { age: 30, gender: "M" }], "HP", 100_000, rules).map((c) => c.kind)).toEqual(["DISABILITY", "DISABILITY"]);
  });

  it("show in the fare, add up with a coupon, and refunds follow what each passenger paid", () => {
    const people = [{ age: 65, gender: "M" }, { age: 30, gender: "M" }];
    const concessions = concessionsFor(people, "GN", 100_000, rules);
    const fare = computeTotals(200_000, fees, 16_000, "TEN", "Base fare", concessions);
    expect(fare.totalPaise).toBe(144_000);
    expect(fare.discountPaise).toBe(56_000);
    expect(fare.lines.reduce((n, l) => n + l.amountPaise, 0)).toBe(fare.totalPaise);
    expect(fare.lines.map((l) => l.label)).toEqual(["Base fare", "Senior citizen concession 40% (1 passenger)", "Discount (TEN)"]);
    expect(passengerShares(144_000, [65, 30], fare)).toEqual([54_000, 90_000]);
    expect(passengerShares(144_000, [65, 30])).toEqual([72_000, 72_000]); // tickets booked before concessions existed
    const quote = (selected: number[]) => computeTrainRefund(DEFAULT_CANCELLATION_RULES, { ...fare, departureEpoch: 100 * 3_600_000, now: 0, classCode: "2S", tatkal: false, passengers: people.map((p) => ({ age: p.age, status: "CNF" as const })), selected });
    expect(quote([0]).refundPaise).toBeLessThan(quote([1]).refundPaise);
    expect(quote([0]).refundPaise).toBeLessThanOrEqual(54_000);
  });

  it("never lose or create a paisa, whatever the amounts", () => {
    for (let n = 1; n < 400; n += 7) {
      const people = [{ age: 70, gender: "F" }, { age: 9, gender: "M" }, { age: 40, gender: "M" }, { age: 2, gender: "M" }];
      const fare = computeTotals(3 * (10_000 + n * 101), fees, n * 13, "X", "Base fare", concessionsFor(people, "GN", 10_000 + n * 101, rules));
      const net = fare.basePaise - fare.discountPaise;
      const parts = passengerShares(net, people.map((p) => p.age), fare);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(net);
      expect(parts[3]).toBe(0);
      expect(Math.min(...parts)).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("waitlist chance", () => {
  it("says nothing with too few past passengers", () => {
    expect(chanceFrom(undefined, 3)).toBeNull();
    expect(chanceFrom({ "3": [19, 0, 19] }, 3)).toBeNull();
    expect(chanceFrom({ "30": [90, 0, 90] }, 3)).toBeNull(); // other positions say nothing about this one
  });
  it("uses this train first, then the class on all trains", () => {
    expect(waitlistChance({ "3": [12, 4, 20] }, { "3": [1, 0, 500] }, 3)).toEqual({ pct: 60, sample: 20, basis: "TRAIN" });
    expect(waitlistChance({ "3": [2, 0, 4] }, { "2": [5, 0, 10], "4": [10, 0, 30] }, 3)).toEqual({ pct: 40, sample: 40, basis: "CLASS" }); // 37.5 → nearest 5
    expect(waitlistChance({ "3": [2, 0, 4] }, undefined, 3)).toBeNull();
  });
  it("counts only passengers booked on the General waiting list, by the position they booked", () => {
    expect([bookedPosition({ label: "CNF / S1 / 4 / LB", bookingLabel: "WL 7" }), bookedPosition({ label: "WL 2" }), bookedPosition({ label: "RAC 2" }), bookedPosition({ label: "TQWL 2" }), bookedPosition(null)]).toEqual([7, 2, null, null, null]);
    const b = {
      mode: "train", isDemo: false, journey: { quota: "GN" },
      passengers: [{ allocation: { status: "CNF", label: "x", bookingLabel: "WL 7" } }, { allocation: { status: "RAC", label: "RAC 1", bookingLabel: "WL 8" } }, { allocation: { status: "CAN", label: "CAN", bookingLabel: "WL 9" } }, { allocation: { status: "CNF", label: "x", bookingLabel: "x" } }],
    };
    expect(outcomesOf(b)).toEqual([{ position: 7, status: "CNF" }, { position: 8, status: "RAC" }]);
    expect(addOutcomes({ "7": [1, 0, 2] }, outcomesOf(b))).toEqual({ "7": [2, 0, 3], "8": [0, 1, 1] });
    expect(outcomesOf({ ...b, isDemo: true })).toEqual([]);
    expect(outcomesOf({ ...b, movedFrom: {} })).toEqual([]);
    expect(outcomesOf({ ...b, journey: { quota: "TQ" } })).toEqual([]);
  });
});

it("finds the bus city of a railway station", () => {
  expect(busCityOf("SBC")).toBe("bengaluru");
  expect(busCityOf("MYS")).toBe("mysuru");
  expect(busCityOf("NOPE")).toBeNull();
});

it("shows a moved ticket's berth on the train it is on now, never the old train's", () => {
  const now = { status: "CNF", label: "CNF / S1 / 2 / MB", bookingLabel: "CNF / S5 / 42 / MB" };
  expect(bookedAs(now, true)).toBe("CNF / S1 / 2 / MB");
  expect(bookedAs(now, false)).toBe("CNF / S5 / 42 / MB"); // staff changed the berth on the same train
  expect(bookedAs({ ...now, bookingLabel: "WL 5" }, true)).toBe("WL 5");
  expect(bookedAs({ ...now, status: "CAN", label: "CAN" }, true)).toBe("CNF");
  expect(bookedAs({ label: "RAC 1" }, true)).toBe("RAC 1");
  expect(bookedAs(null, true)).toBeNull();
});
