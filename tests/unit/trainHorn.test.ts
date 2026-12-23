import { describe, expect, it } from "vitest";
import { DEPARTURE_HORN_MS, hornPlaceAhead, type HornPlace } from "@/components/tracking/trainHorn";

const places: HornPlace[] = [
  { kind: "STATION", km: 30, name: "Bidadi" },
  { kind: "CROSSING", km: 10, name: "the level crossing" },
  { kind: "TUNNEL", km: 20, name: "the tunnel" },
];

describe("train horn", () => {
  it("sounds for seven seconds before the train leaves", () => {
    expect(DEPARTURE_HORN_MS).toBe(7000);
  });

  it("is blown shortly before a crossing, a tunnel and a station the train runs through", () => {
    expect(hornPlaceAhead(places, 9.5, 120)?.kind).toBe("CROSSING");
    expect(hornPlaceAhead(places, 19.7, 120)?.kind).toBe("TUNNEL");
    expect(hornPlaceAhead(places, 29.6, 120)?.name).toBe("Bidadi");
  });

  it("is quiet far from them, once past them, and while the train is barely moving", () => {
    expect(hornPlaceAhead(places, 9.3, 120)).toBeNull();
    expect(hornPlaceAhead(places, 10, 120)).toBeNull();
    expect(hornPlaceAhead(places, 9.5, 5)).toBeNull();
  });

  it("is blown for the nearest one first", () => {
    expect(hornPlaceAhead([{ kind: "STATION", km: 10.2, name: "A" }, ...places], 9.8, 100)?.kind).toBe("CROSSING");
  });
});
