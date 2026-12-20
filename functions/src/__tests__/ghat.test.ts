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
