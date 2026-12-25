import { describe, expect, it } from "vitest";
import { jsPDF } from "jspdf";
import QR from "qrcode";
import { buildTicketPdf } from "../shared/ticketPdf";
import { insuranceCompanySchema } from "../admin/schemas";
import { addInsurance, computeTotals, coveredPassengers, insurableFlyers, insuranceText, premiumFor, type BookingInsurance } from "../shared";

const company = { name: "Test Insurance", premiumPaise: 45, modes: ["train"], policyNo: "P-1", deathRupees: 1_000_000, claimPhone: "1800 123 456", termsUrl: "https://example.com/terms", active: true };
const ins: BookingInsurance = { companyId: "a", company: "Test Insurance", premiumPaise: 45, passengers: [0, 2], trips: 1, totalPaise: 90, policyNo: "P-1", deathRupees: 1_000_000, disabilityRupees: 750_000, hospitalRupees: 0, claimPhone: "1800 123 456", claimEmail: "", termsUrl: "https://example.com/terms" };
const errors = (o: object) => { const r = insuranceCompanySchema.safeParse({ ...company, ...o }); return r.success ? [] : r.error.issues.map((i) => i.path.join(".")); };

describe("travel insurance", () => {
  it("costs between 25 and 75 paise", () => {
    expect([25, 45, 75].map((premiumPaise) => errors({ premiumPaise }))).toEqual([[], [], []]);
    expect([0, 24, 76, 45.5].map((premiumPaise) => errors({ premiumPaise }))).toEqual(Array(4).fill(["premiumPaise"]));
  });
  it("is offered only with a policy, a sum insured, a claims phone and terms", () => {
    const empty = { policyNo: "", deathRupees: 0, claimPhone: "", termsUrl: "" };
    expect(errors(empty)).toEqual(["policyNo", "deathRupees", "claimPhone", "termsUrl"]);
    expect(errors({ ...empty, active: false })).toEqual([]);
    expect(errors({ termsUrl: "javascript:alert(1)" })).toContain("termsUrl");
  });
  it("adds the premium on top, without touching the fare, discount, fee or GST", () => {
    const fare = computeTotals(100_000, { convenienceFeeFlatRupees: 20, convenienceFeePercent: 1, gstPercentOnFee: 18 }, 5_000, "SAVE");
    const with_ = addInsurance(fare, ins);
    expect(with_).toMatchObject({ basePaise: fare.basePaise, discountPaise: fare.discountPaise, convenienceFeePaise: fare.convenienceFeePaise, taxPaise: fare.taxPaise, insurancePaise: 90, totalPaise: fare.totalPaise + 90 });
    expect(with_.lines.at(-1)).toEqual({ label: "Travel insurance (2 × ₹0.45)", amountPaise: 90 });
    expect(with_.lines.reduce((n, l) => n + l.amountPaise, 0)).toBe(with_.totalPaise);
    expect(addInsurance(fare, null)).toBe(fare);
  });
  it("covers only insured passengers who can travel", () => {
    const b = { insurance: ins, passengers: [{ allocation: { status: "WL" } }, { allocation: { status: "CNF" } }, { allocation: { status: "RAC" } }] };
    expect(coveredPassengers(b)).toEqual([2]);
    expect(premiumFor(b, [0, 1])).toBe(45);
    expect(premiumFor({ passengers: b.passengers }, [0, 1, 2])).toBe(0);
    expect(insurableFlyers([{ type: "adult", age: null }, { type: "infant", age: null }, { type: "child", age: 4 }, { type: "child", age: 5 }])).toEqual([0, 3]);
  });
  it("says who is covered and how to claim", () => {
    expect(insuranceText(ins, ["Asha Rao"])).toBe("Travel insurance by Test Insurance, policy P-1, for Asha Rao. Accident cover for each: death Rs. 10,00,000, disability Rs. 7,50,000. Claims: 1800 123 456. Terms: https://example.com/terms");
  });
  it("is printed on the ticket without the rupee sign, which the PDF font doesn't have", async () => {
    const fare = addInsurance(computeTotals(100_000, { convenienceFeeFlatRupees: 20, convenienceFeePercent: 1, gstPercentOnFee: 18 }), { ...ins, passengers: [0], totalPaise: 45 });
    const doc = await buildTicketPdf({
      reference: "STT-1", pnr: "1234567890", mode: "train", status: "CONFIRMED", paymentStatus: "PAID", isDemo: false, fare, insurance: { ...ins, passengers: [0], totalPaise: 45 },
      journey: { trainNumber: "1", trainName: "Test", fromName: "A", fromCode: "A", toName: "B", toCode: "B", journeyDate: "2027-01-06", departure: "10:00", arrival: "13:00", durationMin: 180, classCode: "EC", departureEpoch: 1, arrivalEpoch: 2 },
      passengers: [{ name: "Asha Rao", age: 30, gender: "F", allocation: { status: "CNF", label: "CNF / E1 / 1" } }],
    } as never, null, { jsPDF: jsPDF as never, QR: QR as never });
    const pdf = doc.output() as string;
    expect(pdf).toContain("Rs. 0.45\\)");
    expect(pdf).toContain("Travel insurance by Test Insurance");
  });
});
