import { createHash } from "node:crypto";
import { catalog, memo } from "../lib/catalogCache";
import { FieldValue, type DocumentReference, type DocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { cachedSettings, getSettings } from "../lib/settings";
import { getRetimeFrom } from "../lib/timetable";
import {
  addDays,
  getStation,
  istToEpoch,
  STATIONS,
  isTatkalClass,
  runsOn,
  tatkalChargePaise,
  tatkalClosesAt,
  tatkalOpensAt,
  tatkalSplit,
  tatkalStatusOf,
  heldTotal,
  HELD_QUOTAS,
  HELD_QUOTA_NAMES,
  isHeldQuota,
  premiumChargePaise,
  premiumPct,
  PUBLIC_HELD_QUOTAS,
  quotaCounts,
  quotaOffered,
  quotaTargets,
  stockOf,
  type HeldQuota,
  type QuotaCounts,
  trainTatkalRules,
  type TrainTatkalRules,
  TATKAL_WL_QUOTA,
  smartFare,
  type SmartFareRules,
  todayIST,
  trainSegmentFarePaise,
  TRAIN_CLASSES,
  type AvailabilityStatus,
  type ClassAvailability,
  type Quota,
  type TatkalAvailability,
  type Train,
  type TrainClass,
  type TrainSearchResult,
  type TrainStop,
  isAfterChart,
  currentBookingClosesAt,
  trainForJourney,
  type BerthRule,
} from "../shared";
import { addChances } from "./waitlistChance";
import { freeOnLeg, occupyBerth, pickForRule, quotaFree, vacateBerth, type Berth, type Leg, type PassengerAllocation, type TrainInventoryState } from "./berths";

export const WL_QUOTA = 40;
const RAC_CLASSES: TrainClass[] = ["SL", "3A", "3E", "2A"];

export function racQuota(cls: TrainClass, capacity: number): number {
  return RAC_CLASSES.includes(cls) ? Math.max(2, Math.round(capacity * 0.08)) : 0;
}

export {
  COACH_PREFIX,
  PER_COACH,
  berthSeq,
  freeOnLeg,
  handOverToGeneral,
  sellableCapacity,
  simulatedBerth,
  takeBerth,
  type Berth,
  type Leg,
  type PassengerAllocation,
  type TrainInventoryState,
} from "./berths";

export const trainInventoryId = (trainId: string, startDate: string, cls: TrainClass, quota: Quota = "GN") =>
  quota === "TQ" ? `${trainId}_${startDate}_${cls}_TQ` : `${trainId}_${startDate}_${cls}`;

const racLimitOf = (inv: TrainInventoryState, cls: TrainClass) => inv.racLimit ?? racQuota(cls, inv.capacity);
const wlLimitOf = (inv: TrainInventoryState) => inv.wlLimit ?? WL_QUOTA;
export const scheduleId = (mode: "train" | "bus", entityId: string, date: string) => `${mode}_${entityId}_${date}`;

/** Deterministic SIMULATED baseline occupancy so demo availability varies realistically by date. */
export function simulatedBaseline(trainId: string, startDate: string, cls: TrainClass, capacity: number, quota: Quota = "GN") {
  const h = createHash("sha1").update(quota === "TQ" ? `${trainId}|${startDate}|${cls}|TQ` : `${trainId}|${startDate}|${cls}`).digest();
  const frac = 0.3 + (h[0] / 255) * 0.85; // 30%–115% demand
  const demand = Math.round(capacity * frac);
  const booked = Math.min(capacity, demand);
  let overflow = Math.max(0, demand - capacity);
  const rq = quota === "TQ" ? 0 : racQuota(cls, capacity);
  const rac = Math.min(rq, overflow);
  overflow -= rac;
  const wl = Math.min(quota === "TQ" ? TATKAL_WL_QUOTA : WL_QUOTA, overflow);
  return { booked, rac, wl };
}

/** Tatkal rules for a train (defaults from Admin → Tatkal, then the train's own changes). */
export const tatkalRulesFor = (train: Train): TrainTatkalRules => trainTatkalRules(cachedSettings().tatkal.train, train);

/** Berths each quota keeps back in a class on a run nobody has booked yet (Admin → Quotas). */
export const plannedQuotas = (train: Train, cls: TrainClass, capacity: number): QuotaCounts => quotaTargets(cachedSettings().quotas, cls, capacity, isTatkalClass(cls, tatkalRulesFor(train)));

/** Departure from the origin station for a run, as an epoch. */
export const runDepartureEpoch = (train: Train, startDate: string) => istToEpoch(startDate, train.stops[0]?.departure ?? "00:00");

/**
 * Inventory of one class (General or Tatkal) for a run. When nothing is stored yet the class is split by the
 * Tatkal percentage: berths 1…General for General, the rest for Tatkal. Once Tatkal closes (`releaseAt`), a run
 * with nothing stored has no Tatkal quota left, so General gets the whole class.
 */
export function inventoryFromSnap(
  snap: DocumentSnapshot | undefined,
  train: Train,
  startDate: string,
  cls: TrainClass,
  scheduleOpen: boolean,
  bookingQuota: Quota = "GN",
  now = Date.now(),
): TrainInventoryState {
  const quota = stockOf(bookingQuota);
  // Not stored: what is needed to compare journeys when berths are sold stretch by stretch.
  const route = { stops: train.stops.map((x) => x.code), segmentWise: cachedSettings().booking.segmentWise };
  const classCapacity = train.classes[cls]?.capacity ?? 0;
  const rules = tatkalRulesFor(train);
  const releaseAt = tatkalClosesAt(runDepartureEpoch(train, startDate), rules);
  const released = now >= releaseAt;
  const split = tatkalSplit(classCapacity, isTatkalClass(cls, rules) ? rules.quotaPercent : 0);
  const limits = quota === "TQ" ? { ...route, quota, racLimit: 0, wlLimit: rules.waitlistLimit } : { ...route, quota };
  const d = snap?.exists ? (snap.data() as Partial<TrainInventoryState>) : undefined;
  if (d) {
    return {
      ...limits,
      booked: d.booked ?? 0,
      rac: d.rac ?? 0,
      wl: d.wl ?? 0,
      nextBerthSeq: d.nextBerthSeq ?? d.booked ?? 0,
      freeBerths: Array.isArray(d.freeBerths) ? d.freeBerths : [],
      sold: Array.isArray(d.sold) ? d.sold : [],
      ...(d.handedOver ? { handedOver: d.handedOver } : {}),
      // Runs sold before these quotas were switched on keep no berths for them until an admin saves the quotas.
      ...(quota === "GN" ? { quotaHeld: quotaCounts(d.tatkalReleased ? {} : d.quotaHeld), quotaSold: quotaCounts(d.quotaSold) } : {}),
      nextQueueSeq: d.nextQueueSeq ?? 0,
      blocked: d.blocked ?? 0,
      // Stored before the Tatkal split existed: General had the whole class, Tatkal 10% extra.
      capacity: d.capacity ?? (quota === "TQ" ? Math.max(4, Math.round(classCapacity * 0.1)) : classCapacity),
      bookingOpen: scheduleOpen && d.bookingOpen !== false,
      exists: true,
      ...(d.berthLimit !== undefined ? { berthLimit: d.berthLimit } : {}),
      releaseAt: d.releaseAt ?? releaseAt,
      tatkalReleased: d.tatkalReleased ?? false,
    };
  }
  if (quota === "TQ") {
    // Tatkal berths are numbered after General's, within the class.
    const capacity = released ? 0 : split.tatkal;
    return { ...limits, booked: 0, rac: 0, wl: 0, nextBerthSeq: split.general, berthLimit: classCapacity, freeBerths: [], nextQueueSeq: 0, capacity, bookingOpen: scheduleOpen, exists: false, releaseAt, tatkalReleased: released };
  }
  // Demo trains start with simulated occupancy; Surya services start empty and fill only with real bookings.
  const capacity = released ? classCapacity : split.general;
  const b = train.isDemo ? simulatedBaseline(train.id, startDate, cls, capacity, quota) : { booked: 0, rac: 0, wl: 0 };
  const held = quotaCounts();
  if (!released && !b.rac && !b.wl) {
    let room = capacity - b.booked;
    const plan = plannedQuotas(train, cls, capacity);
    for (const q of HELD_QUOTAS) room -= held[q] = Math.min(room, plan[q]);
  }
  return { ...limits, ...b, quotaHeld: held, quotaSold: quotaCounts(), nextBerthSeq: b.booked, berthLimit: capacity, freeBerths: [], nextQueueSeq: 0, capacity, bookingOpen: scheduleOpen, exists: false, releaseAt, tatkalReleased: released };
}

/** Availability for a journey (the whole route when no journey is given). */
export function availabilityOf(inv: TrainInventoryState, cls: TrainClass, leg?: Leg): { status: AvailabilityStatus; count: number } {
  if (!inv.bookingOpen) return { status: "BOOKING_CLOSED", count: 0 };
  const free = freeOnLeg(inv, leg);
  if (free > 0) return { status: "AVAILABLE", count: free };
  if (inv.rac < racLimitOf(inv, cls)) return { status: "RAC", count: inv.rac + 1 };
  if (inv.wl < wlLimitOf(inv)) return { status: "WAITLIST", count: inv.wl + 1 };
  return { status: "NOT_AVAILABLE", count: 0 };
}

/**
 * Berths that can be sold after the chart: vacant ones, less one for every RAC passenger, who has first claim on
 * them, and less the ones held back by staff.
 */
export const currentBookingFree = (inv: TrainInventoryState, leg?: Leg) => Math.max(0, freeOnLeg(inv, leg) - inv.rac);

/** Availability after the chart (General quota): confirmed berths only, until booking closes shortly before departure. */
export function currentBookingAvailability(inv: TrainInventoryState, leg: Leg, departureEpoch: number, now: number): { status: AvailabilityStatus; count: number } {
  const rules = cachedSettings().booking;
  if (!inv.bookingOpen || !rules.currentBooking || now >= currentBookingClosesAt(departureEpoch, rules)) return { status: "BOOKING_CLOSED", count: 0 };
  const count = currentBookingFree(inv, leg);
  return count > 0 ? { status: "AVAILABLE", count } : { status: "NOT_AVAILABLE", count: 0 };
}

export async function loadTrain(trainId: string, tx?: Transaction): Promise<Train> {
  const ref = db().collection("trains").doc(trainId);
  const snap = tx ? await tx.get(ref) : await ref.get();
  if (!snap.exists) fail("not-found", "Train not found.");
  const t = { id: snap.id, ...(snap.data() as Omit<Train, "id">) };
  return t;
}

export function segment(train: Train, from: string, to: string): { a: TrainStop; b: TrainStop; ai: number; bi: number } | null {
  const ai = train.stops.findIndex((s) => s.code === from);
  const bi = train.stops.findIndex((s) => s.code === to);
  if (ai < 0 || bi < 0 || bi <= ai) return null;
  return { a: train.stops[ai], b: train.stops[bi], ai, bi };
}

/**
 * Per-passenger fare for a segment with Surya Smart Fare applied (distance and days to departure).
 * Used by search, checkout quotes and bookings so the price shown is the price charged.
 */
export function smartTrainFare(train: Train, cls: TrainClass, from: string, to: string, departureEpoch: number, now: number, rules: SmartFareRules) {
  const base = trainSegmentFarePaise(train, cls, from, to);
  const seg = segment(train, from, to);
  const km = seg ? seg.b.distanceKm - seg.a.distanceKm : 0;
  return smartFare(base, { km, departureDate: todayIST(departureEpoch), now }, rules);
}

/** Departure/arrival epochs for a journey that boards at `a` on `journeyDate`. */
export function journeyTimes(train: Train, a: TrainStop, b: TrainStop, journeyDate: string) {
  const startDate = addDays(journeyDate, -a.dayOffset);
  const departureEpoch = istToEpoch(startDate, a.departure!, a.dayOffset);
  const arrivalEpoch = istToEpoch(startDate, b.arrival!, b.dayOffset);
  return { startDate, departureEpoch, arrivalEpoch, durationMin: Math.round((arrivalEpoch - departureEpoch) / 60000) };
}

export function sameCityCodes(code: string): string[] {
  const st = getStation(code);
  if (!st) return [code];
  return STATIONS.filter((s) => s.city === st.city).map((s) => s.code);
}

export async function scheduleOpenMap(keys: string[]): Promise<Map<string, boolean>> {
  const m = new Map<string, boolean>();
  if (!keys.length) return m;
  const refs = keys.map((k) => db().collection("schedules").doc(k));
  const snaps = await db().getAll(...refs);
  snaps.forEach((s, i) => m.set(keys[i], !(s.exists && (s.data()?.bookingOpen === false || s.data()?.cancelled === true))));
  return m;
}

export async function buildResults(
  trains: Train[],
  matches: { train: Train; from: string; to: string }[],
  journeyDate: string,
  now: number,
  bookingWindowDays: number,
): Promise<TrainSearchResult[]> {
  void trains;
  const retimeFrom = await getRetimeFrom();
  const rows: { m: (typeof matches)[number]; times: ReturnType<typeof journeyTimes>; seg: NonNullable<ReturnType<typeof segment>> }[] = [];
  for (const match of matches) {
    // Times as this trip runs (the faster Express timetable once it is switched on for the trip's start date).
    const m = { ...match, train: trainForJourney(match.train, match.from, journeyDate, retimeFrom) };
    const seg = segment(m.train, m.from, m.to);
    if (!seg) continue; // a run from before the train got one of these stations
    const times = journeyTimes(m.train, seg.a, seg.b, journeyDate);
    if (!runsOn(m.train, times.startDate)) continue;
    rows.push({ m, times, seg });
  }
  const invRefs: { key: string; ref: FirebaseFirestore.DocumentReference }[] = [];
  for (const r of rows)
    for (const cls of TRAIN_CLASSES)
      if (r.m.train.classes[cls]) {
        const key = trainInventoryId(r.m.train.id, r.times.startDate, cls);
        invRefs.push({ key, ref: db().collection("trainInventory").doc(key) });
        // Tatkal inventory is only read once the Tatkal window has opened.
        if (isTatkalClass(cls) && now >= tatkalOpensAt(r.times.startDate, cls)) {
          const tk = trainInventoryId(r.m.train.id, r.times.startDate, cls, "TQ");
          invRefs.push({ key: tk, ref: db().collection("trainInventory").doc(tk) });
        }
      }
  const invSnaps = invRefs.length ? await db().getAll(...invRefs.map((x) => x.ref)) : [];
  const invMap = new Map(invSnaps.map((s, i) => [invRefs[i].key, s]));
  const schedules = await scheduleOpenMap(rows.map((r) => scheduleId("train", r.m.train.id, r.times.startDate)));
  const lastBookable = addDays(todayIST(now), bookingWindowDays);
  const { smartFare: rules } = await getSettings();

  const results = rows.map(({ m, times, seg }): TrainSearchResult => {
    const departed = times.departureEpoch <= now;
    const open = !departed && journeyDate <= lastBookable && (schedules.get(scheduleId("train", m.train.id, times.startDate)) ?? true);
    const classes: ClassAvailability[] = TRAIN_CLASSES.filter((c) => m.train.classes[c]).map((cls) => {
      const inv = inventoryFromSnap(invMap.get(trainInventoryId(m.train.id, times.startDate, cls)), m.train, times.startDate, cls, open, "GN", now);
      const chartPrepared = !departed && isAfterChart(times.departureEpoch, now);
      const av = chartPrepared ? currentBookingAvailability(inv, m, times.departureEpoch, now) : availabilityOf(inv, cls, m);
      const current = chartPrepared && av.status === "AVAILABLE" ? { currentBooking: { closesAtEpoch: currentBookingClosesAt(times.departureEpoch, cachedSettings().booking) } } : {};
      const bookedPct = inv.capacity > 0 ? Math.min(100, Math.round((inv.booked / inv.capacity) * 100)) : 0;
      const sf = smartTrainFare(m.train, cls, m.from, m.to, times.departureEpoch, now, rules);
      const farePaise = sf.farePaise;
      const out: ClassAvailability = { classCode: cls, ...av, farePaise, simulated: m.train.isDemo, bookedPct, ...(chartPrepared ? { chartPrepared } : {}), ...current, ...(sf.pct ? { smartFare: { pct: sf.pct, reasons: sf.reasons } } : {}) };
      const tr = tatkalRulesFor(m.train);
      if (isTatkalClass(cls, tr)) {
        const opensAtEpoch = tatkalOpensAt(times.startDate, cls, tr);
        const closesAtEpoch = tatkalClosesAt(runDepartureEpoch(m.train, times.startDate), tr);
        const charge = tatkalChargePaise(cls, farePaise, tr);
        const tinv = inventoryFromSnap(invMap.get(trainInventoryId(m.train.id, times.startDate, cls, "TQ")), m.train, times.startDate, cls, open, "TQ", now);
        const free = freeOnLeg(tinv, m);
        let tav: { status: ClassAvailability["status"]; count: number };
        if (!open || now >= closesAtEpoch || tinv.tatkalReleased) tav = { status: "BOOKING_CLOSED", count: 0 };
        else if (now < opensAtEpoch) tav = { status: "NOT_OPEN_YET", count: free };
        else tav = availabilityOf(tinv, cls, m);
        const tatkalStatus = tatkalStatusOf({ now, opensAtEpoch, closesAtEpoch, open: open && !tinv.tatkalReleased, free, total: tinv.capacity, waitlistOpen: tinv.wl < tr.waitlistLimit });
        const tatkal: TatkalAvailability = {
          ...tav,
          farePaise: farePaise + charge,
          tatkalChargePaise: charge,
          opensAtEpoch,
          closesAtEpoch,
          quota: tinv.capacity,
          free,
          tatkalStatus,
          maxPassengers: tr.maxPassengers,
          simulated: m.train.isDemo,
        };
        out.tatkal = tatkal;
      }
      const quotas = quotaAvailability(m.train, cls, inv, { startDate: times.startDate, farePaise, open, now });
      if (quotas) out.quotas = quotas;
      return out;
    });
    return {
      trainId: m.train.id,
      number: m.train.number,
      name: m.train.name,
      type: m.train.type,
      from: m.from,
      to: m.to,
      departure: seg.a.departure!,
      arrival: seg.b.arrival!,
      departureEpoch: times.departureEpoch,
      arrivalEpoch: times.arrivalEpoch,
      durationMin: times.durationMin,
      distanceKm: seg.b.distanceKm - seg.a.distanceKm,
      runningDays: m.train.runningDays,
      startDate: times.startDate,
      journeyDate,
      classes,
      isDemo: m.train.isDemo,
      featured: m.train.featured === true,
      provider: m.train.provider,
    };
  });
  await addChances(results, now);
  return results;
}

// Search results are shared for 20 s: availability refreshes often enough while keeping Firestore reads low.
const searchMemo = memo<TrainSearchResult[]>(20_000);

export function searchTrains(q: { from: string; to: string; date: string; classCode?: TrainClass }, now: number, bookingWindowDays: number) {
  return searchMemo(`${q.from}|${q.to}|${q.date}|${q.classCode ?? ""}|${bookingWindowDays}`, () => searchTrainsNow(q, now, bookingWindowDays), now);
}

/** Trains that stop at exactly these stations, in this order (boarding stop must have a departure). */
export function matchTrains(all: Train[], fromCodes: string[], toCodes: Set<string>, classCode?: TrainClass) {
  const trains = all.filter((t) => t.active && t.stationCodes?.some((c) => fromCodes.includes(c)));
  const matches: { train: Train; from: string; to: string }[] = [];
  for (const train of trains) {
    const fromStop = train.stops.find((s) => fromCodes.includes(s.code) && s.departure);
    if (!fromStop) continue;
    const fi = train.stops.indexOf(fromStop);
    const toStop = train.stops.slice(fi + 1).find((s) => toCodes.has(s.code));
    if (!toStop) continue;
    if (classCode && !train.classes[classCode]) continue;
    matches.push({ train, from: fromStop.code, to: toStop.code });
  }
  return { trains, matches };
}

/**
 * When no train runs between the exact stations searched, the other stations of the same cities that do have
 * trains (e.g. no train stops at Kengeri for Byndoor, but 16 run from KSR Bengaluru). Offered as a separate
 * search, never mixed into the results.
 */
export async function nearbyTrainStations(q: { from: string; to: string; classCode?: TrainClass }, now: number): Promise<{ from: string; to: string; trains: number }[]> {
  const fromSt = getStation(q.from);
  const toSt = getStation(q.to);
  if (!fromSt || !toSt || fromSt.city === toSt.city) return [];
  const today = todayIST(now);
  const all = ((await catalog<Omit<Train, "id">>("trains", now)) as Train[]).filter((t) => !t.serviceEndDate || t.serviceEndDate >= today);
  const { matches } = matchTrains(all, sameCityCodes(q.from), new Set(sameCityCodes(q.to)), q.classCode);
  const counts = new Map<string, number>();
  for (const m of matches) counts.set(`${m.from}|${m.to}`, (counts.get(`${m.from}|${m.to}`) ?? 0) + 1);
  return [...counts.entries()]
    .map(([k, trains]) => ({ from: k.split("|")[0]!, to: k.split("|")[1]!, trains }))
    .sort((a, b) => b.trains - a.trains)
    .slice(0, 4);
}

async function searchTrainsNow(q: { from: string; to: string; date: string; classCode?: TrainClass }, now: number, bookingWindowDays: number) {
  // Only trains that stop at the stations searched: a search from Kengeri must not list trains that leave from
  // KSR Bengaluru and never call at Kengeri. Other stations in the same city are offered separately.
  const fromCodes = [q.from];
  const toCodes = new Set([q.to]);
  const all = await catalog<Omit<Train, "id">>("trains", now);
  const { trains, matches } = matchTrains(all as Train[], fromCodes, toCodes, q.classCode);
  const results = await buildResults(trains, matches, q.date, now, bookingWindowDays);
  // Featured (flagship) trains first, then by departure.
  return results.sort((a, b) => Number(b.featured === true) - Number(a.featured === true) || a.departureEpoch - b.departureEpoch);
}

/** What each quota customers can book has left in a class; undefined when none is offered. */
function quotaAvailability(train: Train, cls: TrainClass, inv: TrainInventoryState, a: { startDate: string; farePaise: number; open: boolean; now: number }): ClassAvailability["quotas"] {
  const s = cachedSettings().quotas;
  const tr = tatkalRulesFor(train);
  const out: NonNullable<ClassAvailability["quotas"]> = {};
  const closed = !a.open || !inv.bookingOpen || !!inv.tatkalReleased || a.now >= tatkalClosesAt(runDepartureEpoch(train, a.startDate), tr);
  for (const q of PUBLIC_HELD_QUOTAS) {
    if (!quotaOffered(s, q, cls) || (q === "PT" && !isTatkalClass(cls, tr))) continue;
    const count = quotaFree(inv, q);
    const opensAtEpoch = q === "PT" ? tatkalOpensAt(a.startDate, cls, tr) : undefined;
    const pct = q === "PT" ? premiumPctOf(inv) : 0;
    out[q] = {
      status: closed ? "BOOKING_CLOSED" : opensAtEpoch && a.now < opensAtEpoch ? "NOT_OPEN_YET" : count > 0 ? "AVAILABLE" : "NOT_AVAILABLE",
      count: closed ? 0 : count,
      farePaise: a.farePaise + premiumChargePaise(a.farePaise, pct),
      maxPassengers: s.quotas[q].maxPassengers,
      ...(opensAtEpoch ? { premiumPct: pct, opensAtEpoch } : {}),
    };
  }
  return Object.keys(out).length ? out : undefined;
}

/** Percent the next Premium Tatkal booking on this run adds to the fare. */
export const premiumPctOf = (inv: TrainInventoryState) => premiumPct(cachedSettings().quotas.premium, inv.quotaSold?.PT ?? 0, (inv.quotaSold?.PT ?? 0) + (inv.quotaHeld?.PT ?? 0));

export const cnfLabel = (b: Berth) => `CNF / ${b.coach} / ${b.berth} / ${b.berthType}`;
export const wlPrefixOf = (inv: Pick<TrainInventoryState, "quota">) => (inv.quota === "TQ" ? "TQWL" : "WL");

export interface AllocateOptions {
  /** Stations the passengers travel between (the whole route when missing). */
  leg?: Leg;
  /** Berth preference of each passenger, in the same order as the ages. */
  prefs?: (string | undefined)[];
  rule?: BerthRule;
}

/** Allocates passengers against the inventory state (mutates `inv`). Throws if the class is full or `rule` can't be met. */
export function allocatePassengers(inv: TrainInventoryState, cls: TrainClass, ages: number[], childFreeAge: number, opts: AllocateOptions = {}): PassengerAllocation[] {
  const rq = racLimitOf(inv, cls);
  const wlLimit = wlLimitOf(inv);
  const wlPrefix = wlPrefixOf(inv);
  const needBerth = ages.map((_, i) => i).filter((i) => ages[i]! >= childFreeAge);
  const berths = pickForRule(inv, cls, needBerth.map((i) => opts.prefs?.[i]), opts.leg ?? { from: "", to: "" }, opts.rule ?? "NONE");
  return ages.map((age) => {
    if (age < childFreeAge) return { status: "CHILD_NO_BERTH", label: "Child – no berth" };
    const seq = berths.shift();
    if (seq !== undefined) {
      const b = occupyBerth(inv, cls, seq, opts.leg);
      const label = cnfLabel(b);
      return { status: "CNF", label, bookingLabel: label, ...b };
    }
    if (inv.rac < rq) {
      inv.rac++;
      inv.nextQueueSeq = (inv.nextQueueSeq ?? 0) + 1;
      const label = `RAC ${inv.rac}`;
      return { status: "RAC", label, bookingLabel: label, position: inv.rac, queueSeq: inv.nextQueueSeq };
    }
    if (inv.wl < wlLimit) {
      inv.wl++;
      inv.nextQueueSeq = (inv.nextQueueSeq ?? 0) + 1;
      const label = `${wlPrefix} ${inv.wl}`;
      return { status: "WL", label, bookingLabel: label, position: inv.wl, queueSeq: inv.nextQueueSeq };
    }
    return fail("resource-exhausted", "No seats, RAC or waitlist available in this class for the selected date.");
  });
}

/**
 * Allocates passengers in the quota they booked. Quotas kept back within General sell confirmed berths only, from
 * their own share. `late`: a payment that arrived after the hold expired may also use berths General has free.
 */
export function allocateInQuota(inv: TrainInventoryState, cls: TrainClass, quota: Quota, ages: number[], childFreeAge: number, opts: AllocateOptions = {}, late = false): PassengerAllocation[] {
  if (!isHeldQuota(quota)) return allocatePassengers(inv, cls, ages, childFreeAge, opts);
  const need = ages.filter((a) => a >= childFreeAge).length;
  const free = quotaFree(inv, quota);
  if (free < need && !late)
    fail("resource-exhausted", free ? `Only ${free} ${HELD_QUOTA_NAMES[quota]} berth${free === 1 ? " is" : "s are"} left in ${cls}. Book fewer passengers, or choose General.` : `The ${HELD_QUOTA_NAMES[quota]} quota is full in ${cls}. Choose General or another class.`);
  const held = inv.quotaHeld?.[quota] ?? 0;
  const own = Math.min(need, held);
  const before = inv.booked;
  inv.quotaHeld = { ...quotaCounts(inv.quotaHeld), [quota]: held - own };
  const out = allocatePassengers(inv, cls, ages, childFreeAge, {
    ...opts,
    prefs: quota === "SS" ? ages.map((_, i) => (opts.prefs?.[i] && opts.prefs[i] !== "NO_PREF" ? opts.prefs[i] : "LOWER")) : opts.prefs,
    rule: opts.rule && opts.rule !== "NONE" ? opts.rule : "CONFIRMED",
  });
  // A passenger given a free stretch of a berth already in use doesn't use up one of the quota's own berths.
  inv.quotaHeld[quota] = held - Math.min(own, inv.booked - before);
  inv.quotaSold = { ...quotaCounts(inv.quotaSold), [quota]: (inv.quotaSold?.[quota] ?? 0) + need };
  return out;
}

/** Gives back passengers' places; berths of a quota that is still open return to that quota. */
export function releaseInQuota(inv: TrainInventoryState, quota: Quota, allocations: PassengerAllocation[], leg: Leg | undefined, now: number): void {
  const before = inv.booked;
  releaseAllocations(inv, allocations, leg);
  if (!isHeldQuota(quota)) return;
  const count = allocations.filter((a) => a.status === "CNF").length;
  inv.quotaSold = { ...quotaCounts(inv.quotaSold), [quota]: Math.max(0, (inv.quotaSold?.[quota] ?? 0) - count) };
  const open = !inv.tatkalReleased && now < (inv.releaseAt ?? 0) && cachedSettings().quotas.quotas[quota].enabled;
  if (open) inv.quotaHeld = { ...quotaCounts(inv.quotaHeld), [quota]: (inv.quotaHeld?.[quota] ?? 0) + Math.max(0, before - inv.booked) };
}

/** Changes how many berths quotas keep on a run: never a berth already sold, and none while passengers are waiting. Returns whether any went back to General. */
export function applyQuotaPlan(inv: TrainInventoryState, plan: QuotaCounts): { changed: boolean; freed: boolean } {
  const held = quotaCounts(inv.quotaHeld);
  const want = (q: HeldQuota) => Math.max(0, plan[q] - (inv.quotaSold?.[q] ?? 0));
  const before = { ...held };
  for (const q of HELD_QUOTAS) held[q] = Math.min(held[q], want(q));
  let room = inv.rac || inv.wl ? 0 : Math.max(0, inv.capacity - (inv.blocked ?? 0) - inv.booked - heldTotal(held));
  for (const q of HELD_QUOTAS) {
    const add = Math.min(room, want(q) - held[q]);
    held[q] += add;
    room -= add;
  }
  inv.quotaHeld = held;
  return { changed: HELD_QUOTAS.some((q) => held[q] !== before[q]), freed: HELD_QUOTAS.some((q) => held[q] < before[q]) };
}

/** Gives back the berths, RAC and waitlist places of passengers who travelled on `leg`. */
export function releaseAllocations(inv: TrainInventoryState, allocations: PassengerAllocation[], leg?: Leg): void {
  for (const a of allocations) {
    if (a.status === "CNF") {
      if (a.coach && a.berth) vacateBerth(inv, { coach: a.coach, berth: a.berth, berthType: a.berthType ?? "" }, leg);
      else inv.booked = Math.max(0, inv.booked - 1);
    } else if (a.status === "RAC") inv.rac = Math.max(0, inv.rac - 1);
    else if (a.status === "WL") inv.wl = Math.max(0, inv.wl - 1);
  }
}

/** Stores the inventory of one class and quota (inside a transaction). */
export function writeTrainInventory(tx: Transaction, ref: DocumentReference, trainId: string, startDate: string, cls: TrainClass, inv: TrainInventoryState, bookingQuota: Quota = "GN", extra: Record<string, unknown> = {}) {
  const quota = stockOf(bookingQuota);
  tx.set(
    ref,
    {
      trainId,
      startDate,
      classCode: cls,
      quota,
      capacity: inv.capacity,
      booked: inv.booked,
      rac: inv.rac,
      wl: inv.wl,
      nextBerthSeq: inv.nextBerthSeq,
      freeBerths: inv.freeBerths ?? [],
      sold: inv.sold ?? [],
      nextQueueSeq: inv.nextQueueSeq ?? 0,
      blocked: inv.blocked ?? 0,
      // Every count is written, because a merge would keep the ones left out.
      ...(quota === "GN" ? { quotaHeld: quotaCounts(inv.quotaHeld), quotaSold: quotaCounts(inv.quotaSold) } : {}),
      ...(inv.handedOver ? { handedOver: inv.handedOver } : {}),
      ...(inv.berthLimit !== undefined ? { berthLimit: inv.berthLimit } : {}),
      ...(inv.releaseAt !== undefined ? { releaseAt: inv.releaseAt } : {}),
      tatkalReleased: inv.tatkalReleased ?? false,
      simulated: true,
      updatedAt: FieldValue.serverTimestamp(),
      ...extra,
    },
    { merge: true },
  );
}
