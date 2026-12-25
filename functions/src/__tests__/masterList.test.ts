import { describe, expect, it } from "vitest";
import { addDays, masterPersonSchema, todayIST, travelAge } from "../shared";

const p = { name: "Asha Rao", age: 30, gender: "F" };
describe("master list", () => {
  it("works out the age for the day of travel from the date of birth", () => {
    const asha = { age: 5, bornOn: "2021-12-26" };
    expect(travelAge(asha, "2026-12-25")).toBe(4);
    expect(travelAge(asha, "2026-12-26")).toBe(5);
    expect(travelAge({ age: 1, bornOn: "2026-10-01" }, "2026-12-25")).toBe(1); // a baby is booked as 1
    expect(travelAge({ age: 42 }, "2030-01-01")).toBe(42);
    expect(masterPersonSchema.parse({ ...p, age: 99, bornOn: "2000-01-01" }).age).toBe(travelAge({ age: 0, bornOn: "2000-01-01" }, todayIST()));
  });
  it("keeps people saved before, and refuses bad details", () => {
    expect(masterPersonSchema.parse({ ...p, berthPreference: "LOWER", nationality: "Indian" })).toMatchObject(p);
    const bad = (o: object) => masterPersonSchema.safeParse({ ...p, ...o }).success;
    expect(bad({ bornOn: addDays(todayIST(), 1) })).toBe(false);
    expect(bad({ bornOn: "1850-01-01" })).toBe(false);
    expect(bad({ relation: "BOSS" })).toBe(false);
    expect(bad({ berthPreference: "ROOF" })).toBe(false);
    expect(bad({ isAdmin: true })).toBe(false);
  });
  it("never accepts a full ID number", () => {
    const id = (last4: string) => masterPersonSchema.safeParse({ ...p, idProof: { type: "AADHAAR", last4 } }).success;
    expect([id("1234"), id("123412341234"), id("12AB")]).toEqual([true, false, false]);
  });
});
