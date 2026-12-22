import { describe, expect, it } from "vitest";
import { haltsBetween } from "../catalog/demoCatalog";

describe("Halts on the two lines down the Shiradi ghat", () => {
  it("a train from the plateau straight to the coast runs the Mangaluru line, with its own halts", () => {
    expect(haltsBetween("SKLR", "MAJN").map((h) => h.code)).toEqual(["SRGH", "GNDY", "UPNG"]);
    expect(haltsBetween("MAJN", "SKLR").map((h) => h.code)).toEqual(["UPNG", "GNDY", "SRGH"]);
    expect(haltsBetween("HAS", "MAQ").map((h) => h.code)).toEqual(["SRGH", "GNDY", "UPNG"]);
    for (const [a, b] of [["SKLR", "MAJN"], ["HAS", "UD"]] as const) expect(haltsBetween(a, b).map((h) => h.code)).not.toContain("DNGL");
  });

  it("the Subrahmanya Road line has Donigal and Kodimbala, and its real ghat stations", () => {
    expect(haltsBetween("SKLR", "SBHR").map((h) => h.code)).toEqual(["DNGL", "YDK", "SVGL"]);
    expect(haltsBetween("SBHR", "PUT").map((h) => h.code)).toEqual(["KDBL"]);
  });
});
