import { describe, expect, it } from "vitest";
import { gstinCheckDigit, registrationProblem } from "../shared";

const one = (label: string, value: string) => registrationProblem([{ label, value }]);

describe("company registration numbers", () => {
  it("works out the GSTIN check digit", () => {
    // The sample number the GST portal itself uses.
    expect(gstinCheckDigit("27AAPFU0939F1Z")).toBe("V");
    expect(one("GSTIN", "27AAPFU0939F1ZV")).toBeNull();
    expect(one("GST number", "27AAPFU0939F1ZW")).toMatch(/GSTIN/);
  });
  it("finds a wrong number under any label", () => {
    expect(one("Tax", "29DETOP4776D1Z5")).toMatch(/GSTIN/);
    expect(one("Tax", "DETOP4776D")).toMatch(/PAN/);
    expect(one("CIN", "U62026KA2024")).toMatch(/CIN/);
    expect(one("LLPIN", "CFGR-9866")).toMatch(/LLPIN/);
    expect(one("Udyam Registration", "KR-03-1")).toMatch(/Udyam/);
  });
  it("refuses a CIN together with an LLPIN", () => {
    expect(registrationProblem([{ label: "CIN", value: "U12345KA2020PTC123456" }, { label: "LLPIN", value: "AAA-1234" }])).toMatch(/never both/);
  });
  it("leaves other details alone", () => {
    expect(registrationProblem([{ label: "Founded", value: "2019" }, { label: "Registered office", value: "Kalyan Nagar, Bengaluru" }, { label: "Company", value: "Surya Travels" }])).toBeNull();
  });
});
