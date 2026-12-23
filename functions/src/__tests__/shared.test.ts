import { describe, expect, it } from "vitest";
import {
  addDays,
  buildRunStops,
  computeRefund,
  computeRunState,
  stopEpochs,
  computeTotals,
  dayOfWeek,
  DEFAULT_CANCELLATION_RULES,
  DEFAULT_FEE_SETTINGS,
  evaluateCoupon,
  getStation,
  runsOn,
  isTatkalClass,
  tatkalChargePaise,
  tatkalOpensAt,
  getLayout,
  istToEpoch,
  listLayouts,
  normalizeIndianPhone,
  passengerSchema,
  registerSchema,
  searchStations,
  todayIST,
  trainSegmentFarePaise,
  type Coupon,
} from "../shared";
import { buildDemoBuses, buildDemoTrains } from "../catalog/demoCatalog";
import { LINK_HUBS } from "../catalog/cityLinks";
import { allocatePassengers, availabilityOf, simulatedBaseline, racQuota } from "../trains/service";
import { verifyHmac } from "../payments/service";
import { createHmac } from "node:crypto";

describe("time helpers (IST)", () => {
  it("converts IST to epoch", () => {
    expect(new Date(istToEpoch("2026-12-19", "05:30")).toISOString()).toBe("2026-12-19T00:00:00.000Z");
    expect(new Date(istToEpoch("2026-12-19", "00:10", 1)).toISOString()).toBe("2026-12-19T18:40:00.000Z");
  });
  it("computes today in IST across midnight UTC", () => {
    expect(todayIST(Date.parse("2026-12-18T19:00:00Z"))).toBe("2026-12-19");
  });
  it("adds days and weekdays", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(dayOfWeek("2026-12-19")).toBe(6);
  });
});

describe("validation", () => {
  it("normalises Indian phone numbers", () => {
    expect(normalizeIndianPhone("+91 98450 12345")).toBe("9845012345");
    expect(normalizeIndianPhone("09845012345")).toBe("9845012345");
  });
  it("rejects invalid passengers", () => {
    expect(passengerSchema.safeParse({ name: "A", age: 0, gender: "X" }).success).toBe(false);
    expect(passengerSchema.safeParse({ name: "Asha Rao", age: 34, gender: "F" }).success).toBe(true);
  });
  it("requires matching strong passwords on registration", () => {
    const base = { fullName: "Ravi Kumar", email: "ravi@example.com", phone: "9876543210" };
    expect(registerSchema.safeParse({ ...base, password: "abcdefgh1", confirmPassword: "abcdefgh2" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "short1", confirmPassword: "short1" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...base, password: "abcdefgh1", confirmPassword: "abcdefgh1" }).success).toBe(true);
  });
  it("searches stations by city and code", () => {
    expect(searchStations("bengaluru").map((s) => s.code)).toContain("SBC");
    expect(searchStations("mys")[0].code).toBe("MYS");
  });
});

describe("demo train catalogue", () => {
  const trains = buildDemoTrains();
  it("gives every train a unique Surya name and number", () => {
    expect(new Set(trains.map((t) => t.name)).size).toBe(trains.length / 2);
    expect(new Set(trains.map((t) => t.number)).size).toBe(trains.length);
    expect(trains.every((t) => t.name.startsWith("Surya "))).toBe(true);
  });
  it("connects every pair of major cities with at least 5 direct trains each way", () => {
    const city = (code: string) => getStation(code)!.city;
    const direct = new Map<string, number>();
    for (const t of trains) {
      const cities = [...new Set(t.stops.map((s) => city(s.code)))];
      for (let i = 0; i < cities.length; i++) for (let j = i + 1; j < cities.length; j++) direct.set(`${cities[i]}>${cities[j]}`, (direct.get(`${cities[i]}>${cities[j]}`) ?? 0) + 1);
    }
    const hubs = [...new Set(LINK_HUBS.filter((h) => getStation(h)).map(city))];
    const missing: string[] = [];
    for (const a of hubs) for (const b of hubs) if (a !== b && (direct.get(`${a}>${b}`) ?? 0) < 5) missing.push(`${a}>${b}`);
    expect(missing).toEqual([]);
    expect(direct.get("Bengaluru>Tirupati")).toBeGreaterThanOrEqual(5);
  });

  it("offers at least 5 trains on every corridor (10 on busy ones), both directions", () => {
    const pairs = new Map<string, number>();
    for (const t of trains) {
      if (t.routeId?.startsWith("st-route-local-")) continue; // one Local each way a day on the substation lines
      const k = `${t.stops[0].code}-${t.stops[t.stops.length - 1].code}`;
      pairs.set(k, (pairs.get(k) ?? 0) + 1);
    }
    // dedicated single-train services
    const direct = new Set(["SBC-MRDW", "MRDW-SBC", "SMVB-KAWR", "KAWR-SMVB", "SMVB-HNA", "HNA-SMVB", "SMVB-MRDW", "MRDW-SMVB", "KGI-KAWR", "KAWR-KGI",
      // 4 a day each way from Kengeri to Mysuru, 2 to each Mangaluru station
      "KGI-MYS", "MYS-KGI", "SBC-MAJN", "MAJN-SBC", "SBC-MAQ", "MAQ-SBC",]);
    for (const [k, n] of pairs) if (!direct.has(k)) expect(n).toBeGreaterThanOrEqual(5);
    expect(pairs.get("SBC-MRDW")).toBe(1);
    expect(pairs.get("SBC-KAWR")).toBe(21); // 10 via the coast corridor + 1 direct + 5 via Subrahmanya Road + 5 via Kengeri–Mysuru
    const karwar = trains.filter((t) => t.stops[0].code === "SBC" && t.stops[t.stops.length - 1].code === "KAWR");
    const viaMysuru = karwar.filter((t) => t.stationCodes.includes("KGI"));
    expect(viaMysuru).toHaveLength(5);
    for (const t of viaMysuru) for (const c of ["KGI", "MYA", "MYS", "HAS", "SBHR", "UD", "KUDA", "BYNR", "GOK"]) expect(t.stationCodes).toContain(c);
    for (const t of karwar.filter((x) => !viaMysuru.includes(x))) for (const c of ["KNGL", "CNPT", "GOK"]) expect(t.stationCodes).toContain(c);
    expect(karwar.filter((t) => t.stationCodes.includes("SBHR") && !t.stationCodes.includes("KGI"))).toHaveLength(5);
    expect(pairs.get("SBC-MYS")).toBeGreaterThanOrEqual(10);
    // SMVT coastal trains via Mysuru: one each to Karwar, Honnavar and Murdeshwar, with returns.
    const smvt = ["SMVB", "BNC", "SBC", "KGI", "RMGM", "CPT", "MYA", "MYS", "KRNR", "HLN", "HAS", "SKLR", "SBHR", "PUT", "BANT", "MAJN", "MAQ", "SL", "MULK", "UD", "BKJ", "KUDA", "BYNR", "BTJL", "MRDW", "HNA", "KT", "GOK", "ANKL", "KAWR"];
    for (const [end, n] of [["KAWR", 30], ["HNA", 26], ["MRDW", 25]] as const) {
      expect(pairs.get(`SMVB-${end}`)).toBe(1);
      expect(pairs.get(`${end}-SMVB`)).toBe(1);
      const out = trains.find((t) => t.stops[0].code === "SMVB" && t.stops[t.stops.length - 1].code === end)!;
      expect(out.stationCodes).toEqual(smvt.slice(0, n));
    }
    expect(pairs.get("CSMT-PUNE")).toBeGreaterThanOrEqual(10);
  });
  it("has unique station codes and covers coastal Karnataka", () => {
    const codes = searchStations("", 10000).map((x) => x.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const q of ["Kundapura", "Byndoor", "Bhatkal", "Karwar", "Udupi"]) expect(searchStations(q)[0]?.city).toBe(q === "Byndoor" ? "Byndoor" : q);
  });
  it("only uses known stations", () => {
    for (const t of trains) for (const s of t.stops) expect(getStation(s.code), s.code).toBeDefined();
  });
});

describe("fares and fees", () => {
  const train = buildDemoTrains().find((t) => t.number === "90201")!;
  it("pro-rates segment fares with a minimum and reservation charge", () => {
    const full = trainSegmentFarePaise(train, "3A", "SBC", "MAS");
    const part = trainSegmentFarePaise(train, "3A", "SBC", "KPD");
    expect(full).toBeGreaterThan(part);
    expect(part).toBeGreaterThan(0);
    expect(() => trainSegmentFarePaise(train, "3A", "MAS", "SBC")).toThrow();
  });
  it("computes totals with fee and GST in paise", () => {
    const t = computeTotals(100000, DEFAULT_FEE_SETTINGS, 10000, "X");
    expect(t.convenienceFeePaise).toBe(2000);
    expect(t.taxPaise).toBe(360);
    expect(t.totalPaise).toBe(100000 - 10000 + 2000 + 360);
  });
});

describe("coupons", () => {
  const today = todayIST();
  const coupon: Coupon = { code: "SAVE10", description: "", type: "PERCENT", value: 10, maxDiscountRupees: 100, minAmountRupees: 200, modes: ["bus"], validFrom: today, validTo: addDays(today, 5), usageLimit: 2, perUserLimit: 1, usedCount: 0, active: true };
  it("applies percent with cap", () => {
    expect(evaluateCoupon(coupon, { mode: "bus", basePaise: 500000, userRedemptions: 0 }).discountPaise).toBe(10000);
  });
  it("enforces mode, min amount, usage limit and per-user limit", () => {
    expect(evaluateCoupon(coupon, { mode: "train", basePaise: 50000, userRedemptions: 0 }).ok).toBe(false);
    expect(evaluateCoupon(coupon, { mode: "bus", basePaise: 10000, userRedemptions: 0 }).ok).toBe(false);
    expect(evaluateCoupon({ ...coupon, usedCount: 2 }, { mode: "bus", basePaise: 50000, userRedemptions: 0 }).ok).toBe(false);
    expect(evaluateCoupon(coupon, { mode: "bus", basePaise: 50000, userRedemptions: 1 }).ok).toBe(false);
    expect(evaluateCoupon({ ...coupon, validTo: addDays(today, -1) }, { mode: "bus", basePaise: 50000, userRedemptions: 0 }).ok).toBe(false);
  });
});

describe("refund rules", () => {
  const now = Date.now();
  it("uses slabs by hours before departure", () => {
    const r = computeRefund(DEFAULT_CANCELLATION_RULES, { mode: "bus", basePaise: 100000, discountPaise: 0, departureEpoch: now + 30 * 3600e3, now });
    expect(r.refundPercent).toBe(90);
    expect(r.refundPaise).toBe(90000);
    const late = computeRefund(DEFAULT_CANCELLATION_RULES, { mode: "bus", basePaise: 100000, discountPaise: 0, departureEpoch: now + 2 * 3600e3, now });
    expect(late.refundPaise).toBe(0);
  });
  it("refuses after departure and applies train flat charges", () => {
    expect(computeRefund(DEFAULT_CANCELLATION_RULES, { mode: "bus", basePaise: 1, discountPaise: 0, departureEpoch: now - 1, now }).allowed).toBe(false);
    const t = computeRefund(DEFAULT_CANCELLATION_RULES, { mode: "train", basePaise: 200000, discountPaise: 0, departureEpoch: now + 72 * 3600e3, now, classCode: "SL", chargeablePassengers: 2 });
    expect(t.refundPaise).toBe(180000 - 24000);
  });
});

describe("Surya catalogue and layouts", () => {
  it("every Surya train is a live (non-demo) service and well-formed", () => {
    for (const t of buildDemoTrains("2026-12-20")) {
      expect(t.isDemo).toBe(false);
      expect(t.provider).toBe("surya");
      // Featured trains are in service already and carry their own 6-digit numbers.
      // Trains added in the 22 Dec 2026 timetable change start on that date.
      const added = t.number.startsWith("96") || t.routeId === "st-route-train-kengeri-karwar";
      // The OneTime Superfast and the Kengeri – Mysuru and Bengaluru – Mangaluru trains start on 24 Dec 2026.
      const newest = t.number.startsWith("14200") || /^st-route-train-(kengeri-mysuru|bengaluru-ma)/.test(t.routeId ?? "");
      expect(t.serviceStartDate).toBe(newest ? "2026-12-24" : t.featured ? null : added ? "2026-12-22" : "2026-12-20");
      expect(t.number).toMatch(t.featured ? /^\d{6}$/ : /^[6789]\d{4}$/);
      expect(t.stops[0].departure).not.toBeNull();
      expect(t.stops[t.stops.length - 1].arrival).not.toBeNull();
      for (let i = 1; i < t.stops.length; i++) expect(t.stops[i].distanceKm).toBeGreaterThan(t.stops[i - 1].distanceKm);
    }
  });
  it("every Surya bus has a valid layout and fares for its seats", () => {
    const buses = buildDemoBuses("2026-12-20");
    const perRoute = new Map<string, number>();
    for (const b of buses) perRoute.set(`${b.fromCityId}-${b.toCityId}`, (perRoute.get(`${b.fromCityId}-${b.toCityId}`) ?? 0) + 1);
    for (const n of perRoute.values()) expect(n).toBeGreaterThanOrEqual(5);
    expect(perRoute.get("bengaluru-mysuru")).toBeGreaterThanOrEqual(10);
    for (const b of buses) {
      expect(b.isDemo).toBe(false);
      expect(b.operatorName.startsWith("Surya Travels")).toBe(true);
      const l = getLayout(b.layoutKey)!;
      expect(l).toBeTruthy();
      for (const s of l.seats) expect(b.fares[s.category] ?? b.fares.seater ?? b.fares.sleeper ?? b.fares.upper).toBeGreaterThan(0);
      for (const seat of b.ladiesSeats) expect(l.seats.some((s) => s.id === seat)).toBe(true);
    }
  });
  it("layout seat ids are unique", () => {
    for (const l of listLayouts()) expect(new Set(l.seats.map((s) => s.id)).size).toBe(l.seats.length);
  });
});

describe("train allocation (simulated)", () => {
  it("allocates CNF then RAC then WL and frees children", () => {
    const inv = { booked: 9, rac: 0, wl: 0, nextBerthSeq: 9, capacity: 10, bookingOpen: true, exists: true };
    const a = allocatePassengers(inv, "SL", [30, 3, 40, 50], 5);
    expect(a.map((x) => x.status)).toEqual(["CNF", "CHILD_NO_BERTH", "RAC", "RAC"]);
    expect(availabilityOf(inv, "SL").status).toBe(racQuota("SL", 10) > 2 ? "RAC" : "WAITLIST");
  });
  it("baseline is deterministic", () => {
    expect(simulatedBaseline("t", "2026-12-20", "3A", 100)).toEqual(simulatedBaseline("t", "2026-12-20", "3A", 100));
  });
});

describe("payment signature", () => {
  it("verifies HMAC-SHA256 in constant time", () => {
    const sig = createHmac("sha256", "secret").update("order_1|pay_1").digest("hex");
    expect(verifyHmac("order_1|pay_1", sig, "secret")).toBe(true);
    expect(verifyHmac("order_1|pay_2", sig, "secret")).toBe(false);
    expect(verifyHmac("order_1|pay_1", "short", "secret")).toBe(false);
  });
});

describe("demo catalogue integrity", () => {
  it("has unique bus, train and route ids", async () => {
    const { buildDemoBuses, buildDemoTrains, buildDemoRoutes } = await import("../catalog/demoCatalog");
    for (const list of [buildDemoBuses(), buildDemoTrains(), buildDemoRoutes()] as { id: string }[][]) {
      const ids = list.map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

describe("tatkal rules", () => {
  it("opens one day before at 10:00 (AC) / 11:00 (non-AC) IST", () => {
    expect(tatkalOpensAt("2027-01-10", "3A")).toBe(istToEpoch("2027-01-09", "10:00"));
    expect(tatkalOpensAt("2027-01-10", "SL")).toBe(istToEpoch("2027-01-09", "11:00"));
  });
  it("charges a flat ₹75 Tatkal fee whatever the fare", () => {
    expect(tatkalChargePaise("SL", 20000)).toBe(7500);
    expect(tatkalChargePaise("3A", 120000)).toBe(7500);
    expect(tatkalChargePaise("1A", 500000)).toBe(0);
    expect(isTatkalClass("1A")).toBe(false);
  });
  it("gives no refund for confirmed Tatkal tickets", () => {
    const now = Date.now();
    const q = computeRefund(DEFAULT_CANCELLATION_RULES, { mode: "train", basePaise: 100000, discountPaise: 0, departureEpoch: now + 72 * 3600000, now, classCode: "3A", chargeablePassengers: 1, tatkalConfirmed: true });
    expect(q.refundPaise).toBe(0);
    expect(q.allowed).toBe(true);
  });
});

describe("live running status", () => {
  const train = buildDemoTrains().find((t) => t.number === "90201")!; // overnight SBC → MAS
  const named = train.stops.map((s) => ({ ...s, name: s.code, city: "" }));
  const run = buildRunStops("2027-01-10", named);
  it("is not started before departure and completed after arrival", () => {
    expect(computeRunState(run, run[0].schDep! - 60000).phase).toBe("NOT_STARTED");
    expect(computeRunState(run, run[run.length - 1].schArr! + 1).phase).toBe("COMPLETED");
  });
  it("interpolates position between stations", () => {
    const mid = (run[0].schDep! + run[1].schArr!) / 2;
    const st = computeRunState(run, mid);
    expect(st.phase).toBe("BETWEEN");
    expect(st.lastIndex).toBe(0);
    expect(st.kmCovered).toBe(Math.round(run[1].distanceKm / 2));
    expect(st.stopStates[0]).toBe("DEPARTED");
    expect(st.stopStates[1]).toBe("UPCOMING");
  });
  it("reports a halt at an intermediate station", () => {
    const st = computeRunState(run, run[1].schArr! + 30000);
    expect(st.phase).toBe("AT_STATION");
    expect(st.lastIndex).toBe(1);
  });
  it("carries the arrival into the next day for overnight runs", () => {
    expect(run[run.length - 1].day).toBe(2);
    expect(run[run.length - 1].schArr!).toBeGreaterThan(run[0].schDep!);
  });
  it("shifts expected times from the reporting station onwards", () => {
    const delayed = buildRunStops("2027-01-10", named, 40, 2);
    expect(delayed[1].expArr).toBe(run[1].schArr);
    expect(delayed[2].expArr! - run[2].schArr!).toBe(40 * 60000);
    expect(delayed[delayed.length - 1].expArr! - run[run.length - 1].schArr!).toBe(40 * 60000);
  });
  it("handles a halt that crosses midnight", () => {
    const e = stopEpochs("2027-01-10", { code: "X", arrival: "23:58", departure: "00:03", dayOffset: 0, distanceKm: 10 });
    expect(e.dep! - e.arr!).toBe(5 * 60000);
  });
});

describe("running-status run selection", () => {
  it("prefers the run currently on the move over one that has finished", async () => {
    const { pickStartDate } = await import("../trains/tracking");
    const train = buildDemoTrains().find((t) => t.number === "91001")!; // NZM 20:15 → SBC, ~39 h
    const now = istToEpoch("2027-01-10", "13:30");
    expect(pickStartDate(train, now)).toBe("2027-01-09");
    expect(pickStartDate(train, istToEpoch("2027-01-10", "20:30"))).toBe("2027-01-09");
    const short = buildDemoTrains().find((t) => t.number === "90117")!; // 08:50 → 10:20
    expect(pickStartDate(short, istToEpoch("2027-01-10", "13:30"))).toBe("2027-01-11");
  });
});

describe("service start date", () => {
  it("does not run before the first day of service", () => {
    const t = buildDemoTrains("2026-12-20")[0];
    expect(runsOn(t, "2026-12-19")).toBe(false);
    expect(runsOn(t, "2026-12-20")).toBe(true);
    expect(runsOn({ ...t, serviceStartDate: null }, "2026-12-19")).toBe(true);
  });
});

describe("bus live status", () => {
  it("tracks a bus across boarding and dropping points with delays", async () => {
    const { buildBusRunStops } = await import("../buses/tracking");
    const bus = buildDemoBuses().find((b) => b.fromCityId === "bengaluru" && b.toCityId === "mysuru")!;
    const run = buildBusRunStops(bus, "2027-01-10");
    expect(run.length).toBe(bus.boardingPoints.length + (bus.via?.length ?? 0) + bus.droppingPoints.length);
    expect(computeRunState(run, run[0].schDep! - 1000).phase).toBe("NOT_STARTED");
    const mid = (run[bus.boardingPoints.length - 1].schDep! + run[bus.boardingPoints.length].schArr!) / 2;
    expect(computeRunState(run, mid).phase).toBe("BETWEEN");
    const late = buildBusRunStops(bus, "2027-01-10", 25, bus.droppingPoints[0].id);
    expect(late[late.length - 1].expArr! - run[run.length - 1].schArr!).toBe(25 * 60000);
    expect(late[0].expDep).toBe(run[0].schDep);
  });
});

describe("admin-added stations", () => {
  it("registers custom stations for lookup and search, without overriding built-in ones", async () => {
    const { setCustomStations, getStation, searchStations, isBuiltInStation, STATIONS } = await import("../shared");
    const before = STATIONS.length;
    setCustomStations([
      { code: "ZZTS", name: "Zedtest Halt", city: "Zedtest", state: "Karnataka", lat: 14.1, lng: 75.1 },
      { code: "SBC", name: "Fake Bengaluru", city: "Nowhere", state: "Nowhere", lat: 10, lng: 77 },
    ]);
    expect(getStation("zzts")?.name).toBe("Zedtest Halt");
    expect(getStation("ZZTS")?.custom).toBe(true);
    expect(searchStations("zedtest", 5).map((s) => s.code)).toContain("ZZTS");
    expect(getStation("SBC")?.name).toBe("KSR Bengaluru City Jn");
    expect(isBuiltInStation("SBC")).toBe(true);
    expect(isBuiltInStation("ZZTS")).toBe(false);
    expect(STATIONS.length).toBe(before + 1);
    setCustomStations([]);
    expect(getStation("ZZTS")).toBeUndefined();
    expect(STATIONS.length).toBe(before);
  });
});

describe("Tatkal charge, Smart Fare and Surya running times", () => {
  it("charges a flat ₹75 Tatkal fee in every Tatkal class and none in 1A", async () => {
    const { tatkalChargePaise } = await import("../shared");
    for (const cls of ["2A", "3A", "3E", "SL", "CC", "EC", "2S"] as const) expect(tatkalChargePaise(cls, 123456)).toBe(7500);
    expect(tatkalChargePaise("1A", 500000)).toBe(0);
  });

  it("raises fares as departure gets closer, on weekends and over long distances, within the cap", async () => {
    const { smartFare, istToEpoch } = await import("../shared");
    const now = istToEpoch("2026-12-21", "09:00"); // Monday
    const far = smartFare(100000, { km: 100, departureDate: "2027-02-10", now }); // Wednesday, 51 days ahead
    expect(far).toEqual({ farePaise: 100000, pct: 0, reasons: [] });
    const week = smartFare(100000, { km: 100, departureDate: "2026-12-30", now }); // Wednesday, 9 days
    expect(week.pct).toBe(10);
    expect(week.farePaise).toBe(110000);
    const tomorrow = smartFare(100000, { km: 100, departureDate: "2026-12-22", now });
    expect(tomorrow.pct).toBe(20);
    const weekendLong = smartFare(100000, { km: 1200, departureDate: "2026-12-26", now }); // Saturday, 5 days
    expect(weekendLong.pct).toBe(15 + 5 + 10);
    expect(weekendLong.reasons).toHaveLength(3);
    const today = smartFare(100000, { km: 1200, departureDate: "2026-12-25", now: istToEpoch("2026-12-25", "06:00") }); // Friday
    expect(today.pct).toBe(40); // 25 + 5 + 10 = 40, at the cap
    const off = smartFare(100000, { km: 1200, departureDate: "2026-12-22", now }, { enabled: false, advance: [], weekendPct: 0, distance: [], maxPct: 0 });
    expect(off.pct).toBe(0);
  });

  it("runs Surya trains at 75% of conventional time with 2-minute halts except at major stations", async () => {
    const { MAJOR_STATIONS, timeToMinutes } = await import("../shared").then(async (s) => ({ ...s, ...(await import("../catalog/demoCatalog")) }));
    const trains = buildDemoTrains("2026-12-20");
    const t = trains.find((x) => x.number === "90101")!; // Bengaluru – Mysuru, pace 1.0: conventional 150 min with its 9 stops
    const dep = timeToMinutes(t.stops[0]!.departure!);
    const arr = timeToMinutes(t.stops.at(-1)!.arrival!) + t.stops.at(-1)!.dayOffset * 1440;
    expect(arr - dep).toBe(115); // 150 × 0.75, to the next 5 minutes
    for (const tr of trains) {
      for (let i = 1; i < tr.stops.length - 1; i++) {
        const s = tr.stops[i]!;
        const halt = (timeToMinutes(s.departure!) - timeToMinutes(s.arrival!) + 1440) % 1440;
        expect(halt).toBe(MAJOR_STATIONS.has(s.code) ? 5 : 2);
        const prev = tr.stops[i - 1]!;
        const prevDep = timeToMinutes(prev.departure!) + prev.dayOffset * 1440;
        expect(timeToMinutes(s.arrival!) + s.dayOffset * 1440).toBeGreaterThan(prevDep);
      }
    }
  });

  it("prices Surya trains 20% below normal-train fares", async () => {
    const { SURYA_FARE_FACTOR } = await import("../catalog/demoCatalog");
    expect(SURYA_FARE_FACTOR).toBe(0.8);
    const t = buildDemoTrains("2026-12-20").find((x) => x.number === "90101")!; // 138 km, CC: normal max(350, 1.5 × 138) = ₹350
    expect(t.classes.CC!.fareRupees).toBe(280);
  });
});

describe("timetable speed profile", () => {
  it("speeds up, cruises, slows down, and arrives exactly on time", async () => {
    const { sectionMotion } = await import("../shared");
    const T = 25 * 60_000;
    const start = sectionMotion(38, T, 0);
    expect(start).toMatchObject({ km: 0, speedKmh: 0, phase: "ACCELERATING" });
    expect(sectionMotion(38, T, 30_000).speedKmh).toBeLessThan(sectionMotion(38, T, 10 * 60_000).speedKmh);
    expect(sectionMotion(38, T, 10 * 60_000).phase).toBe("CRUISING");
    expect(sectionMotion(38, T, T - 60_000).phase).toBe("BRAKING");
    const end = sectionMotion(38, T, T);
    expect(end.km).toBeCloseTo(38, 6);
    expect(end.speedKmh).toBe(0);
    // Distance only ever grows, and the speed varies during the cruise.
    let prev = -1;
    const speeds = new Set<number>();
    for (let ms = 0; ms <= T; ms += 15_000) {
      const m = sectionMotion(38, T, ms);
      expect(m.km).toBeGreaterThanOrEqual(prev);
      prev = m.km;
      if (m.phase === "CRUISING") speeds.add(m.speedKmh);
    }
    expect(speeds.size).toBeGreaterThan(3);
    // A real ghat section (e.g. Sakleshpur – Subrahmanya Road) stays slow.
    const ghat = sectionMotion(110, 180 * 60_000, 90 * 60_000, false, true);
    expect(ghat.ghat).toBe(true);
    expect(ghat.speedKmh).toBeLessThan(50);
    expect(sectionMotion(110, 180 * 60_000, 180 * 60_000).km).toBeCloseTo(110, 6);
  });
});
