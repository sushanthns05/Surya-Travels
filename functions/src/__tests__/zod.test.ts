/** What the zod setup promises: the words customers know, the same requests accepted, and no work on oversized lists. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scheduleSchema, trainSchema } from "../admin/schemas";
import { customerOps } from "../api";
import { toHttpsError } from "../lib/errors";
import { passengerSchema, zodFieldErrors } from "../shared";
import { flightSearchSchema } from "../shared/flights";
import { z } from "../shared/zod";

const said = (schema: z.ZodType, value: unknown) => {
  const r = schema.safeParse(value);
  return r.success ? "accepted" : zodFieldErrors(r.error);
};

describe("words for rules without a text of their own", () => {
  it.each([
    [z.string(), undefined, "Required"],
    [z.string(), 4, "Expected string, received number"],
    [z.number(), null, "Expected number, received null"],
    [z.coerce.number(), "x", "Expected number, received nan"],
    [z.number().int(), 1.5, "Expected integer, received float"],
    [z.number(), Infinity, "Number must be finite"],
    [z.object({}), [], "Expected object, received array"],
    [z.record(z.string(), z.string()), 1, "Expected object, received number"],
    [z.string().min(2), "a", "String must contain at least 2 character(s)"],
    [z.string().max(2), "abc", "String must contain at most 2 character(s)"],
    [z.string().length(2), "abc", "String must contain exactly 2 character(s)"],
    [z.array(z.string()).min(1), [], "Array must contain at least 1 element(s)"],
    [z.array(z.string()).max(1), ["a", "b"], "Array must contain at most 1 element(s)"],
    [z.number().positive(), 0, "Number must be greater than 0"],
    [z.number().min(1), 0, "Number must be greater than or equal to 1"],
    [z.number().max(1), 2, "Number must be less than or equal to 1"],
    [z.string().regex(/^secret$/), "a", "Invalid"],
    [z.string().email(), "a", "Invalid email"],
    [z.enum(["a", "b"]), undefined, "Required"],
    [z.enum(["a", "b"]), "c", "Invalid enum value. Expected 'a' | 'b', received 'c'"],
    [z.enum(["a", "b"]), 1, "Expected 'a' | 'b', received number"],
    [z.literal("YES"), "no", 'Invalid literal value, expected "YES"'],
    [z.object({}).strict(), { a: 1, b: 2 }, "Unrecognized key(s) in object: 'a', 'b'"],
  ])("%#", (schema, value, words) => expect(said(schema, value)).toEqual({ _form: words }));

  it("keeps the texts written for customers", () => {
    expect(said(passengerSchema, { name: "", age: "", gender: "" })).toEqual({ name: "Name must be at least 2 characters", age: "Age must be at least 1", gender: "Select a gender" });
  });

  it("gives the server's answer the same fields", () => {
    const r = passengerSchema.safeParse({ name: "Asha Rao", age: 200 });
    expect(toHttpsError(r.error, "test")).toMatchObject({ code: "invalid-argument", details: { fields: { age: "Enter a valid age", gender: "Select a gender" } } });
  });
});

describe("requests accepted as before", () => {
  const train = {
    number: "16591",
    name: "Mysuru Express",
    stops: [
      { code: "SBC", arrival: null, departure: "06:30", dayOffset: 0, distanceKm: 0 },
      { code: "MYS", arrival: "09:30", departure: null, dayOffset: 0, distanceKm: 139 },
    ],
    runningDays: [1],
  };
  it("lets a train have only some of the classes", () => {
    const classes = { SL: { fareRupees: 200, capacity: 72 } };
    expect(trainSchema.parse({ ...train, classes }).classes).toEqual(classes);
    expect(said(trainSchema, { ...train, classes: {} })).toEqual({ classes: "Configure at least one class" });
    expect(said(trainSchema, { ...train, classes: { ZZ: classes.SL } })).not.toBe("accepted");
    expect(scheduleSchema.parse({ mode: "train", entityId: "t1", date: "2027-01-10", bookingOpen: true, capacity: { SL: 10 } }).capacity).toEqual({ SL: 10 });
  });
});

describe("oversized lists (GHSA-mrhx-c7xc-m3w5)", () => {
  const many = Array(200_000).fill(0);
  const issues = (schema: z.ZodType, value: unknown) => schema.safeParse(value).error!.issues.filter((i) => i.code === "too_big" || i.path.length > 1).length;
  it("are refused without checking every item", () => {
    expect(issues(flightSearchSchema, { slices: many, adults: 1 })).toBe(1);
    const coupon = customerOps.validateCoupon!.schema;
    expect(issues(coupon, { code: "SURYA10", mode: "bus", seatIds: many })).toBe(1);
    expect(issues(coupon, { code: "SURYA10", mode: "train", passengers: many })).toBe(1);
  });
});

describe("setup", () => {
  it("never builds code from text, which the website's security policy blocks", () => {
    const build = vi.spyOn(globalThis, "Function");
    z.object({ a: z.string() }).parse({ a: "x" });
    expect(build).not.toHaveBeenCalled();
    build.mockRestore();
  });

  it("is used by every file", () => {
    const direct: string[] = [];
    const read = (dir: string) => {
      for (const f of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, f.name);
        if (f.isDirectory()) {
          if (f.name !== "node_modules") read(path);
        } else if (/\.tsx?$/.test(f.name) && /from ["']zod["'/]/.test(readFileSync(path, "utf8"))) direct.push(f.name);
      }
    };
    read(join(__dirname, ".."));
    read(join(__dirname, "../../../src"));
    expect(direct).toEqual(["zod.ts"]);
  });
});
