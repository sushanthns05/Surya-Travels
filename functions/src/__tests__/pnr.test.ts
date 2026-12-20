import { describe, expect, it } from "vitest";
import { isValidPnr, suryaPnr } from "../lib/ids";

describe("Surya PNR", () => {
  it("is 10 digits, never starts with 0, and passes its own check digit", () => {
    for (let i = 0; i < 500; i++) {
      const p = suryaPnr();
      expect(p).toMatch(/^[1-9]\d{9}$/);
      expect(isValidPnr(p)).toBe(true);
    }
  });

  it("catches a mistyped digit and two swapped neighbouring digits", () => {
    for (let i = 0; i < 200; i++) {
      const p = suryaPnr();
      const k = i % 10;
      const wrong = p.slice(0, k) + String((Number(p[k]) + 1 + (i % 8)) % 10) + p.slice(k + 1);
      if (wrong[0] !== "0") expect(isValidPnr(wrong)).toBe(false);
      const j = i % 9;
      if (p[j] !== p[j + 1] && !(p[j] === "0" && p[j + 1] === "9") && !(p[j] === "9" && p[j + 1] === "0")) {
        const swapped = p.slice(0, j) + p[j + 1] + p[j] + p.slice(j + 2);
        if (swapped[0] !== "0") expect(isValidPnr(swapped)).toBe(false);
      }
    }
  });

  it("rejects malformed input", () => {
    for (const bad of ["", "123", "0123456789", "12345678901", "12345abcde"]) expect(isValidPnr(bad)).toBe(false);
  });
});
