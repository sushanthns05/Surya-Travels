/**
 * Tatkal API: search, live availability and rules for customers; settings, per-run quotas, monitoring and
 * analytics for admins. Every number comes from the database; nothing here is estimated or simulated.
 */
import { FieldValue, type DocumentReference } from "firebase-admin/firestore";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { writeAuditAsync } from "../lib/audit";
import { catalogChanged } from "../lib/catalogCache";
import { cachedSettings, clearSettingsCache, getSettings } from "../lib/settings";
import { getBusProvider, getTrainProvider } from "../providers/registry";
import { isTatkalClass, mergeTatkalSettings, tatkalClosesAt, tatkalOpensAt, tatkalStatusOf, TRAIN_CLASSES, type Bus, type TatkalOverride, type TatkalSettings, type Train, type TrainClass } from "../shared";
import { busInventoryId, busTimes, layoutOf, loadBus, readInventory } from "../buses/service";
import { busTatkalInfo, busTatkalRulesFor } from "../buses/tatkal";
import { inventoryFromSnap, loadTrain, runDepartureEpoch, sellableCapacity, takeBerth, tatkalRulesFor, trainInventoryId, scheduleId, writeTrainInventory } from "../trains/service";

// ───────────── customers ─────────────

/** Tatkal search: the normal search, keeping only services that offer Tatkal on that date. */
export async function tatkalSearch(q: { mode: "train" | "bus"; from: string; to: string; date: string }, now: number) {
  if (q.mode === "train") {
    const results = await getTrainProvider().searchTrains({ from: q.from, to: q.to, date: q.date }, now);
    return { results: results.filter((r) => r.classes.some((c) => c.tatkal)) };
  }
  const results = await getBusProvider().searchBuses({ fromCityId: q.from, toCityId: q.to, date: q.date }, now);
  return { results: results.filter((r) => r.tatkal) };
}

/** Live Tatkal availability of one train run (by start date) or bus trip. */
export async function tatkalAvailability(q: { mode: "train" | "bus"; id: string; date: string }, now: number) {
  await getSettings();
  if (q.mode === "bus") {
    const bus = await loadBus(q.id);
    const layout = layoutOf(bus);
    const [inv, sched] = await Promise.all([db().collection("busInventory").doc(busInventoryId(bus.id, q.date)).get(), db().collection("schedules").doc(scheduleId("bus", bus.id, q.date)).get()]);
    const s = sched.data();
    const i = readInventory(inv, bus.id, q.date);
    const open = bus.active && !(s?.bookingOpen === false || s?.cancelled === true) && i.bookingOpen !== false && busTimes(bus, q.date).departureEpoch > now;
    return { mode: "bus" as const, id: bus.id, date: q.date, now, tatkal: busTatkalInfo(bus, layout, i, q.date, now, open).info };
  }
  const train = await loadTrain(q.id);
  const rules = tatkalRulesFor(train);
  const sched = (await db().collection("schedules").doc(scheduleId("train", train.id, q.date)).get()).data();
  const open = train.active && !(sched?.bookingOpen === false || sched?.cancelled === true);
  const classes = TRAIN_CLASSES.filter((c) => train.classes[c] && isTatkalClass(c, rules));
  const snaps = classes.length ? await db().getAll(...classes.map((c) => db().collection("trainInventory").doc(trainInventoryId(train.id, q.date, c, "TQ")))) : [];
  const closesAtEpoch = tatkalClosesAt(runDepartureEpoch(train, q.date), rules);
  return {
    mode: "train" as const,
    id: train.id,
    date: q.date,
    now,
    classes: classes.map((c, i) => {
      const inv = inventoryFromSnap(snaps[i], train, q.date, c, open, "TQ", now);
      const free = Math.max(0, sellableCapacity(inv) - inv.booked);
      const opensAtEpoch = tatkalOpensAt(q.date, c, rules);
      return {
        classCode: c,
        quota: inv.capacity,
        booked: inv.booked,
        free,
        waitlist: inv.wl,
        opensAtEpoch,
        closesAtEpoch,
        status: tatkalStatusOf({ now, opensAtEpoch, closesAtEpoch, open: open && !inv.tatkalReleased, free, total: inv.capacity, waitlistOpen: inv.wl < rules.waitlistLimit }),
      };
    }),
  };
}

/** The Tatkal rules that apply to a train or bus (defaults with its own changes). */
export async function tatkalConfig(q: { mode: "train" | "bus"; id: string }) {
  await getSettings();
  if (q.mode === "train") {
    const t = await loadTrain(q.id);
    const r = tatkalRulesFor(t);
    return { mode: "train" as const, id: t.id, rules: r, classes: TRAIN_CLASSES.filter((c) => t.classes[c] && isTatkalClass(c, r)) };
  }
  const b = await loadBus(q.id);
  return { mode: "bus" as const, id: b.id, rules: busTatkalRulesFor(b) };
}

// ───────────── admins ─────────────

export async function getTatkalSettings(): Promise<TatkalSettings> {
  return (await getSettings()).tatkal;
}

export async function updateTatkalSettings(ctx: CallContext, input: TatkalSettings) {
  if (input.train.closeHoursBefore <= 4) fail("invalid-argument", "Train Tatkal must close more than 4 hours before departure, so unsold berths reach General passengers before the chart is prepared.");
  const before = (await getSettings()).tatkal;
  const next = mergeTatkalSettings(input);
  await db().collection("appSettings").doc("tatkal").set({ ...next, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
  clearSettingsCache();
  await getSettings();
  await writeAuditAsync(ctx, { action: "tatkal.settings.update", entityType: "settings", entityId: "tatkal", before, after: next });
  return next;
}

/** Per-train or per-bus Tatkal changes (null clears them). */
export async function setTatkalOverride(ctx: CallContext, input: { mode: "train" | "bus"; id: string; override: TatkalOverride | null }) {
  const ref = db().collection(input.mode === "train" ? "trains" : "buses").doc(input.id);
  const snap = await ref.get();
  if (!snap.exists) fail("not-found", input.mode === "train" ? "Train not found." : "Bus not found.");
  if (input.mode === "bus" && input.override?.seatIds?.length) {
    const bus = { id: snap.id, ...snap.data() } as Bus;
    const valid = new Set(layoutOf(bus).seats.map((s) => s.id));
    const bad = input.override.seatIds.filter((s) => !valid.has(s) || bus.ladiesSeats.includes(s));
    if (bad.length) fail("invalid-argument", `These seats can't be Tatkal seats: ${bad.join(", ")}.`);
  }
  const before = snap.data()?.tatkal ?? null;
  await ref.update({ tatkal: input.override, updatedAt: FieldValue.serverTimestamp() });
  await catalogChanged(input.mode === "train" ? "trains" : "buses");
  await writeAuditAsync(ctx, { action: "tatkal.override", entityType: input.mode, entityId: input.id, before, after: input.override });
  return { ok: true };
}

/**
 * Changes the Tatkal quota of one train run and class (e.g. more Tatkal berths on a festival day). Only free
 * berths move between General and Tatkal; berths already sold stay where they are.
 */
export async function setTatkalRunQuota(ctx: CallContext, input: { trainId: string; startDate: string; classCode: TrainClass; tatkal: number; reason: string }) {
  await getSettings();
  const gnRef = db().collection("trainInventory").doc(trainInventoryId(input.trainId, input.startDate, input.classCode, "GN"));
  const tqRef = db().collection("trainInventory").doc(trainInventoryId(input.trainId, input.startDate, input.classCode, "TQ"));
  const out = await db().runTransaction(async (tx) => {
    const train = await loadTrain(input.trainId, tx);
    if (!train.classes[input.classCode]) fail("invalid-argument", "This class is not on the train.");
    if (!isTatkalClass(input.classCode, tatkalRulesFor(train))) fail("failed-precondition", `Tatkal is not offered in ${input.classCode} on this train.`);
    const [g, t] = await Promise.all([tx.get(gnRef), tx.get(tqRef)]);
    const gn = inventoryFromSnap(g, train, input.startDate, input.classCode, true, "GN", ctx.now);
    const tq = inventoryFromSnap(t, train, input.startDate, input.classCode, true, "TQ", ctx.now);
    if (gn.tatkalReleased || tq.tatkalReleased) fail("failed-precondition", "Tatkal has already closed for this run; its unsold berths are in General.");
    if (tq.berthLimit === undefined) fail("failed-precondition", "This run was booked before the Tatkal split; its Tatkal quota can't be changed.");
    const before = { general: gn.capacity, tatkal: tq.capacity };
    const delta = input.tatkal - tq.capacity;
    if (delta > 0) {
      const freeGn = sellableCapacity(gn) - gn.booked;
      if (gn.rac || gn.wl) fail("failed-precondition", "General has RAC or waitlisted passengers; free berths go to them first.");
      if (freeGn < delta) fail("failed-precondition", `Only ${Math.max(0, freeGn)} General berths are free to move to Tatkal.`);
      for (let i = 0; i < delta; i++) (tq.freeBerths ??= []).push(takeBerth(gn, input.classCode) ?? fail("failed-precondition", "Not enough free General berths to move."));
    } else if (delta < 0) {
      const freeTq = sellableCapacity(tq) - tq.booked;
      if (tq.wl) fail("failed-precondition", "Tatkal has waitlisted passengers; free berths go to them first.");
      if (freeTq < -delta) fail("failed-precondition", `Only ${Math.max(0, freeTq)} Tatkal berths are free to move to General.`);
      for (let i = 0; i < -delta; i++) (gn.freeBerths ??= []).push(takeBerth(tq, input.classCode) ?? fail("failed-precondition", "Not enough free Tatkal berths to move."));
    }
    gn.capacity -= delta;
    tq.capacity += delta;
    writeTrainInventory(tx, gnRef as DocumentReference, train.id, input.startDate, input.classCode, gn, "GN");
    writeTrainInventory(tx, tqRef as DocumentReference, train.id, input.startDate, input.classCode, tq, "TQ");
    return { before, after: { general: gn.capacity, tatkal: tq.capacity } };
  });
  await writeAuditAsync(ctx, { action: "tatkal.quota.run", entityType: "trainInventory", entityId: tqRef.id, before: out.before, after: out.after, note: input.reason });
  return out.after;
}

/** Records one Tatkal attempt or outcome for monitoring (no passenger details). */
export async function logTatkalEvent(e: { type: string; mode: "train" | "bus"; entityId: string; date: string; uid: string | null; ok: boolean; reason?: string; bookingId?: string; seats?: number; classCode?: string }) {
  await db()
    .collection("tatkalBookingEvents")
    .add({ ...e, at: Date.now() })
    .catch(() => undefined);
}

interface TatkalBookingRow {
  bookingId: string;
  reference: string;
  mode: string;
  service: string;
  journeyDate: string;
  classCode: string | null;
  seats: string;
  passengers: number;
  status: string;
  paymentStatus: string;
  totalPaise: number;
  createdAtMs: number;
  expiresAt: number | null;
  waitlisted: number;
}

/** Tatkal bookings for a journey-date range, with what each holds right now. */
export async function tatkalMonitor(q: { from: string; to: string; mode?: "train" | "bus" }) {
  const snap = await db().collection("bookings").where("journey.quota", "==", "TQ").get();
  const rows: TatkalBookingRow[] = [];
  for (const d of snap.docs) {
    const b = d.data();
    const j = b.journey ?? {};
    if (j.journeyDate < q.from || j.journeyDate > q.to || (q.mode && b.mode !== q.mode)) continue;
    const pax = (b.passengers ?? []) as { allocation?: { status?: string; label?: string }; seatId?: string }[];
    rows.push({
      bookingId: d.id,
      reference: b.reference,
      mode: b.mode,
      service: b.mode === "train" ? `${j.trainNumber} ${j.trainName}` : `${j.busName} (${j.fleetNo})`,
      journeyDate: j.journeyDate,
      classCode: j.classCode ?? null,
      seats: b.mode === "train" ? pax.map((p) => p.allocation?.label ?? "-").join(", ") : (j.seatIds ?? []).join(", "),
      passengers: pax.length,
      status: b.status,
      paymentStatus: b.paymentStatus,
      totalPaise: b.fare?.totalPaise ?? 0,
      createdAtMs: typeof b.createdAt?.toMillis === "function" ? b.createdAt.toMillis() : 0,
      expiresAt: b.status === "PENDING_PAYMENT" ? (b.expiresAt ?? null) : null,
      waitlisted: pax.filter((p) => p.allocation?.status === "WL").length,
    });
  }
  rows.sort((a, b) => b.createdAtMs - a.createdAtMs);
  const now = Date.now();
  const holds = (await db().collection("seatHolds").where("quota", "==", "TQ").get()).docs
    .map((d) => ({ holdId: d.id, ...(d.data() as { busId: string; date: string; seatIds: string[]; status: string; expiresAt: number; bookingPending?: boolean }) }))
    .filter((h) => h.date >= q.from && h.date <= q.to && (!q.mode || q.mode === "bus"))
    .map((h) => ({ holdId: h.holdId, busId: h.busId, date: h.date, seatIds: h.seatIds, state: h.status !== "ACTIVE" ? h.status : h.expiresAt > now ? "HELD" : "EXPIRED", expiresAt: h.expiresAt }));
  const events = (await db().collection("tatkalBookingEvents").where("at", ">=", now - 7 * 86_400_000).get()).docs
    .map((d) => d.data() as { type: string; ok?: boolean; reason?: string; mode: string; entityId?: string; trainNumber?: string; date?: string; startDate?: string; at: number; classCode?: string; berths?: number })
    .filter((e) => (e.date ?? e.startDate ?? "") >= q.from && (e.date ?? e.startDate ?? "") <= q.to)
    .sort((a, b) => b.at - a.at)
    .slice(0, 300);
  return { bookings: rows, holds, failures: events.filter((e) => e.ok === false), releases: events.filter((e) => e.type === "QUOTA_RELEASED") };
}

/** Totals for a journey-date range, from the bookings and inventory stored. */
export async function tatkalAnalytics(q: { from: string; to: string }) {
  const m = await tatkalMonitor(q);
  const inv = (await db().collection("trainInventory").where("quota", "==", "TQ").get()).docs.map((d) => d.data()).filter((v) => v.startDate >= q.from && v.startDate <= q.to);
  const trainQuota = inv.reduce((s, v) => s + (v.capacity ?? 0), 0);
  const trainBooked = inv.reduce((s, v) => s + (v.booked ?? 0) + (v.handedOver ?? 0), 0);
  const created = m.bookings.length;
  const confirmed = m.bookings.filter((b) => b.status === "CONFIRMED");
  const seatsSold = confirmed.reduce((s, b) => s + b.passengers - b.waitlisted, 0);
  const allocated = m.bookings.filter((b) => b.status === "CONFIRMED" || b.status === "PENDING_PAYMENT").reduce((s, b) => s + b.passengers - b.waitlisted, 0);
  return {
    totalBookings: created,
    confirmedBookings: confirmed.length,
    seatsAllocated: allocated,
    seatsSold,
    expiredReservations: m.bookings.filter((b) => b.status === "EXPIRED").length + m.holds.filter((h) => h.state === "EXPIRED" || h.state === "RELEASED").length,
    paymentFailures: m.bookings.filter((b) => b.status === "FAILED" || b.paymentStatus === "FAILED").length,
    waitlisted: m.bookings.filter((b) => b.status === "CONFIRMED").reduce((s, b) => s + b.waitlisted, 0),
    trainTatkalQuota: trainQuota,
    trainTatkalBooked: trainBooked,
    trainTatkalFree: Math.max(0, trainQuota - trainBooked),
    allocationFailures: m.failures.length,
    conversionRate: created ? Math.round((confirmed.length / created) * 1000) / 10 : 0,
    revenuePaise: confirmed.reduce((s, b) => s + b.totalPaise, 0),
  };
}

/** Admin inventory view for one run: General and Tatkal side by side (trains) or Tatkal seats (buses). */
export async function tatkalInventory(q: { mode: "train" | "bus"; id: string; date: string }, now: number) {
  await getSettings();
  if (q.mode === "bus") {
    const bus = await loadBus(q.id);
    const layout = layoutOf(bus);
    const inv = readInventory(await db().collection("busInventory").doc(busInventoryId(bus.id, q.date)).get(), bus.id, q.date);
    const t = busTatkalInfo(bus, layout, inv, q.date, now, true);
    const seats = [...new Set([...(t.seats.size ? t.seats : new Set<string>())])];
    return { mode: "bus" as const, tatkal: t.info, seats: seats.map((id) => ({ seatId: id, state: inv.booked[id] ? "BOOKED" : inv.holds[id] && inv.holds[id].expiresAt > now ? "HELD" : "FREE" })) };
  }
  const train = (await loadTrain(q.id)) as Train;
  const classes = TRAIN_CLASSES.filter((c) => train.classes[c]);
  const refs = classes.flatMap((c) => [db().collection("trainInventory").doc(trainInventoryId(train.id, q.date, c, "GN")), db().collection("trainInventory").doc(trainInventoryId(train.id, q.date, c, "TQ"))]);
  const snaps = await db().getAll(...refs);
  return {
    mode: "train" as const,
    rules: tatkalRulesFor(train),
    classes: classes.map((c, i) => {
      const gn = inventoryFromSnap(snaps[i * 2], train, q.date, c, true, "GN", now);
      const tq = inventoryFromSnap(snaps[i * 2 + 1], train, q.date, c, true, "TQ", now);
      return {
        classCode: c,
        classCapacity: train.classes[c]!.capacity,
        general: { quota: gn.capacity, booked: gn.booked, rac: gn.rac, wl: gn.wl, blocked: gn.blocked ?? 0 },
        tatkal: isTatkalClass(c, tatkalRulesFor(train)) ? { quota: tq.capacity, booked: tq.booked, wl: tq.wl, released: !!tq.tatkalReleased, opensAtEpoch: tatkalOpensAt(q.date, c, tatkalRulesFor(train)), closesAtEpoch: tq.releaseAt ?? null } : null,
      };
    }),
  };
}

export const tatkalSettingsNow = () => cachedSettings().tatkal;
