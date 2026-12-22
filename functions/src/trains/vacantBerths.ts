/**
 * Public chart of vacant berths for one train run, once its chart is prepared: which berths nobody holds, by coach,
 * and (with segment-wise booking) the stretches on which a berth in use is free. It is worked out from the berth
 * inventory alone, so it can't contain anything about passengers.
 */
import { db } from "../lib/firebase";
import { cachedSettings, getSettings } from "../lib/settings";
import { getRetimeFrom } from "../lib/timetable";
import { memo } from "../lib/catalogCache";
import { fail } from "../lib/errors";
import { addDays, CHART_LEAD_MS, currentBookingClosesAt, getStation, istToEpoch, runsOn, TRAIN_CLASSES, TRAIN_CLASS_NAMES, trainOn, type TrainClass } from "../shared";
import { inventoryFromSnap, loadTrain, scheduleId, simulatedBerth, trainInventoryId } from "./service";
import { unheldBerths, type SoldLeg, type TrainInventoryState } from "./berths";

export interface VacantBerth {
  berth: number;
  type: string;
  /** Stretches it is free on, as station codes; missing when it is free for the whole route. */
  free?: { from: string; to: string }[];
}

/** Stretches of the route nobody holds, given everyone's journeys on one berth. */
export function freeStretches(stops: string[], legs: SoldLeg[]): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  let at = 0;
  const taken = legs
    .map((l) => [stops.indexOf(l.f), stops.indexOf(l.t)] as const)
    // An unknown station counts as the whole route, which is always safe.
    .map(([a, b]) => (a < 0 || b <= a ? ([0, stops.length - 1] as const) : ([a, b] as const)))
    .sort((x, y) => x[0] - y[0]);
  for (const [a, b] of taken) {
    if (a > at) out.push({ from: stops[at]!, to: stops[a]! });
    at = Math.max(at, b);
  }
  if (at < stops.length - 1) out.push({ from: stops[at]!, to: stops[stops.length - 1]! });
  return out;
}

/** Vacant berths of a class by coach, from its General and Tatkal inventory. */
export function vacantByCoach(cls: TrainClass, invs: TrainInventoryState[]): { coach: string; berths: VacantBerth[] }[] {
  const sold = new Map<number, SoldLeg[]>();
  for (const inv of invs) for (const l of inv.sold ?? []) sold.set(l.s, [...(sold.get(l.s) ?? []), l]);
  const vacant = new Map<number, VacantBerth>();
  const add = (seq: number, free?: VacantBerth["free"]) => {
    const b = simulatedBerth(cls, seq);
    vacant.set(seq, { berth: b.berth, type: b.berthType, ...(free ? { free } : {}) });
  };
  for (const inv of invs) for (const seq of unheldBerths(inv)) if (!sold.has(seq)) add(seq);
  const { segmentWise, stops = [] } = invs[0] ?? {};
  if (segmentWise)
    for (const [seq, legs] of sold) {
      const free = freeStretches(stops, legs);
      if (free.length) add(seq, free);
    }
  const coaches = new Map<string, VacantBerth[]>();
  for (const seq of [...vacant.keys()].sort((a, b) => a - b)) {
    const { coach } = simulatedBerth(cls, seq);
    coaches.set(coach, [...(coaches.get(coach) ?? []), vacant.get(seq)!]);
  }
  return [...coaches].map(([coach, berths]) => ({ coach, berths }));
}

// Many people can look at the same train just after its chart is prepared: shared for 20 seconds.
const chartMemo = memo<Awaited<ReturnType<typeof build>>>(20_000);

export function getVacantBerths(q: { trainId: string; startDate: string; classCode?: TrainClass }, now: number) {
  return chartMemo(`${q.trainId}|${q.startDate}|${q.classCode ?? ""}`, () => build(q, now), now);
}

async function build(q: { trainId: string; startDate: string; classCode?: TrainClass }, now: number) {
  await getSettings();
  const train = trainOn(await loadTrain(q.trainId), q.startDate, await getRetimeFrom());
  if (!train.active) fail("not-found", "This train is not currently in service.");
  const first = train.stops[0]!;
  const last = train.stops[train.stops.length - 1]!;
  const departs = istToEpoch(q.startDate, first.departure ?? "00:00", first.dayOffset);
  const chartAt = departs - CHART_LEAD_MS;
  const runs = runsOn(train, q.startDate);
  const cancelled = (await db().collection("schedules").doc(scheduleId("train", train.id, q.startDate)).get()).data()?.cancelled === true;
  const state = !runs ? "NOT_RUNNING" : cancelled ? "CANCELLED" : now < chartAt ? "NOT_PREPARED" : now >= istToEpoch(q.startDate, last.arrival ?? "23:59", last.dayOffset) ? "COMPLETED" : "PREPARED";
  const name = (code: string) => getStation(code)?.name ?? code;
  const base = {
    train: { id: train.id, number: train.number, name: train.name, from: first.code, fromName: name(first.code), to: last.code, toName: name(last.code), departure: first.departure },
    startDate: q.startDate,
    state: state as "NOT_RUNNING" | "CANCELLED" | "NOT_PREPARED" | "COMPLETED" | "PREPARED",
    chartAt,
    at: now,
  };
  const none = { ...base, classes: [] as { classCode: TrainClass; className: string; vacant: number }[], classCode: null as TrainClass | null, coaches: [] as ReturnType<typeof vacantByCoach>, kept: 0, book: null as { from: string; to: string; date: string } | null };
  if (state !== "PREPARED") return none;

  const list = TRAIN_CLASSES.filter((c) => train.classes[c]);
  const refs = list.flatMap((c) => (["GN", "TQ"] as const).map((quota) => db().collection("trainInventory").doc(trainInventoryId(train.id, q.startDate, c, quota))));
  const snaps = await db().getAll(...refs);
  const byClass = list.map((c, i) => {
    const invs = [inventoryFromSnap(snaps[i * 2], train, q.startDate, c, true, "GN", now), inventoryFromSnap(snaps[i * 2 + 1], train, q.startDate, c, true, "TQ", now)];
    return { c, coaches: vacantByCoach(c, invs), kept: invs.reduce((n, x) => n + (x.blocked ?? 0) + x.rac, 0) };
  });
  const chosen = byClass.find((x) => x.c === q.classCode) ?? byClass.find((x) => x.coaches.length) ?? byClass[0];
  // Where a current booking could still start: the first station the train has not left yet.
  const rules = cachedSettings().booking;
  const next = train.stops.slice(0, -1).find((s) => s.departure && currentBookingClosesAt(istToEpoch(q.startDate, s.departure, s.dayOffset), rules) > now);
  return {
    ...none,
    classes: byClass.map((x) => ({ classCode: x.c, className: TRAIN_CLASS_NAMES[x.c], vacant: x.coaches.reduce((n, k) => n + k.berths.length, 0) })),
    classCode: chosen?.c ?? null,
    coaches: chosen?.coaches ?? [],
    kept: chosen?.kept ?? 0,
    book: rules.currentBooking && next ? { from: next.code, to: last.code, date: addDays(q.startDate, next.dayOffset) } : null,
  };
}
