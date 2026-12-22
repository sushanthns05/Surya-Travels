import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/firebase", () => ({ db: () => ({}) }));
vi.mock("../notifications/service", () => ({ createNotification: async () => undefined }));

import { allocateInQuota, allocatePassengers, applyQuotaPlan, premiumPctOf, releaseInQuota, type PassengerAllocation, type TrainInventoryState } from "../trains/service";
import { freeOnLeg, quotaFree, unheldBerths } from "../trains/berths";
import { computeTrainRefund, DEFAULT_CANCELLATION_RULES, DEFAULT_QUOTA_SETTINGS, HELD_QUOTAS, heldTotal, isLowerBerth, mergeQuotaSettings, premiumChargePaise, premiumPct, quotaCounts, quotaPassengerError, quotaTargets, TRAIN_CLASSES, trainBookingInputSchema, busBookingInputSchema, type HeldQuota, type Quota } from "../shared";

const NOW = 1_000;
const inv = (capacity: number, held: Partial<Record<HeldQuota, number>> = {}, extra: Partial<TrainInventoryState> = {}): TrainInventoryState => ({
  booked: 0, rac: 0, wl: 0, nextBerthSeq: 0, capacity, bookingOpen: true, exists: true, quota: "GN", racLimit: 1, wlLimit: 50, releaseAt: 10_000,
  freeBerths: [], sold: [], nextQueueSeq: 0, berthLimit: capacity, stops: ["A", "B", "C", "D"], segmentWise: false, quotaHeld: quotaCounts(held), quotaSold: quotaCounts(), ...extra,
});
const leg = { from: "A", to: "D" };
const book = (s: TrainInventoryState, q: Quota, n = 1, prefs?: string[]) => allocateInQuota(s, "SL", q, Array.from({ length: n }, () => 65), 5, { leg, prefs });
const allOn = mergeQuotaSettings({ quotas: Object.fromEntries(HELD_QUOTAS.map((q) => [q, { enabled: true }])) });

describe("quota rules", () => {
  it("are all off by default, so nothing changes until an admin switches one on", () => {
    for (const c of TRAIN_CLASSES) expect(heldTotal(quotaTargets(DEFAULT_QUOTA_SETTINGS, c, 300, true))).toBe(0);
  });
  it("never keep more than half of a class, and skip Premium Tatkal where Tatkal isn't offered", () => {
    for (const c of TRAIN_CLASSES) for (const cap of [0, 1, 7, 40, 324]) expect(heldTotal(quotaTargets(allOn, c, cap, true))).toBeLessThanOrEqual(cap / 2);
    expect(quotaTargets(allOn, "SL", 324, false).PT).toBe(0);
    expect(quotaTargets(allOn, "CC", 300, true).SS).toBe(0);
  });
  it("check who may use them", () => {
    const p = (age: number, gender: string) => ({ age, gender });
    expect(quotaPassengerError("LD", [p(30, "F"), p(8, "M")], 4)).toBeNull();
    expect(quotaPassengerError("LD", [p(30, "F"), p(12, "M")], 4)).toContain("women");
    expect(quotaPassengerError("SS", [p(60, "M")], 2)).toBeNull();
    expect(quotaPassengerError("SS", [p(70, "M"), p(59, "F")], 2)).toContain("60");
    expect(quotaPassengerError("HP", [p(30, "M"), p(30, "M"), p(30, "M")], 2)).toContain("At most 2");
    expect(quotaPassengerError("GN", [p(30, "M")], 1)).toBeNull();
  });
  it("are accepted for trains only", () => {
    expect(trainBookingInputSchema.shape.quota.parse("LD")).toBe("LD");
    expect(trainBookingInputSchema.shape.quota.parse(undefined)).toBe("GN");
    expect(busBookingInputSchema.shape.quota.safeParse("LD").success).toBe(false);
  });
});

describe("Premium Tatkal", () => {
  const rules = { startPct: 30, maxPct: 100 };
  it("costs more as berths sell and stays within the admin's limit", () => {
    let last = 0;
    for (let sold = 0; sold <= 25; sold++) { const p = premiumPct(rules, sold, 20); expect(p).toBeGreaterThanOrEqual(Math.max(30, last)); expect(p).toBeLessThanOrEqual(100); last = p; }
    expect(premiumPct(rules, 0, 0)).toBe(30);
    expect(premiumChargePaise(48_900, 30)).toBe(14_700);
  });
  it("follows the berths sold on the run, and comes down again when they are given back", () => {
    const s = inv(40, { PT: 10 });
    expect(premiumPctOf(s)).toBe(30);
    const a = book(s, "PT", 4);
    expect(premiumPctOf(s)).toBe(58);
    releaseInQuota(s, "PT", a, leg, NOW);
    expect(premiumPctOf(s)).toBe(30);
  });
  it("gives no refund once confirmed", () => {
    const r = computeTrainRefund(DEFAULT_CANCELLATION_RULES, { basePaise: 100_000, discountPaise: 0, departureEpoch: 90 * 86_400_000, now: 0, classCode: "SL", tatkal: true, passengers: [{ age: 30, status: "CNF" }], selected: [0] });
    expect(r).toMatchObject({ allowed: true, refundPaise: 0 });
    expect(r.reason).toContain("Premium Tatkal");
  });
});

describe("berths kept for a quota", () => {
  it("are not sold to General, and General's waiting list starts while they are still free", () => {
    const s = inv(6, { LD: 2 });
    expect(freeOnLeg(s, leg)).toBe(4);
    expect(book(s, "GN", 5).map((x) => x.status)).toEqual(["CNF", "CNF", "CNF", "CNF", "RAC"]);
    expect(book(s, "LD", 2).map((x) => x.status)).toEqual(["CNF", "CNF"]);
    expect(s).toMatchObject({ booked: 6, quotaHeld: { LD: 0 }, quotaSold: { LD: 2 } });
  });
  it("sell confirmed berths only, and only the quota's own", () => {
    const s = inv(20, { LD: 1, SS: 2 });
    expect(() => book(s, "LD", 2)).toThrow(/Only 1 Ladies berth is left/);
    book(s, "LD");
    expect(() => book(s, "LD")).toThrow(/quota is full/);
    expect(s.quotaHeld!.SS).toBe(2);
  });
  it("go back to the quota on cancellation, and to General once Tatkal has closed", () => {
    const s = inv(6, { LD: 2 });
    const a = allocateInQuota(s, "SL", "LD", [30, 3], 5, { leg });
    expect(s.quotaSold!.LD).toBe(1);
    // The setting is off here, as if an admin had switched the quota off since: the berth goes to General.
    releaseInQuota(s, "LD", a, leg, NOW);
    expect(s).toMatchObject({ booked: 0, quotaHeld: { LD: 1 }, quotaSold: { LD: 0 } });
    expect(freeOnLeg(s, leg)).toBe(5);
  });
  it("keep lower berths for senior citizens", () => {
    const s = inv(16, { SS: 3 });
    const lowers = unheldBerths(s).length;
    const general = allocatePassengers(s, "SL", Array.from({ length: 6 }, () => 30), 5, { leg, prefs: Array(6).fill("LOWER") });
    expect(general.filter((x) => isLowerBerth(x.berthType)).length).toBeLessThanOrEqual(3);
    allocatePassengers(s, "SL", Array.from({ length: 6 }, () => 30), 5, { leg, prefs: Array(6).fill("LOWER") });
    const seniors = [...book(s, "SS", 2), ...book(s, "SS", 1)];
    expect(seniors.every((x) => isLowerBerth(x.berthType))).toBe(true);
    expect(lowers).toBe(16);
  });
  it("change only by free berths when an admin saves the quotas", () => {
    const s = inv(10);
    book(s, "GN", 7);
    expect(applyQuotaPlan(s, quotaCounts({ LD: 2, PT: 5 }))).toEqual({ changed: true, freed: false });
    expect(s.quotaHeld).toMatchObject({ LD: 2, PT: 1 });
    expect(freeOnLeg(s, leg)).toBe(0);
    book(s, "LD", 2);
    expect(applyQuotaPlan(s, quotaCounts({ LD: 2 }))).toEqual({ changed: true, freed: true });
    expect(s.quotaHeld).toMatchObject({ LD: 0, PT: 0 });
    // Nobody waiting loses out: with a queue, a quota gets no more berths.
    const full = inv(4);
    book(full, "GN", 5);
    expect(applyQuotaPlan(full, quotaCounts({ LD: 2 })).changed).toBe(false);
  });
});

describe("random bookings and cancellations", () => {
  it("never give one berth to two passengers or sell more than the class has", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (const segmentWise of [false, true]) {
      for (let round = 0; round < 30; round++) {
        const cap = 12 + rnd(30);
        const s = inv(cap, {}, { segmentWise });
        applyQuotaPlan(s, quotaCounts({ HP: rnd(3), SS: rnd(4), LD: rnd(4), EQ: rnd(2), PT: rnd(5) }));
        const live: { q: Quota; a: PassengerAllocation[]; l: typeof leg }[] = [];
        for (let i = 0; i < 80; i++) {
          if (rnd(3) && live.length < 200) {
            const q = (["GN", "GN", ...HELD_QUOTAS] as Quota[])[rnd(8)]!;
            const from = rnd(3);
            const l = { from: "ABCD"[from]!, to: "ABCD"[from + 1 + rnd(3 - from)]! };
            const copy = structuredClone(s);
            try { live.push({ q, a: allocateInQuota(s, "SL", q, Array.from({ length: 1 + rnd(3) }, () => 65), 5, { leg: l }), l }); } catch { Object.assign(s, copy); }
          } else if (live.length) {
            const [x] = live.splice(rnd(live.length), 1);
            releaseInQuota(s, x!.q, x!.a, x!.l, NOW);
          }
          const seats = live.flatMap((x) => x.a.filter((p) => p.status === "CNF").map((p) => ({ k: `${p.coach}/${p.berth}`, a: "ABCD".indexOf(x.l.from), b: "ABCD".indexOf(x.l.to) })));
          for (const [n, x] of seats.entries()) for (const y of seats.slice(n + 1)) if (x.k === y.k) expect(segmentWise && (x.b <= y.a || y.b <= x.a)).toBe(true);
          expect(new Set(seats.map((x) => x.k)).size).toBe(s.booked);
          expect(s.booked + heldTotal(s.quotaHeld)).toBeLessThanOrEqual(cap);
          for (const q of HELD_QUOTAS) { expect(quotaFree(s, q)).toBeGreaterThanOrEqual(0); expect(s.quotaSold![q]).toBe(live.filter((x) => x.q === q).reduce((t, x) => t + x.a.length, 0)); }
        }
      }
    }
  });
});
