import { describe, expect, it } from "vitest";
import { bayPlace, standSvg, type MapBusStand } from "@/components/tracking/busStand3d";

const stand = (heading: number, size: MapBusStand["size"] = "STOP"): MapBusStand => ({ id: "s1", name: "Mandya KSRTC Bus Stand", lat: 12.52, lng: 76.9, heading, size, times: "Arrives 9:11 am" });
const metres = (s: MapBusStand, at: { lat: number; lng: number }) => [(at.lng - s.lng) * 111_320 * Math.cos((s.lat * Math.PI) / 180), (at.lat - s.lat) * 110_540] as const;

describe("bus stands on the map", () => {
  it("puts the bus in a bay beside the road, facing the platform", () => {
    for (let heading = 0; heading < 360; heading += 15)
      for (const size of ["MAIN", "STOP"] as const) {
        const s = stand(heading, size);
        const bay = bayPlace(s, 17, 1);
        const [east, north] = metres(s, bay);
        const a = (heading * Math.PI) / 180;
        // Square to the road, and its nose pointing away from it.
        const across = Math.abs(-Math.cos(a) * east + Math.sin(a) * north);
        expect(across, `${heading}`).toBeCloseTo(80, 0);
        const b = (bay.heading * Math.PI) / 180;
        expect(Math.sin(b) * east + Math.cos(b) * north, `${heading}`).toBeCloseTo(80, 0);
        // The building behind the bays never stands in front of them: the bus is level with the road or above it on the screen.
        expect(north - Math.cos(a) * (Math.sin(a) * east + Math.cos(a) * north)).toBeGreaterThan(-80 * 0.36);
      }
  });

  it("keeps the bus along the kerb at a roadside shelter", () => {
    const s = stand(40, "SHELTER");
    expect(bayPlace(s, 17, 1).heading).toBe(40);
  });

  it("lifts the roof off and lights the bay when the bus is in", () => {
    const shut = standSvg(stand(80), 17, false, true);
    const open = standSvg(stand(80), 17, true, true);
    expect(shut.base).toContain("BUS STATION");
    expect(open.base).not.toContain("BUS STATION");
    expect(open.roof).toContain('fill-opacity="0"');
    expect(shut.base).toContain("surya-bay");
    expect(standSvg(stand(80), 17, false, false).base).not.toContain("surya-bay");
    for (const { base, roof } of [shut, open]) expect(base + roof).not.toMatch(/NaN|undefined/);
  });
});
