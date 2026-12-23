/** Ways to find a seat: a 30-day calendar, other trains and buses with room, and journeys with one change. */
import { catalog, memo } from "../lib/catalogCache";
import { db } from "../lib/firebase";
import { getSettings } from "../lib/settings";
import { getRetimeFrom } from "../lib/timetable";
import { fail } from "../lib/errors";
import { getBusProvider, getTrainProvider } from "../providers/registry";
import {
  addDays, CALENDAR_DAYS, CITIES, getStation, isAfterChart, MAX_CHANGE_MINUTES, runsOn, todayIST, trainForJourney,
  type Alternatives, type AvailabilityCalendar, type CalendarDay, type ClassAvailability, type Connection, type Train, type TrainClass, type TrainSearchResult,
} from "../shared";
import { availabilityOf, buildResults, currentBookingAvailability, inventoryFromSnap, journeyTimes, loadTrain, scheduleId, scheduleOpenMap, segment, smartTrainFare, trainInventoryId } from "./service";

// ───────── availability calendar ─────────

const calendarMemo = memo<AvailabilityCalendar>(60_000);

/** General quota availability and fare of one class on each of 30 days. */
export function availabilityCalendar(q: { trainId: string; from: string; to: string; classCode: TrainClass; start?: string }, now: number): Promise<AvailabilityCalendar> {
  const today = todayIST(now);
  const start = q.start && q.start > today ? q.start : today;
  return calendarMemo(`${q.trainId}|${q.from}|${q.to}|${q.classCode}|${start}`, () => calendarNow({ ...q, start }, now), now);
}

async function calendarNow(q: { trainId: string; from: string; to: string; classCode: TrainClass; start: string }, now: number): Promise<AvailabilityCalendar> {
  const [base, retimeFrom, { fees, smartFare }] = await Promise.all([loadTrain(q.trainId), getRetimeFrom(), getSettings()]);
  if (!base.active) fail("not-found", "Train not found.");
  if (!base.classes[q.classCode]) fail("invalid-argument", "This class is not available on the selected train.");
  if (!segment(base, q.from, q.to)) fail("invalid-argument", "Invalid journey for this train.");
  const lastBookable = addDays(todayIST(now), fees.bookingWindowDays);
  const dates = Array.from({ length: CALENDAR_DAYS }, (_, i) => addDays(q.start, i));
  const days = dates.map((date) => {
    const train = trainForJourney(base, q.from, date, retimeFrom);
    // A run from before the train's stations changed may not call at both.
    const seg = segment(train, q.from, q.to);
    const any = seg ?? segment(base, q.from, q.to)!;
    const times = journeyTimes(train, any.a, any.b, date);
    return { date, train, times, runs: !!seg && runsOn(train, times.startDate), wanted: date <= lastBookable && times.departureEpoch > now };
  });
  const open = days.filter((d) => d.runs && d.wanted);
  const [invs, schedules] = await Promise.all([
    open.length ? db().getAll(...open.map((d) => db().collection("trainInventory").doc(trainInventoryId(base.id, d.times.startDate, q.classCode)))) : [],
    scheduleOpenMap(open.map((d) => scheduleId("train", base.id, d.times.startDate))),
  ]);
  const leg = { from: q.from, to: q.to };
  return {
    classCode: q.classCode,
    start: q.start,
    lastBookable,
    days: days.map((d): CalendarDay => {
      if (!d.runs) return { date: d.date, status: "NOT_RUNNING", count: 0 };
      if (!d.wanted) return { date: d.date, status: d.date > lastBookable ? "NOT_OPEN_YET" : "BOOKING_CLOSED", count: 0 };
      const inv = inventoryFromSnap(invs[open.indexOf(d)], d.train, d.times.startDate, q.classCode, schedules.get(scheduleId("train", base.id, d.times.startDate)) ?? true, "GN", now);
      const av = isAfterChart(d.times.departureEpoch, now) ? currentBookingAvailability(inv, leg, d.times.departureEpoch, now) : availabilityOf(inv, q.classCode, leg);
      return { date: d.date, ...av, farePaise: smartTrainFare(d.train, q.classCode, q.from, q.to, d.times.departureEpoch, now, smartFare).farePaise };
    }),
  };
}

// ───────── other trains and buses ─────────

const plain = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, "").trim();
/** The bus city a railway station is in, when Surya buses serve it. */
export function busCityOf(station: string): string | null {
  const st = getStation(station);
  if (!st) return null;
  return CITIES.find((c) => plain(c.name) === plain(st.city) || plain(c.name) === plain(st.name))?.id ?? null;
}

const roomFor = (c: ClassAvailability, n: number) => c.status === "AVAILABLE" && c.count >= n;

/** Surya trains (that day and the next) and buses (that day) with confirmed places for everyone. */
export async function findAlternatives(q: { from: string; to: string; date: string; trainId?: string; classCode?: TrainClass; passengers: number }, now: number): Promise<Alternatives> {
  const next = addDays(q.date, 1);
  const a = busCityOf(q.from);
  const b = busCityOf(q.to);
  const [same, later, buses] = await Promise.all([
    getTrainProvider().searchTrains({ from: q.from, to: q.to, date: q.date }, now),
    getTrainProvider().searchTrains({ from: q.from, to: q.to, date: next }, now),
    a && b && a !== b ? getBusProvider().searchBuses({ fromCityId: a, toCityId: b, date: q.date }, now) : [],
  ]);
  const inClass = (t: TrainSearchResult) => t.classes.some((c) => c.classCode === q.classCode);
  const trains = [...same.filter((t) => t.trainId !== q.trainId), ...later]
    .map((t) => ({ ...t, classes: t.classes.filter((c) => roomFor(c, q.passengers)) }))
    .filter((t) => t.classes.length)
    // The day asked for first, then trains with the same class, then the earliest.
    .sort((x, y) => x.journeyDate.localeCompare(y.journeyDate) || Number(inClass(y)) - Number(inClass(x)) || x.departureEpoch - y.departureEpoch);
  return { trains: trains.slice(0, 4), buses: buses.filter((x) => x.seatsAvailable >= q.passengers).sort((x, y) => x.departureEpoch - y.departureEpoch).slice(0, 3) };
}

// ───────── one change ─────────

const connectionMemo = memo<Connection[]>(60_000);
const BOOKABLE = ["AVAILABLE", "RAC", "WAITLIST"];
const bookable = (t: TrainSearchResult) => t.classes.some((c) => BOOKABLE.includes(c.status));

export function findConnections(q: { from: string; to: string; date: string }, now: number): Promise<Connection[]> {
  return connectionMemo(`${q.from}|${q.to}|${q.date}`, () => connectionsNow(q, now), now);
}

async function connectionsNow(q: { from: string; to: string; date: string }, now: number): Promise<Connection[]> {
  const { booking, fees } = await getSettings();
  if (!booking.connections) return [];
  const retimeFrom = await getRetimeFrom();
  const all = ((await catalog<Omit<Train, "id">>("trains", now)) as Train[]).filter((t) => t.active);
  const minGap = booking.connectionMinMinutes * 60_000;
  const maxGap = Math.max(minGap, MAX_CHANGE_MINUTES * 60_000);

  // Second trains by the station they can be joined at.
  const onward = new Map<string, Train[]>();
  for (const t of all) {
    const end = t.stops.findIndex((s) => s.code === q.to);
    for (const s of t.stops.slice(0, Math.max(0, end))) {
      if (!s.departure) continue;
      const at = onward.get(s.code);
      if (at) at.push(t);
      else onward.set(s.code, [t]);
    }
  }
  interface Leg { train: Train; from: string; to: string; date: string; dep: number; arr: number; km: number }
  const legs = new Map<string, Leg | null>();
  const legOf = (base: Train, from: string, to: string, date: string): Leg | null => {
    const key = `${base.id}|${from}|${to}|${date}`;
    if (!legs.has(key)) {
      const train = trainForJourney(base, from, date, retimeFrom);
      const seg = segment(train, from, to);
      const times = seg?.a.departure && seg.b.arrival ? journeyTimes(train, seg.a, seg.b, date) : null;
      legs.set(key, times && runsOn(train, times.startDate) ? { train: base, from, to, date, dep: times.departureEpoch, arr: times.arrivalEpoch, km: seg!.b.distanceKm - seg!.a.distanceKm } : null);
    }
    return legs.get(key)!;
  };

  // Best change for each pair of trains: the earliest arrival, then the shortest way round.
  const best = new Map<string, { a: Leg; b: Leg }>();
  for (const first of all) {
    const start = first.stops.findIndex((s) => s.code === q.from && s.departure);
    if (start < 0) continue;
    for (const via of first.stops.slice(start + 1)) {
      const joins = via.arrival && via.code !== q.to ? onward.get(via.code) : undefined;
      const a = joins ? legOf(first, q.from, via.code, q.date) : null;
      if (!a || a.dep <= now) continue;
      const arrives = todayIST(a.arr);
      for (const second of joins!) {
        if (second.id === first.id) continue;
        for (const date of [arrives, addDays(arrives, 1)]) {
          const b = legOf(second, via.code, q.to, date);
          if (!b || b.dep - a.arr < minGap || b.dep - a.arr > maxGap) continue;
          const key = `${first.id}|${second.id}`;
          const old = best.get(key);
          if (!old || b.arr < old.b.arr || (b.arr === old.b.arr && a.km + b.km < old.a.km + old.b.km)) best.set(key, { a, b });
          break;
        }
      }
    }
  }
  const ranked = [...best.values()].sort((x, y) => x.b.arr - y.b.arr || y.a.dep - x.a.dep || x.a.km + x.b.km - (y.a.km + y.b.km));
  // A few choices from each first train, so one train doesn't fill the list.
  const perTrain = new Map<string, number>();
  const picked = ranked.filter((c) => {
    const n = (perTrain.get(c.a.train.id) ?? 0) + 1;
    perTrain.set(c.a.train.id, n);
    return n <= 2;
  }).slice(0, 12);

  const byDate = new Map<string, Leg[]>();
  for (const leg of new Set(picked.flatMap((c) => [c.a, c.b]))) byDate.set(leg.date, [...(byDate.get(leg.date) ?? []), leg]);
  const shown = new Map<string, TrainSearchResult>();
  await Promise.all(
    [...byDate].map(async ([date, list]) => {
      for (const r of await buildResults(all, list, date, now, fees.bookingWindowDays)) shown.set(`${r.trainId}|${r.from}|${r.to}|${date}`, r);
    }),
  );
  const result = (l: Leg) => shown.get(`${l.train.id}|${l.from}|${l.to}|${l.date}`);
  return picked.flatMap(({ a, b }) => {
    const [x, y] = [result(a), result(b)];
    if (!x || !y || !bookable(x) || !bookable(y)) return [];
    return [{ via: a.to, viaName: getStation(a.to)?.name ?? a.to, legs: [x, y] as [TrainSearchResult, TrainSearchResult], changeMin: Math.round((b.dep - a.arr) / 60_000), durationMin: Math.round((b.arr - a.dep) / 60_000) }];
  }).slice(0, 5);
}
