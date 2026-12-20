import { describe, expect, it } from "vitest";
import { isGhatSection, sectionMotion } from "../shared";

describe("ghat sections", () => {
  it("only real ghat sections count, in either direction", () => {
    expect(isGhatSection("SKLR", "SBHR")).toBe(true);
    expect(isGhatSection("SBHR", "SKLR")).toBe(true);
    expect(isGhatSection("SKLR", "DNGL")).toBe(true);
    expect(isGhatSection("KJT", "LNL")).toBe(true);
    // Channarayapatna – Hassan and Hassan – Sakleshpur are on the plateau, not a ghat.
    expect(isGhatSection("CNPT", "HAS")).toBe(false);
    expect(isGhatSection("HAS", "SKLR")).toBe(false);
  });

  it("a slow timetable alone never makes a section a ghat", () => {
    // 36 km in 53 min (about 41 km/h), like Channarayapatna – Hassan.
    expect(sectionMotion(36, 53 * 60_000, 20 * 60_000).ghat).toBe(false);
    expect(sectionMotion(36, 53 * 60_000, 20 * 60_000, false, isGhatSection("CNPT", "HAS")).ghat).toBe(false);
    expect(sectionMotion(46, 90 * 60_000, 45 * 60_000, false, isGhatSection("SKLR", "SBHR")).ghat).toBe(true);
  });
});

describe("ghat crossed without stopping", async () => {
  const { ghatRangeKm, isGhatSection } = await import("../shared");
  it("finds the ghat on longer sections, next to the right end", () => {
    // Sakleshpur → Mangaluru Jn (134 km): the ghat is the first stretch after Sakleshpur.
    expect(ghatRangeKm("SKLR", "MAJN", 134)).toEqual([0, 55]);
    expect(ghatRangeKm("MAJN", "SKLR", 134)).toEqual([79, 134]);
    // Subrahmanya Road → Mysuru: the ghat is next to Subrahmanya Road, not Mysuru.
    expect(ghatRangeKm("SBHR", "MYS", 137)).toEqual([0, 55]);
    expect(ghatRangeKm("LNL", "KYN", 74)).toEqual([0, 28]);
    // Sakleshpur – Subrahmanya Road is all ghat.
    expect(ghatRangeKm("SKLR", "SBHR", 110)).toEqual([0, 110]);
    // Plateau and coastal plain sections are not ghats.
    for (const [a, b] of [["SKLR", "HAS"], ["SKLR", "MYS"], ["SBHR", "PUT"], ["SBHR", "KDBL"], ["MTP", "CBE"], ["CNPT", "HAS"]]) {
      expect(isGhatSection(a!, b!)).toBe(false);
    }
  });
});
