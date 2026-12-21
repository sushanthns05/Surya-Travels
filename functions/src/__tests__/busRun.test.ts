import { describe, expect, it } from "vitest";
import { buildDemoBuses } from "../catalog/demoCatalog";
import { buildBusRun, busMotionAt, busRunIncidents, busStops, getCity, istToEpoch, type BusRunStopIn } from "../shared";

const date = "2026-12-23";
function runFor(id: string) {
  const bus = buildDemoBuses(date).find((b) => b.id === id)!;
  const pts = busStops(bus);
  const stops: BusRunStopIn[] = pts.map((s, i) => {
    const t = istToEpoch(date, s.time, s.dayOffset);
    const halt = (s.haltMin ?? 0) * 60_000;
    return { id: s.id, name: s.name, kind: s.kind, km: s.km, lat: s.lat!, lng: s.lng!, haltMin: s.haltMin, state: getCity(s.cityId)?.state, sameCity: i > 0 && s.cityId === pts[i - 1]!.cityId, schArr: i === 0 ? null : s.kind === "DROPPING" ? t : t - halt, schDep: i === pts.length - 1 ? null : s.kind === "DROPPING" ? t + 120_000 : t };
  });
  const seed = `${id}|${date}`;
  const all = busRunIncidents(seed, stops, true);
  return { stops, all, seed, run: buildBusRun(seed, stops, all, { real: true }) };
}

describe("bus run", () => {
  it("never leaves a boarding point or a stop on the way before its time, and moves forward", () => {
    for (const id of ["st-bus-bengaluru-chennai-2100", "st-bus-bengaluru-mangaluru-2245", "st-bus-delhi-manali-2200"]) {
      const { stops, run } = runFor(id);
      stops.forEach((s, i) => {
        if (s.kind !== "DROPPING" && s.schDep !== null) expect(run.dep[i]!).toBeGreaterThanOrEqual(s.schDep);
        if (i > 0) expect(run.arr[i]!).toBeGreaterThan(run.dep[i - 1]!);
      });
      let prev = 0;
      for (let t = run.dep[0]!; t < run.arr.at(-1)!; t += 15_000) {
        const m = busMotionAt(run.segs, t);
        expect(m.km).toBeGreaterThanOrEqual(prev - 1e-6);
        expect(m.speedKmh).toBeLessThanOrEqual(100);
        prev = m.km;
      }
      expect(busMotionAt(run.segs, run.arr.at(-1)! + 1000).km).toBeCloseTo(stops.at(-1)!.km, 3);
    }
  });

  it("pulls away gently and stands still at stops", () => {
    const { run } = runFor("st-bus-bengaluru-chennai-2100");
    const t0 = run.dep[0]!;
    expect(busMotionAt(run.segs, t0 + 5_000).speedKmh).toBeLessThan(15);
    const dwell = run.segs.find((g) => g.kind === "DWELL" && g.stop != null)!;
    expect(busMotionAt(run.segs, (dwell.t0 + dwell.t1) / 2).speedKmh).toBe(0);
  });

  it("a hold-up ahead is left out of the forecast until it happens", () => {
    const { stops, all, seed, run } = runFor("st-bus-bengaluru-mangaluru-2245");
    expect(run.incidents.length).toBeGreaterThan(0);
    const x = run.incidents[run.incidents.length - 1]!;
    const before = x.start - 60_000;
    const known = (t: number) => new Set(run.incidents.filter((i) => i.start <= t).map((i) => `${i.leg}|${i.code}`));
    const fc = (t: number) => {
      const k = known(t);
      return buildBusRun(seed, stops, all, { real: false, keep: (i) => k.has(`${i.leg}|${i.code}`), fixed: { upTo: stops.length - 1, arr: run.arr.map((a) => (a !== null && a <= t ? a : null)), dep: run.dep.map((d) => (d !== null && d <= t ? d : null)) } });
    };
    // The stop just after the hold-up: expected later once it has happened, not before.
    const next = x.leg + 1;
    expect(fc(x.start + 1000).arr[next]!).toBeGreaterThan(fc(before).arr[next]!);
    expect(fc(before).arr[next]!).toBeLessThan(run.arr[next]!);
  });
});
