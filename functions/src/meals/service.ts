/**
 * Meals ordered before a train journey. Only the order is recorded: the customer pays when the meal is handed over, so
 * nothing here touches payments or refunds. One order per ticket and station (its id is made from both), which can be
 * changed until orders close; ordering again replaces it, so sending the same order twice does no harm.
 */
import { FieldValue, type DocumentData, type DocumentReference, type QueryDocumentSnapshot, type Transaction } from "firebase-admin/firestore";
import { writeAudit } from "../lib/audit";
import type { CallContext } from "../lib/context";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { getSettings } from "../lib/settings";
import { getRetimeFrom } from "../lib/timetable";
import { createNotification } from "../notifications/service";
import {
  addDays, boardingOf, formatINR, getStation, istToEpoch, mealTotal, todayIST, trainOn,
  type BookingSettings, type MealItem, type MealOptions, type MealOrder, type MealStatus, type MealStop, type Train,
} from "../shared";
import { loadTrain } from "../trains/service";
import type { BookingDoc } from "../bookings/service";

const items = () => db().collection("mealItems");
const orders = () => db().collection("mealOrders");
const orderId = (bookingId: string, station: string) => `${bookingId}_${station}`;

async function menu(): Promise<MealItem[]> {
  const snap = await items().get();
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<MealItem, "id">) })).sort((a, b) => a.name.localeCompare(b.name));
}

async function ownBooking(ctx: CallContext, bookingId: string, tx?: Transaction): Promise<BookingDoc> {
  const ref = db().collection("bookings").doc(bookingId);
  const b = (tx ? await tx.get(ref) : await ref.get()).data() as BookingDoc | undefined;
  if (!b || b.uid !== ctx.uid) return fail("not-found", "Booking not found.");
  return b;
}

/** Passengers with a place on the train. Someone still waitlisted may not travel, so they can't order yet. */
const seated = (b: BookingDoc) => b.passengers.filter((p) => p.allocation?.status === "CNF" || p.allocation?.status === "RAC").length;

function blocked(b: BookingDoc, rules: BookingSettings, now: number): string | null {
  if (!rules.meals) return "Meal orders are not available at the moment.";
  if (b.mode !== "train") return "Meals can only be ordered for a train journey.";
  if (b.status !== "CONFIRMED") return "Meals can be ordered once the booking is confirmed.";
  if (!seated(b)) return "Meals can be ordered once a passenger has a confirmed or RAC berth.";
  if (b.journey.arrivalEpoch <= now) return "This journey is over.";
  return null;
}

/** When the train reaches each station between boarding and the last stop before getting off. */
function stopsOnTrip(train: Train, b: BookingDoc, retimeFrom: string | null): { code: string; dueEpoch: number }[] {
  const startDate = String(b.journey.startDate);
  const stops = trainOn(train, startDate, retimeFrom).stops;
  const a = stops.findIndex((s) => s.code === boardingOf(b.journey).code);
  const z = stops.findIndex((s) => s.code === b.journey.to);
  return a < 0 ? [] : stops.slice(a, Math.max(a, z)).flatMap((s) => {
    const at = s.arrival ?? s.departure;
    return at ? [{ code: s.code, dueEpoch: istToEpoch(startDate, at, s.dayOffset) }] : [];
  });
}

const servedOn = (i: MealItem, trainId: string, station: string) => i.active && i.stations.includes(station) && (!i.trainIds.length || i.trainIds.includes(trainId));

function openStops(train: Train, b: BookingDoc, all: MealItem[], rules: BookingSettings, retimeFrom: string | null, now: number): MealStop[] {
  return stopsOnTrip(train, b, retimeFrom).flatMap(({ code, dueEpoch }) => {
    const closesAt = dueEpoch - rules.mealCutoffMinutes * 60_000;
    const here = all.filter((i) => servedOn(i, train.id, code)).map(({ id, name, description, veg, pricePaise }) => ({ id, name, description, veg, pricePaise }));
    return here.length && closesAt > now ? [{ code, name: getStation(code)?.name ?? code, dueEpoch, closesAt, items: here }] : [];
  });
}

const orderView = (id: string, d: DocumentData): MealOrder => ({
  id, bookingId: d.bookingId, station: d.station, stationName: d.stationName, dueEpoch: d.dueEpoch, items: d.items, totalPaise: d.totalPaise, payment: "PAY_ON_DELIVERY", status: d.status, note: d.note ?? null,
});

/** When an open order is due on today's timetable: train times can change after the meal was ordered. */
function dueNow(o: DocumentData, train: Train | null | undefined, retimeFrom: string | null): number {
  if (o.status !== "ORDERED" || !train) return o.dueEpoch;
  const s = trainOn(train, o.startDate, retimeFrom).stops.find((x) => x.code === o.station);
  const at = s?.arrival ?? s?.departure;
  return s && at ? istToEpoch(o.startDate, at, s.dayOffset) : o.dueEpoch;
}

/** Order documents with the time they are due now. */
async function withTimes(docs: QueryDocumentSnapshot[]): Promise<{ ref: DocumentReference; id: string; d: DocumentData }[]> {
  if (!docs.length) return [];
  const ids = [...new Set(docs.map((x) => String(x.data().trainId)))];
  const trains = new Map<string, Train>();
  const retimeFrom = await getRetimeFrom();
  for (let i = 0; i < ids.length; i += 100)
    for (const t of await db().getAll(...ids.slice(i, i + 100).map((x) => db().collection("trains").doc(x)))) if (t.exists) trains.set(t.id, { id: t.id, ...t.data() } as Train);
  return docs.map((x) => ({ ref: x.ref, id: x.id, d: { ...x.data(), dueEpoch: dueNow(x.data(), trains.get(String(x.data().trainId)), retimeFrom) } }));
}

async function ordersOf(bookingId: string): Promise<MealOrder[]> {
  const snap = await orders().where("bookingId", "==", bookingId).get();
  return (await withTimes(snap.docs)).map(({ id, d }) => orderView(id, d)).sort((a, b) => a.dueEpoch - b.dueEpoch);
}

export async function getMealOptions(ctx: CallContext, bookingId: string): Promise<MealOptions> {
  const b = await ownBooking(ctx, bookingId);
  const rules = (await getSettings()).booking;
  const mine = b.mode === "train" ? await ordersOf(bookingId) : [];
  const reason = blocked(b, rules, ctx.now);
  if (reason) return { allowed: false, reason, maxItems: 0, stops: [], orders: mine };
  const [train, all, retimeFrom] = await Promise.all([loadTrain(String(b.journey.trainId)), menu(), getRetimeFrom()]);
  const stops = openStops(train, b, all, rules, retimeFrom, ctx.now);
  return { allowed: stops.length > 0, reason: stops.length ? null : "No meals can be ordered on the rest of this journey.", maxItems: rules.mealMaxPerPassenger * seated(b), stops, orders: mine };
}

export async function placeMealOrder(ctx: CallContext, input: { bookingId: string; station: string; items: { id: string; qty: number }[] }): Promise<MealOrder> {
  const rules = (await getSettings()).booking;
  const [all, retimeFrom] = await Promise.all([menu(), getRetimeFrom()]);
  const ref = orders().doc(orderId(input.bookingId, input.station));
  const out = await db().runTransaction(async (tx) => {
    const b = await ownBooking(ctx, input.bookingId, tx);
    const reason = blocked(b, rules, ctx.now);
    if (reason) return fail("failed-precondition", reason);
    const train = await loadTrain(String(b.journey.trainId), tx);
    const stop = openStops(train, b, all, rules, retimeFrom, ctx.now).find((s) => s.code === input.station);
    if (!stop) return fail("failed-precondition", "Meals can't be ordered at that station, or orders for it have closed.");
    // Names and prices come from the menu, never from the customer's request.
    const lines = input.items.map(({ id, qty }) => {
      const i = stop.items.find((x) => x.id === id);
      if (!i) return fail("failed-precondition", "One of these meals is no longer available. Please choose again.");
      return { id, name: i.name, veg: i.veg, qty, pricePaise: i.pricePaise };
    });
    const max = rules.mealMaxPerPassenger * seated(b);
    if (lines.reduce((n, l) => n + l.qty, 0) > max) return fail("invalid-argument", `You can order up to ${max} items at a station.`);
    const before = (await tx.get(ref)).data();
    if (before && (before.status === "DELIVERED" || before.status === "NOT_DELIVERED")) return fail("failed-precondition", "This order has already been handled.");
    const doc = {
      bookingId: input.bookingId, uid: b.uid, reference: b.reference, trainId: train.id, trainNumber: train.number, trainName: train.name, startDate: String(b.journey.startDate),
      station: stop.code, stationName: stop.name, dueEpoch: stop.dueEpoch, deliveryDate: todayIST(stop.dueEpoch), items: lines, totalPaise: mealTotal(lines), payment: "PAY_ON_DELIVERY" as const, status: "ORDERED" as const, note: null,
    };
    tx.set(ref, { ...doc, createdAt: before?.createdAt ?? FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    writeAudit(ctx, { action: before?.status === "ORDERED" ? "meal.order.change" : "meal.order.place", entityType: "mealOrder", entityId: ref.id, before: before ? { items: before.items, status: before.status } : null, after: { items: lines, totalPaise: doc.totalPaise } }, tx);
    return { doc, changed: before?.status === "ORDERED" };
  });
  await createNotification(ctx.uid!, {
    type: "BOOKING_STATUS",
    title: `Meal order ${out.changed ? "changed" : "placed"} for ${out.doc.reference}`,
    body: `${out.doc.items.map((i) => `${i.qty} × ${i.name}`).join(", ")} at ${out.doc.stationName}. Pay ${formatINR(out.doc.totalPaise)} when you get it.`,
    bookingId: input.bookingId,
  });
  return orderView(ref.id, out.doc);
}

export async function cancelMealOrder(ctx: CallContext, input: { bookingId: string; station: string }) {
  const [{ booking: rules }, retimeFrom] = await Promise.all([getSettings(), getRetimeFrom()]);
  const ref = orders().doc(orderId(input.bookingId, input.station));
  await db().runTransaction(async (tx) => {
    await ownBooking(ctx, input.bookingId, tx);
    const o = (await tx.get(ref)).data();
    if (!o) return fail("not-found", "Meal order not found.");
    if (o.status !== "ORDERED") return fail("failed-precondition", "This order can no longer be cancelled.");
    const train = await tx.get(db().collection("trains").doc(String(o.trainId)));
    const due = dueNow(o, train.exists ? ({ id: train.id, ...train.data() } as Train) : null, retimeFrom);
    if (ctx.now >= due - rules.mealCutoffMinutes * 60_000) return fail("failed-precondition", "It is too late to cancel this order. The kitchen has started on it.");
    tx.update(ref, { status: "CANCELLED", note: "Cancelled by the customer", updatedAt: FieldValue.serverTimestamp() });
    writeAudit(ctx, { action: "meal.order.cancel", entityType: "mealOrder", entityId: ref.id, before: { status: o.status }, after: { status: "CANCELLED" } }, tx);
  });
  return { ok: true };
}

/**
 * Cancels open meal orders after the journey changed (ticket cancelled, train cancelled, boarding later on).
 * Never throws: the change itself has already been made.
 */
export async function dropMealOrders(find: { bookingId: string } | { trainId: string; startDate: string }, note: string, which: (o: { station: string; dueEpoch: number }) => boolean = () => true): Promise<number> {
  try {
    const snap = "bookingId" in find ? await orders().where("bookingId", "==", find.bookingId).get() : await orders().where("trainId", "==", find.trainId).where("startDate", "==", find.startDate).get();
    let n = 0;
    for (const { ref, d } of await withTimes(snap.docs)) {
      if (d.status !== "ORDERED" || !which(d as { station: string; dueEpoch: number })) continue;
      await ref.update({ status: "CANCELLED", note, updatedAt: FieldValue.serverTimestamp() });
      n++;
    }
    return n;
  } catch (e) {
    console.warn("[meals] could not cancel orders:", (e as Error).message);
    return 0;
  }
}

// ───────────── Admin ─────────────

export const listMealItems = async () => ({ items: await menu() });

export async function upsertMealItem(ctx: CallContext, input: Omit<MealItem, "id"> & { id?: string }) {
  const { id, ...data } = input;
  const ref = id ? items().doc(id) : items().doc();
  const unknown = data.stations.filter((s) => !getStation(s));
  if (unknown.length) fail("invalid-argument", `Unknown station: ${unknown.join(", ")}.`);
  for (const t of data.trainIds) await loadTrain(t);
  await db().runTransaction(async (tx) => {
    const before = (await tx.get(ref)).data() ?? null;
    if (id && !before) fail("not-found", "Menu item not found.");
    tx.set(ref, { ...data, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
    writeAudit(ctx, { action: `meal.item.${before ? "update" : "create"}`, entityType: "mealItem", entityId: ref.id, before, after: data }, tx);
  });
  return { id: ref.id };
}

export async function listMealOrders(q: { date: string; station?: string; trainNumber?: string }) {
  // New train times can move an order across midnight, so the days on either side are read too.
  const snaps = await Promise.all([-1, 0, 1].map((n) => orders().where("deliveryDate", "==", addDays(q.date, n)).get()));
  const rows = (await withTimes(snaps.flatMap((s) => s.docs))).filter(({ d }) => todayIST(d.dueEpoch) === q.date && (!q.station || d.station === q.station) && (!q.trainNumber || d.trainNumber === q.trainNumber));
  const ids = [...new Set(rows.map(({ d }) => String(d.bookingId)))];
  const bookings = new Map<string, BookingDoc>();
  for (let i = 0; i < ids.length; i += 100)
    for (const s of await db().getAll(...ids.slice(i, i + 100).map((x) => db().collection("bookings").doc(x)))) if (s.exists) bookings.set(s.id, s.data() as BookingDoc);
  return {
    orders: rows
      .map(({ id, d }) => {
        const b = bookings.get(String(d.bookingId));
        return {
          ...orderView(id, d),
          reference: String(d.reference), trainNumber: String(d.trainNumber), trainName: String(d.trainName),
          // Berths as they are now, not as they were when the meal was ordered.
          seats: (b?.passengers ?? []).filter((p) => p.allocation && p.allocation.status !== "CAN").map((p) => ({ name: p.name, label: p.allocation!.label })),
          phone: b?.contact.phone ?? null,
        };
      })
      .sort((a, b) => a.dueEpoch - b.dueEpoch || a.trainNumber.localeCompare(b.trainNumber) || a.reference.localeCompare(b.reference)),
  };
}

export async function updateMealOrder(ctx: CallContext, input: { orderId: string; status: MealStatus; note?: string }) {
  const ref = orders().doc(input.orderId);
  const o = await db().runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data();
    if (!cur) return fail("not-found", "Meal order not found.");
    if (cur.status === "CANCELLED") return fail("failed-precondition", "This order was cancelled.");
    if (cur.status === input.status) return fail("failed-precondition", "The order already has this status.");
    tx.update(ref, { status: input.status, note: input.note ?? null, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
    writeAudit(ctx, { action: "meal.order.status", entityType: "mealOrder", entityId: ref.id, before: { status: cur.status }, after: { status: input.status }, note: input.note }, tx);
    return cur;
  });
  if (input.status === "CANCELLED")
    await createNotification(String(o.uid), {
      type: "BOOKING_STATUS",
      title: `Meal order cancelled for ${o.reference}`,
      body: `Your meal at ${o.stationName} can't be delivered.${input.note ? ` ${input.note}` : ""} You have not been charged.`,
      bookingId: String(o.bookingId),
      push: { kind: "meal", ref: String(o.reference), station: String(o.stationName) },
    });
  return { ok: true };
}
