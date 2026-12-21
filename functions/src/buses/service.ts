import type { DocumentSnapshot, Transaction } from "firebase-admin/firestore";
import { catalog } from "../lib/catalogCache";
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { randomCode } from "../lib/ids";
import {
  addDays,
  busPointEpoch,
  busSegment,
  busShareRupees,
  busStops,
  busStartDateFor,
  getLayout,
  istToEpoch,
  rupeesToPaise,
  runsOn,
  seatFareRupees,
  todayIST,
  type Bus,
  type BusPoint,
  type BusSearchResult,
  type SeatLayout,
  type SeatState,
} from "../shared";
import { scheduleId } from "../trains/service";
import { busTatkalInfo } from "./tatkal";

export interface SeatHoldEntry {
  holdId: string;
  uid: string;
  expiresAt: number;
  /** "TQ" for seats reserved through Tatkal. */
  quota?: "GN" | "TQ";
}

export interface BusInventoryDoc {
  busId: string;
  date: string;
  booked: Record<string, string>; // seatId → bookingId
  holds: Record<string, SeatHoldEntry>;
  bookingOpen?: boolean;
}

export const busInventoryId = (busId: string, date: string) => `${busId}_${date}`;

export async function loadBus(busId: string, tx?: Transaction): Promise<Bus> {
  const ref = db().collection("buses").doc(busId);
  const snap = tx ? await tx.get(ref) : await ref.get();
  if (!snap.exists) fail("not-found", "Bus not found.");
  return { id: snap.id, ...(snap.data() as Omit<Bus, "id">) };
}

export function layoutOf(bus: Bus): SeatLayout {
  const l = getLayout(bus.layoutKey);
  if (!l) fail("failed-precondition", "This bus has no valid seat layout configured.");
  return l as SeatLayout;
}

export function readInventory(snap: DocumentSnapshot | undefined, busId: string, date: string): BusInventoryDoc {
  const d = snap?.exists ? (snap.data() as Partial<BusInventoryDoc>) : {};
  return { busId, date, booked: d.booked ?? {}, holds: d.holds ?? {}, bookingOpen: d.bookingOpen };
}

export function busTimes(bus: Bus, date: string) {
  const departureEpoch = istToEpoch(date, bus.departureTime);
  const arrivalEpoch = departureEpoch + bus.durationMin * 60000;
  const arrival = new Date(arrivalEpoch + 330 * 60000).toISOString().slice(11, 16);
  return { departureEpoch, arrivalEpoch, arrival };
}

export function isActiveHold(h: SeatHoldEntry | undefined, now: number): h is SeatHoldEntry {
  return !!h && h.expiresAt > now;
}

/** `tatkal`: the trip's Tatkal seats while Tatkal is active; free ones show as TATKAL (not for General booking). */
export function seatState(inv: BusInventoryDoc, seatId: string, uid: string | null, now: number, tatkal?: Set<string>): SeatState {
  if (inv.booked[seatId]) return "BOOKED";
  const h = inv.holds[seatId];
  if (isActiveHold(h, now)) return uid && h.uid === uid ? "MINE" : "HELD";
  return tatkal?.has(seatId) ? "TATKAL" : "AVAILABLE";
}

/** A seat's fare; `share` is the part of the route travelled (1 for the whole route). */
export function seatPricePaise(bus: Bus, layout: SeatLayout, seatId: string, share = 1): number {
  const seat = layout.seats.find((s) => s.id === seatId);
  if (!seat) fail("invalid-argument", `Seat ${seatId} does not exist on this bus.`);
  return rupeesToPaise(busShareRupees(seatFareRupees(bus.fares, seat!.category), share));
}

const toPoint = ({ kind: _k, ...p }: BusPoint & { kind?: string }): BusPoint => p;

/**
 * A journey on a bus between two of its cities or towns: where the passenger can board and get off, when, and the
 * share of the full fare. `runDate` is the date the bus leaves its first stop (a town reached after midnight is a
 * day later). Without from/to it is the whole route.
 */
export function busJourney(bus: Bus, runDate: string, fromCityId?: string | null, toCityId?: string | null) {
  const from = fromCityId || bus.fromCityId;
  const to = toCityId || bus.toCityId;
  const seg = busSegment(bus, from, to);
  if (!seg) return null;
  const b0 = seg.boarding[0]!;
  const d1 = seg.dropping[seg.dropping.length - 1]!;
  const departureEpoch = busPointEpoch(runDate, b0);
  const arrivalEpoch = busPointEpoch(runDate, d1);
  return {
    fromCityId: from,
    toCityId: to,
    boardingPoints: seg.boarding.map(toPoint),
    droppingPoints: seg.dropping.map(toPoint),
    fareShare: seg.fareShare,
    departure: b0.time,
    arrival: d1.time,
    departureEpoch,
    arrivalEpoch,
    durationMin: Math.round((arrivalEpoch - departureEpoch) / 60000),
  };
}

async function schedulesOpen(busIds: string[], date: string): Promise<Map<string, boolean>> {
  const m = new Map<string, boolean>();
  if (!busIds.length) return m;
  const snaps = await db().getAll(...busIds.map((id) => db().collection("schedules").doc(scheduleId("bus", id, date))));
  snaps.forEach((s, i) => m.set(busIds[i], !(s.exists && (s.data()?.bookingOpen === false || s.data()?.cancelled === true))));
  return m;
}

export async function searchBuses(q: { fromCityId: string; toCityId: string; date: string }, now: number, bookingWindowDays: number): Promise<BusSearchResult[]> {
  const all = (await catalog<Omit<Bus, "id">>("buses", now)) as Bus[];
  // Every bus that calls at both places in that order: end to end, or boarding / getting off at a town on the way.
  const legs = all
    .filter((b) => b.active && getLayout(b.layoutKey))
    .map((b) => {
      const runDate = busStartDateFor(b, q.fromCityId, q.date);
      const j = runsOn(b, runDate) ? busJourney(b, runDate, q.fromCityId, q.toCityId) : null;
      return j ? { bus: b, runDate, j } : null;
    })
    .filter((x): x is NonNullable<typeof x> => !!x);
  const buses = legs.map((l) => l.bus);
  const invSnaps = legs.length ? await db().getAll(...legs.map((l) => db().collection("busInventory").doc(busInventoryId(l.bus.id, l.runDate)))) : [];
  const open = new Map<string, boolean>();
  for (const runDate of new Set(legs.map((l) => l.runDate))) {
    const m = await schedulesOpen(legs.filter((l) => l.runDate === runDate).map((l) => l.bus.id), runDate);
    m.forEach((v, k) => open.set(k, v));
  }
  const lastBookable = addDays(todayIST(now), bookingWindowDays);
  return buses
    .map((bus, i) => {
      const layout = getLayout(bus.layoutKey)!;
      const { runDate, j } = legs[i]!;
      const inv = readInventory(invSnaps[i], bus.id, runDate);
      const isOpen = (open.get(bus.id) ?? true) && inv.bookingOpen !== false && j.departureEpoch > now && runDate <= lastBookable;
      const tk = busTatkalInfo(bus, layout, inv, runDate, now, isOpen);
      const available = layout.seats.filter((s) => seatState(inv, s.id, null, now, tk.seats) === "AVAILABLE").length;
      const minFare = Math.min(...layout.seats.map((s) => rupeesToPaise(busShareRupees(seatFareRupees(bus.fares, s.category), j.fareShare))));
      return {
        busId: bus.id,
        operatorName: bus.operatorName,
        fleetNo: bus.fleetNo,
        name: bus.name,
        acType: bus.acType,
        seatType: bus.seatType,
        fromCityId: j.fromCityId,
        toCityId: j.toCityId,
        date: runDate,
        departure: j.departure,
        arrival: j.arrival,
        departureEpoch: j.departureEpoch,
        arrivalEpoch: j.arrivalEpoch,
        durationMin: j.durationMin,
        boardingPoints: j.boardingPoints,
        droppingPoints: j.droppingPoints,
        routeFromCityId: bus.fromCityId,
        routeToCityId: bus.toCityId,
        amenities: bus.amenities,
        seatsAvailable: available,
        totalSeats: layout.seats.length,
        minFarePaise: minFare,
        rating: bus.rating && bus.rating.count > 0 ? bus.rating : null,
        bookingOpen: isOpen,
        ...(tk.info.total ? { tatkal: { status: tk.info.status, free: tk.info.free, total: tk.info.total, opensAtEpoch: tk.info.opensAtEpoch, closesAtEpoch: tk.info.closesAtEpoch, chargePaise: tk.info.chargePaise, maxSeats: tk.info.maxSeats } } : {}),
        isDemo: bus.isDemo,
        provider: bus.provider,
      } satisfies BusSearchResult;
    })
    .sort((a, b) => a.departureEpoch - b.departureEpoch);
}

export async function getSeatMap(busId: string, date: string, uid: string | null, now: number, from?: string | null, to?: string | null) {
  const bus = await loadBus(busId);
  const layout = layoutOf(bus);
  const j = busJourney(bus, date, from, to) ?? busJourney(bus, date)!;
  const [invSnap, schedSnap] = await Promise.all([
    db().collection("busInventory").doc(busInventoryId(busId, date)).get(),
    db().collection("schedules").doc(scheduleId("bus", busId, date)).get(),
  ]);
  const inv = readInventory(invSnap, busId, date);
  const sched = schedSnap.data();
  const bookingOpen = bus.active && !(sched?.bookingOpen === false || sched?.cancelled === true) && inv.bookingOpen !== false && j.departureEpoch > now;
  const tk = busTatkalInfo(bus, layout, inv, date, now, bookingOpen);
  let myHold: { holdId: string; expiresAt: number; seatIds: string[]; quota: "GN" | "TQ" } | null = null;
  const seats = layout.seats.map((s) => {
    const state = seatState(inv, s.id, uid, now, tk.seats);
    if (state === "MINE") {
      const h = inv.holds[s.id];
      myHold ??= { holdId: h.holdId, expiresAt: h.expiresAt, seatIds: [], quota: h.quota ?? "GN" };
      if (myHold.holdId === h.holdId) myHold.seatIds.push(s.id);
    }
    return {
      ...s,
      state,
      ladies: bus.ladiesSeats.includes(s.id),
      pricePaise: rupeesToPaise(busShareRupees(seatFareRupees(bus.fares, s.category), j.fareShare)),
    };
  });
  return {
    // The journey the passenger is looking at: their town's boarding points, times and fare.
    bus: { ...publicBus(bus), fromCityId: j.fromCityId, toCityId: j.toCityId, departureTime: j.departure, durationMin: j.durationMin, boardingPoints: j.boardingPoints, droppingPoints: j.droppingPoints, routeFromCityId: bus.fromCityId, routeToCityId: bus.toCityId },
    date,
    departureEpoch: j.departureEpoch,
    arrivalEpoch: j.arrivalEpoch,
    arrival: j.arrival,
    fareShare: j.fareShare,
    layout: { key: layout.key, name: layout.name, decks: layout.decks },
    seats,
    bookingOpen,
    myHold,
    tatkal: tk.info.total ? tk.info : null,
  };
}

export function publicBus(bus: Bus) {
  return {
    id: bus.id,
    operatorName: bus.operatorName,
    fleetNo: bus.fleetNo,
    name: bus.name,
    acType: bus.acType,
    seatType: bus.seatType,
    fromCityId: bus.fromCityId,
    toCityId: bus.toCityId,
    departureTime: bus.departureTime,
    durationMin: bus.durationMin,
    boardingPoints: bus.boardingPoints,
    via: bus.via ?? [],
    droppingPoints: bus.droppingPoints,
    amenities: bus.amenities,
    rating: bus.rating && bus.rating.count > 0 ? bus.rating : null,
    isDemo: bus.isDemo,
    provider: bus.provider,
    layoutKey: bus.layoutKey,
  };
}

/**
 * Atomically holds seats for a customer. Runs in a Firestore transaction on the single trip-inventory
 * document, so concurrent attempts for the same seat are serialised and only one can succeed.
 */
export async function holdSeats(args: { busId: string; date: string; seatIds: string[]; uid: string; now: number; holdMinutes: number; maxSeats: number }) {
  const { busId, date, uid, now } = args;
  const seatIds = [...new Set(args.seatIds)];
  if (!seatIds.length) fail("invalid-argument", "Select at least one seat.");
  if (seatIds.length > args.maxSeats) fail("invalid-argument", `You can select up to ${args.maxSeats} seats per booking.`);
  const invRef = db().collection("busInventory").doc(busInventoryId(busId, date));
  const schedRef = db().collection("schedules").doc(scheduleId("bus", busId, date));
  const holdId = `H${now.toString(36)}${randomCode(8)}`;
  const expiresAt = now + args.holdMinutes * 60000;

  const released = await db().runTransaction(async (tx) => {
    const bus = await loadBus(busId, tx);
    const [invSnap, schedSnap] = await Promise.all([tx.get(invRef), tx.get(schedRef)]);
    if (!bus.active) fail("failed-precondition", "This bus is not accepting bookings.");
    if (!runsOn(bus, date)) fail("failed-precondition", bus.serviceStartDate && date < bus.serviceStartDate ? `This bus starts running on ${bus.serviceStartDate}.` : "This bus does not run on the selected date.");
    const s = schedSnap.data();
    if (s?.bookingOpen === false || s?.cancelled === true) fail("failed-precondition", "Bookings are closed for this trip.");
    // Seats can be held until the bus leaves the last place passengers can board it.
    const lastBoard = busStops(bus).filter((p) => p.kind !== "DROPPING").at(-1);
    if ((lastBoard ? busPointEpoch(date, lastBoard) : busTimes(bus, date).departureEpoch) <= now) fail("failed-precondition", "This bus has already departed.");
    const layout = layoutOf(bus);
    const inv = readInventory(invSnap, busId, date);
    if (inv.bookingOpen === false) fail("failed-precondition", "Bookings are closed for this trip.");

    const tatkalSeats = busTatkalInfo(bus, layout, inv, date, now, true).seats;
    for (const id of seatIds) {
      if (!layout.seats.some((x) => x.id === id)) fail("invalid-argument", `Seat ${id} does not exist on this bus.`);
      if (tatkalSeats.has(id)) fail("failed-precondition", `Seat ${id} is a Tatkal seat. Switch to Tatkal to book Tatkal seats.`, { seatId: id });
      if (inv.booked[id]) fail("aborted", `Seat ${id} has just been booked by someone else. Please choose another seat.`, { seatId: id });
      const h = inv.holds[id];
      if (isActiveHold(h, now) && h.uid !== uid)
        fail("aborted", `Seat ${id} is currently held by another customer. Please choose another seat.`, { seatId: id });
    }
    // Drop expired holds and this customer's previous holds on the trip (one active hold per customer per trip).
    const previousHoldIds = new Set<string>();
    const holds: Record<string, SeatHoldEntry> = {};
    for (const [seat, h] of Object.entries(inv.holds)) {
      if (!isActiveHold(h, now)) continue;
      if (h.uid === uid) {
        previousHoldIds.add(h.holdId);
        continue;
      }
      holds[seat] = h;
    }
    for (const id of seatIds) holds[id] = { holdId, uid, expiresAt };
    tx.set(invRef, { busId, date, booked: inv.booked, holds, bookingOpen: inv.bookingOpen, updatedAt: FieldValue.serverTimestamp() });
    tx.set(db().collection("seatHolds").doc(holdId), {
      uid,
      busId,
      date,
      seatIds,
      status: "ACTIVE",
      expiresAt,
      createdAt: FieldValue.serverTimestamp(),
    });
    return [...previousHoldIds];
  });
  // Mark superseded hold records (best effort; inventory is already authoritative).
  await Promise.all(released.map((id) => db().collection("seatHolds").doc(id).set({ status: "RELEASED", releasedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined)));
  return { holdId, expiresAt, seatIds };
}

export async function releaseHold(holdId: string, uid: string | null, now: number): Promise<void> {
  const holdRef = db().collection("seatHolds").doc(holdId);
  await db().runTransaction(async (tx) => {
    const hs = await tx.get(holdRef);
    if (!hs.exists) fail("not-found", "Seat hold not found.");
    const h = hs.data()!;
    if (uid !== null && h.uid !== uid) fail("permission-denied", "You cannot release this hold.");
    if (h.status !== "ACTIVE") return;
    const invRef = db().collection("busInventory").doc(busInventoryId(h.busId, h.date));
    const invSnap = await tx.get(invRef);
    const inv = readInventory(invSnap, h.busId, h.date);
    const holds = Object.fromEntries(Object.entries(inv.holds).filter(([, e]) => e.holdId !== holdId && e.expiresAt > now));
    // update() replaces the whole `holds` map (set+merge would deep-merge and keep removed keys).
    if (invSnap.exists) tx.update(invRef, { holds, updatedAt: FieldValue.serverTimestamp() });
    tx.update(holdRef, { status: "RELEASED", releasedAt: FieldValue.serverTimestamp() });
  });
}
