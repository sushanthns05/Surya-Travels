import { describe, expect, it } from "vitest";
import { pointOnSection, routePath, sectionPath } from "../shared";

const SKLR: [number, number] = [12.9454, 75.7791];
const SBHR: [number, number] = [12.7315, 75.5579];
const SHIRADI: [number, number] = [12.8467, 75.695];
const GREEN_ROUTE: [number, number] = [12.9667, 75.7833];
const MAJN: [number, number] = [12.8712, 74.8768];
const CNPT: [number, number] = [12.9, 76.39];
const HAS: [number, number] = [13.0, 76.1];
const km = (p: [number, number], q: [number, number]) => Math.hypot((q[0] - p[0]) * 111.32, (q[1] - p[1]) * 111.32 * Math.cos((p[0] * Math.PI) / 180));

describe("drawn track", () => {
  it("is straight on the plains", () => {
    expect(sectionPath("CNPT", "HAS", CNPT, HAS, 36)).toEqual([CNPT, HAS]);
  });

  it("winds through hairpin bends on a ghat, finely enough to stay smooth when zoomed right in", () => {
    const p = sectionPath("SKLR", "MAJN", SKLR, MAJN, 134);
    expect(p[0]).toEqual(SKLR);
    expect(p.at(-1)).toEqual(MAJN);
    expect(p.length).toBeGreaterThan(1000);
    const drawn = p.slice(1).reduce((t, q, i) => t + km(p[i]!, q), 0);
    expect(drawn).toBeGreaterThan(km(SKLR, MAJN) * 1.3); // much longer than the straight line
    // Through the ghat (the first 55 km here) the points are close together; below it the line runs straight on.
    for (let i = 1; i < p.length - 1; i++) expect(km(p[i - 1]!, p[i]!)).toBeLessThan(0.5);
    // The same bends in both directions.
    expect(sectionPath("MAJN", "SKLR", MAJN, SKLR, 134)).toEqual([...p].reverse());
  });

  it("has two lines down the Shiradi ghat: Mangaluru via the Shiradi Ghat point, Subrahmanya Road via the Green Route", () => {
    const has = (p: [number, number][], pt: [number, number]) => p.some((q) => km(q, pt) < 0.001);
    // Mangaluru route: Sakleshpur → Shiradi Ghat point → down to the coast, not by Subrahmanya Road.
    const m = sectionPath("SKLR", "MAJN", SKLR, MAJN, 134);
    expect(has(m, SHIRADI)).toBe(true);
    expect(has(m, GREEN_ROUTE)).toBe(false);
    expect(has(m, SBHR)).toBe(false);
    // Subrahmanya Road route: Sakleshpur → Green Route point → Subrahmanya Road.
    const s = sectionPath("SKLR", "SBHR", SKLR, SBHR, 110);
    expect(s[0]).toEqual(SKLR);
    expect(s.at(-1)).toEqual(SBHR);
    expect(has(s, GREEN_ROUTE)).toBe(true);
    expect(has(s, SHIRADI)).toBe(false);
    // Each the same both ways.
    expect(sectionPath("SBHR", "SKLR", SBHR, SKLR, 110)).toEqual([...s].reverse());
    // On the Subrahmanya line the train passes the Green Route point part way down.
    let closest = Infinity;
    for (let k = 0; k <= 110; k += 0.25) closest = Math.min(closest, km(pointOnSection("SKLR", "SBHR", SKLR, SBHR, 110, k), GREEN_ROUTE));
    expect(closest).toBeLessThan(0.1);
  });

  it("on a train that runs through Sakleshpur, keeps the plain running before and after the ghat", () => {
    const MAQ: [number, number] = [12.8648, 74.8427];
    // Hassan → Mangaluru Central (247 km): 42 km of plains to Sakleshpur, 55 km of ghat, then the plains to the coast.
    expect(km(pointOnSection("HAS", "MAQ", HAS, MAQ, 247, 20), HAS)).toBeGreaterThan(5);
    let prev = HAS;
    for (let k = 0.5; k <= 247; k += 0.5) {
      const pt = pointOnSection("HAS", "MAQ", HAS, MAQ, 247, k);
      expect(km(prev, pt)).toBeLessThan(3);
      prev = pt;
    }
  });

  it("puts the train on the bends, moving a little at a time", () => {
    let prev = pointOnSection("SKLR", "MAJN", SKLR, MAJN, 134, 0);
    expect(prev).toEqual(SKLR);
    for (let k = 0.1; k <= 134; k += 0.1) {
      const pt = pointOnSection("SKLR", "MAJN", SKLR, MAJN, 134, k);
      expect(km(prev, pt)).toBeLessThan(1);
      prev = pt;
    }
    const end = pointOnSection("SKLR", "MAJN", SKLR, MAJN, 134, 134);
    expect(end[0]).toBeCloseTo(MAJN[0], 6);
    expect(end[1]).toBeCloseTo(MAJN[1], 6);
  });

  it("joins sections into one route", () => {
    const r = routePath([
      { code: "HAS", distanceKm: 0, lat: HAS[0], lng: HAS[1] },
      { code: "SKLR", distanceKm: 42, lat: SKLR[0], lng: SKLR[1] },
      { code: "MAJN", distanceKm: 176, lat: MAJN[0], lng: MAJN[1] },
    ]);
    expect(r[0]).toEqual(HAS);
    expect(r[1]).toEqual(SKLR);
    expect(r.at(-1)).toEqual(MAJN);
  });
});
