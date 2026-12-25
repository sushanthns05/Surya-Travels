import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("website security headers", () => {
  it("lets this site use location, which crew GPS tracking needs", () => {
    const policies = [...readFileSync("firebase.json", "utf8").matchAll(/"Permissions-Policy",\s*"value":\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!);
    expect(policies.length).toBeGreaterThan(0);
    for (const p of policies) expect(p).toContain("geolocation=(self)");
  });
});
