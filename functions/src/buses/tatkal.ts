/**
 * Surya bus Tatkal: a share of each bus's seats is kept for Tatkal. The server, not the customer, picks Tatkal
 * seats, inside one transaction on the trip's inventory document, so two customers can never get the same seat
 * and a group sits together wherever the free seats allow.
 */
import { FieldValue } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { randomCode } from "../lib/ids";
import { cachedSettings } from "../lib/settings";
import { busTatkalRules, busTatkalWindow, runsOn, tatkalStatusOf, type Bus, type BusTatkalRules, type SeatLayout, type TatkalStatus } from "../shared";
import type { SeatDef } from "../shared/seatLayouts";
import { scheduleId } from "../trains/service";
import { busInventoryId, busTimes, isActiveHold, layoutOf, loadBus, readInventory, type BusInventoryDoc, type SeatHoldEntry } from "./service";

export const busTatkalRulesFor = (bus: Bus): BusTatkalRules => busTatkalRules(cachedSettings().tatkal.bus, bus);

/**
 * The Tatkal seats of a bus: the seats the admin chose for it, or else the configured share of seats taken from
 * the rear of the bus (never ladies' seats).
 */
export function tatkalSeatIds(bus: Bus, layout: SeatLayout, rules: BusTatkalRules): string[] {
  if (!rules.enabled || rules.quotaPercent <= 0) return [];
  const valid = new Set(layout.seats.map((s) => s.id));
  const chosen = (bus.tatkal?.seatIds ?? []).filter((id) => valid.has(id) && !bus.ladiesSeats.includes(id));
  if (chosen.length) return [...new Set(chosen)];
  const k = Math.min(layout.seats.length - 1, Math.max(1, Math.round((layout.seats.length * rules.quotaPercent) / 100)));
  return layout.seats
    .filter((s) => !bus.ladiesSeats.includes(s.id))
    .sort((a, b) => b.row - a.row || a.deck.localeCompare(b.deck) || a.col - b.col)
    .slice(0, k)
    .map((s) => s.id);
}

const distance = (a: SeatDef, b: SeatDef) => (a.deck === b.deck ? 0 : 10) + Math.abs(a.row - b.row) + Math.abs(a.col - b.col) * 0.6;

/**
 * Picks `count` seats from `free` so the group is as close together as possible: side by side in a row first,
 * then the nearest seats in the rows around it, on one deck where possible. Deterministic for the same input.
 */
export function allocateGroup(free: SeatDef[], count: number): SeatDef[] | null {
  if (count <= 0 || free.length < count) return null;
  const sorted = [...free].sort((a, b) => a.deck.localeCompare(b.deck) || a.row - b.row || a.col - b.col);
  let best: { seats: SeatDef[]; cost: number } | null = null;
  for (const anchor of sorted) {
    const near = [...sorted].sort((a, b) => distance(anchor, a) - distance(anchor, b) || a.row - b.row || a.col - b.col).slice(0, count);
    let cost = 0;
    for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) cost += distance(near[i]!, near[j]!);
    if (!best || cost < best.cost - 1e-9) best = { seats: near, cost };
  }
  return best!.seats.sort((a, b) => a.deck.localeCompare(b.deck) || a.row - b.row || a.col - b.col);
}

export interface BusTatkalInfo {
  status: TatkalStatus;
  opensAtEpoch: number;
  closesAtEpoch: number;
  total: number;
  free: number;
  held: number;
  booked: number;
  chargePaise: number;
  maxSeats: number;
  holdMinutes: number;
  /** True while Tatkal seats are kept apart (before Tatkal closes); afterwards they are normal seats. */
  active: boolean;
}

/** Tatkal state of one trip, from the trip inventory. */
export function busTatkalInfo(bus: Bus, layout: SeatLayout, inv: BusInventoryDoc, date: string, now: number, open: boolean): { info: BusTatkalInfo; seats: Set<string> } {
  const rules = busTatkalRulesFor(bus);
  const seats = new Set(tatkalSeatIds(bus, layout, rules));
  const { opensAtEpoch, closesAtEpoch } = busTatkalWindow(date, busTimes(bus, date).departureEpoch, rules);
  let free = 0;
  let held = 0;
  let booked = 0;
  for (const id of seats) {
    if (inv.booked[id]) booked++;
    else if (isActiveHold(inv.holds[id], now)) held++;
    else free++;
  }
  const active = seats.size > 0 && now < closesAtEpoch;
  return {
    seats: active ? seats : new Set(),
    info: {
      status: seats.size ? tatkalStatusOf({ now, opensAtEpoch, closesAtEpoch, open, free, total: seats.size, waitlistOpen: false }) : "CLOSED",
      opensAtEpoch,
      closesAtEpoch,
      total: seats.size,
      free,
      held,
      booked,
      chargePaise: Math.round(rules.chargeRupees * 100),
      maxSeats: rules.maxSeats,
      holdMinutes: rules.holdMinutes,
      active,
    },
  };
}

/**
 * Reserves `count` Tatkal seats on a trip for a customer: checks the Tatkal window and limits, picks seats
 * together, and holds them for the Tatkal payment time. One transaction on the trip inventory, so concurrent
 * requests are serialised and each seat goes to one customer only.
 */
export async function reserveBusTatkal(args: { busId: string; date: string; count: number; uid: string; now: number }) {
  const { busId, date, uid, now } = args;
  const invRef = db().collection("busInventory").doc(busInventoryId(busId, date));
  const schedRef = db().collection("schedules").doc(scheduleId("bus", busId, date));
  const holdId = `T${now.toString(36)}${randomCode(8)}`;

  const out = await db().runTransaction(async (tx) => {
    const bus = await loadBus(busId, tx);
    const [invSnap, schedSnap] = await Promise.all([tx.get(invRef), tx.get(schedRef)]);
    const layout = layoutOf(bus);
    const rules = busTatkalRulesFor(bus);
    if (!bus.active || !runsOn(bus, date)) fail("failed-precondition", "This bus does not run on the selected date.");
    const s = schedSnap.data();
    const inv = readInventory(invSnap, busId, date);
    const open = !(s?.bookingOpen === false || s?.cancelled === true) && inv.bookingOpen !== false && busTimes(bus, date).departureEpoch > now;
    const { info, seats } = busTatkalInfo(bus, layout, inv, date, now, open);
    if (!rules.enabled || !info.total) fail("failed-precondition", "Tatkal is not offered on this bus.");
    if (!open) fail("failed-precondition", "Bookings are closed for this trip.");
    if (now < info.opensAtEpoch) fail("failed-precondition", "Tatkal booking for this trip has not opened yet.");
    if (now >= info.closesAtEpoch) fail("failed-precondition", "Tatkal booking has closed for this trip. Remaining seats are open in the General quota.");
    if (args.count > rules.maxSeats) fail("invalid-argument", `You can book up to ${rules.maxSeats} Tatkal seats per booking.`);

    // This customer's earlier holds on the trip are replaced (one active hold per customer per trip).
    const previousHoldIds = new Set<string>();
    const holds: Record<string, SeatHoldEntry> = {};
    for (const [seat, h] of Object.entries(inv.holds)) {
      if (!isActiveHold(h, now)) continue;
      if (h.uid === uid) previousHoldIds.add(h.holdId);
      else holds[seat] = h;
    }
    const free = layout.seats.filter((x) => seats.has(x.id) && !inv.booked[x.id] && !holds[x.id]);
    const picked = allocateGroup(free, args.count);
    if (!picked) {
      fail("resource-exhausted", free.length ? `Only ${free.length} Tatkal seat${free.length === 1 ? " is" : "s are"} left on this trip.` : "All Tatkal seats on this trip are taken. Some may come back if unpaid holds expire.", { free: free.length });
    }
    const expiresAt = now + rules.holdMinutes * 60000;
    const seatIds = picked!.map((x) => x.id);
    for (const id of seatIds) holds[id] = { holdId, uid, expiresAt, quota: "TQ" };
    tx.set(invRef, { busId, date, booked: inv.booked, holds, bookingOpen: inv.bookingOpen ?? null, updatedAt: FieldValue.serverTimestamp() });
    tx.set(db().collection("seatHolds").doc(holdId), { uid, busId, date, seatIds, quota: "TQ", status: "ACTIVE", expiresAt, createdAt: FieldValue.serverTimestamp() });
    return { seatIds, expiresAt, previous: [...previousHoldIds], seats: picked!.map((x) => ({ id: x.id, label: x.label, deck: x.deck })) };
  });
  await Promise.all(out.previous.map((id) => db().collection("seatHolds").doc(id).set({ status: "RELEASED", releasedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => undefined)));
  return { holdId, expiresAt: out.expiresAt, seatIds: out.seatIds, seats: out.seats };
}
