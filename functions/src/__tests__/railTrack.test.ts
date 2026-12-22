import { describe, expect, it } from "vitest";
import RAIL_TRACKS from "../catalog/railTracks.json";
import { buildDemoTrains, haltsBetween } from "../catalog/demoCatalog";
import { gateShut, railSignals, signalAspect, TRAIN_KM, trackLengthAt } from "../shared";
import { projectOnTrack, trackPoint, trackStation, trainTrack } from "../tracking/railTrack";
import { haversineKm } from "../tracking/geo";

const DATA = RAIL_TRACKS as unknown as { pairs: Record<string, number[]> };
const trains = buildDemoTrains("2026-12-24");
const byNumber = (n: string) => trains.find((t) => t.number === n)!;
/** One train for every different list of stops. */
const routes = [...new Map(trains.map((t) => [t.stops.map((s) => s.code).join(">"), t])).values()];

describe("real railway track", () => {
  it("has a line for every stretch Surya's trains run", () => {
    const missing = new Set<string>();
    for (const t of routes)
      for (let i = 1; i < t.stops.length; i++) {
        const [a, b] = [t.stops[i - 1]!.code, t.stops[i]!.code].sort();
        if (!DATA.pairs[`${a}>${b}`]) missing.add(`${a}>${b}`);
      }
    expect([...missing]).toEqual([]);
  });

  it("joins them into one unbroken track with every station on it, in order", { timeout: 60_000 }, () => {
    const step = Math.max(1, Math.floor(routes.length / 150));
    for (let r = 0; r < routes.length; r += step) {
      const t = routes[r]!;
      const track = trainTrack(t.stops)!;
      expect(track, t.number).not.toBeNull();
      for (const s of t.stops) {
        expect(haversineKm(trackPoint(track, s.distanceKm), trackStation(s.code)!), `${t.number} ${s.code}`).toBeLessThan(0.02);
        expect(track.anchors.some(([km]) => km === s.distanceKm)).toBe(true);
      }
      for (let i = 1; i < track.anchors.length; i++) {
        expect(track.anchors[i]![0]).toBeGreaterThan(track.anchors[i - 1]![0]);
        expect(track.anchors[i]![1]).toBeGreaterThan(track.anchors[i - 1]![1]);
      }
      let last = 0;
      for (let km = 0; km <= t.stops.at(-1)!.distanceKm; km += 1) {
        const len = trackLengthAt(track.anchors, track.cum, km);
        expect(len).toBeGreaterThanOrEqual(last);
        last = len;
      }
      for (const [from, , to] of track.marks) {
        expect(from).toBeGreaterThanOrEqual(0);
        expect(to).toBeGreaterThanOrEqual(from);
        expect(to).toBeLessThanOrEqual(t.stops.at(-1)!.distanceKm + 0.001);
      }
    }
  });

  it("runs down the ghat on the real line: two ways from Sakleshpur, with bridges and tunnels", () => {
    const stops = (codes: [string, number][]) => codes.map(([code, distanceKm]) => ({ code, distanceKm }));
    const green = trainTrack(stops([["SKLR", 0], ["SBHR", 110]]))!;
    const len = green.cum.at(-1)!;
    expect(len).toBeGreaterThan(48);
    expect(len).toBeLessThan(62); // the railway is about 55 km
    expect(green.marks.filter((m) => m[1] === "U").length).toBeGreaterThan(15);
    expect(green.marks.filter((m) => m[1] === "B").length).toBeGreaterThan(8);
    // Surya's Mangaluru line goes by the Shiradi Ghat point and not by Subrahmanya Road.
    const coast = trainTrack(stops([["SKLR", 0], ["MAJN", 134]]))!;
    expect(projectOnTrack(coast, { lat: 12.8467, lng: 75.695 }).offKm).toBeLessThan(0.6);
    expect(projectOnTrack(coast, trackStation("SBHR")!).offKm).toBeGreaterThan(3);
    const halts = haltsBetween("SKLR", "MAJN");
    expect(halts.length).toBe(3);
    for (const h of halts) expect(haversineKm(trackPoint(coast, 134 * h.fraction), trackStation(h.code)!), h.code).toBeLessThan(0.7);
    // The same line going up.
    const up = trainTrack(stops([["MAJN", 0], ["SKLR", 134]]))!;
    expect(haversineKm(trackPoint(up, 100), trackPoint(coast, 34))).toBeLessThan(0.05);
  });

  it("finds a train's km from its GPS position", () => {
    const t = byNumber("592006");
    const track = trainTrack(t.stops)!;
    const total = t.stops.at(-1)!.distanceKm;
    for (let km = 3; km < total; km += 37) {
      const on = projectOnTrack(track, trackPoint(track, km));
      expect(on.offKm).toBeLessThan(0.01);
      expect(Math.abs(on.km - km)).toBeLessThan(0.5);
    }
  });
});

describe("signals and crossing gates", () => {
  const stations = [0, 30, 31, 60];
  const signals = railSignals(stations);
  it("puts a starter after and a home signal before each station, with block signals between", () => {
    for (let i = 1; i < signals.length; i++) expect(signals[i]!.km).toBeGreaterThan(signals[i - 1]!.km);
    expect(signals.filter((s) => s.kind === "STARTER").map((s) => s.station)).toEqual([0, 2]); // none between two a km apart
    expect(signals.filter((s) => s.kind === "HOME").map((s) => s.station)).toEqual([1, 3]);
    for (let i = 1; i < signals.length; i++) if (signals[i]!.km < 30) expect(signals[i]!.km - signals[i - 1]!.km).toBeLessThanOrEqual(4.5);
  });
  it("shows green ahead, yellow and red for a station it stops at, and protects the train from behind", () => {
    const home = signals.find((s) => s.kind === "HOME" && s.station === 3)!;
    const starter = signals.find((s) => s.kind === "STARTER" && s.station === 0)!;
    const block = signals.find((s) => s.kind === "BLOCK" && s.km > 40)!;
    expect(signalAspect(home, 40, 3, false)).toBe("YELLOW");
    expect(signalAspect(home, 40, -1, false)).toBe("GREEN");
    expect(signalAspect(starter, 0, 0, false)).toBe("RED");
    expect(signalAspect(starter, 0, 0, true)).toBe("GREEN");
    expect(signalAspect(block, block.km - 0.1, 3, false)).toBe("GREEN");
    expect(signalAspect(block, block.km + 0.1, 3, false)).toBe("RED");
    expect(signalAspect(block, block.km + 5, 3, false)).toBe("YELLOW");
    expect(signalAspect(block, block.km + 9, 3, false)).toBe("GREEN");
  });
  it("shuts the gates before the train and opens them once it is clear", () => {
    expect(gateShut(10, 5)).toBe(false);
    expect(gateShut(10, 8)).toBe(true);
    expect(gateShut(10, 10.2)).toBe(true);
    expect(gateShut(10, 10 + TRAIN_KM + 0.2)).toBe(false);
  });
});
