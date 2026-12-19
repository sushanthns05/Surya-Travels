import { describe, expect, it } from "vitest";
import { validateSearch } from "@/components/booking/SearchWidget";
import { blankPassenger, validatePassengers } from "@/components/booking/PassengerForm";
import { registerSchema, zodFieldErrors } from "@shared";

const TODAY = "2027-01-10";

describe("search form validation", () => {
  it("accepts a valid train search", () => {
    expect(validateSearch("train", { from: "SBC", to: "MAS", date: TODAY }, TODAY)).toEqual({});
  });
  it("rejects unknown stations, same city and past dates", () => {
    expect(validateSearch("train", { from: "XXXX", to: "MAS", date: TODAY }, TODAY).from).toBeTruthy();
    expect(validateSearch("train", { from: "SBC", to: "SBC", date: TODAY }, TODAY).to).toMatch(/different/);
    expect(validateSearch("train", { from: "SBC", to: "MAS", date: "2027-01-09" }, TODAY).date).toMatch(/past/);
    expect(validateSearch("train", { from: "SBC", to: "MAS", date: "2027-06-30" }, TODAY).date).toMatch(/120 days/);
  });
  it("validates bus cities", () => {
    expect(validateSearch("bus", { from: "bengaluru", to: "mysuru", date: TODAY }, TODAY)).toEqual({});
    expect(validateSearch("bus", { from: "", to: "mysuru", date: "" }, TODAY)).toMatchObject({ from: expect.any(String), date: expect.any(String) });
  });
});

describe("passenger form validation", () => {
  const contact = { phone: "9876543210", email: "traveller@example.com" };
  it("passes for complete passenger details", () => {
    expect(validatePassengers([{ ...blankPassenger(), name: "Asha Rao", age: 30, gender: "F" }], contact)).toEqual({});
  });
  it("flags missing fields per passenger", () => {
    const e = validatePassengers([blankPassenger()], contact);
    expect(e["0.name"]).toBeTruthy();
    expect(e["0.age"]).toBeTruthy();
    expect(e["0.gender"]).toBeTruthy();
  });
  it("requires one adult (12+) on the booking", () => {
    const e = validatePassengers([{ ...blankPassenger(), name: "Child One", age: 8, gender: "M" }], contact);
    expect(e["0.age"]).toMatch(/12/);
  });
  it("enforces ladies-reserved seats", () => {
    const e = validatePassengers([{ ...blankPassenger("L4"), name: "Ravi Kumar", age: 30, gender: "M" }], contact, { ladiesSeats: ["L4"] });
    expect(e["0.gender"]).toMatch(/reserved for women/);
  });
  it("validates Indian mobile numbers and email", () => {
    const e = validatePassengers([{ ...blankPassenger(), name: "Asha Rao", age: 30, gender: "F" }], { phone: "12345", email: "nope" });
    expect(e["contact.phone"]).toBeTruthy();
    expect(e["contact.email"]).toBeTruthy();
  });
});

describe("registration validation", () => {
  const ok = { fullName: "Asha Rao", email: "asha@example.com", phone: "+91 98765 43210", password: "Travel2027", confirmPassword: "Travel2027" };
  it("accepts a valid registration", () => {
    expect(registerSchema.safeParse(ok).success).toBe(true);
  });
  it("rejects weak or mismatched passwords", () => {
    const weak = registerSchema.safeParse({ ...ok, password: "short", confirmPassword: "short" });
    expect(weak.success).toBe(false);
    const mismatch = registerSchema.safeParse({ ...ok, confirmPassword: "Travel2028" });
    expect(mismatch.success).toBe(false);
    if (!mismatch.success) expect(zodFieldErrors(mismatch.error).confirmPassword).toBeTruthy();
  });
});
