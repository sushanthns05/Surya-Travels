import { FieldValue, type DocumentData } from "firebase-admin/firestore";
import type { z } from "../shared/zod";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import type { CallContext } from "../lib/context";
import { writeAudit, writeAuditAsync } from "../lib/audit";
import { clearSettingsCache, getSettings } from "../lib/settings";
import { todayIST, addDays, getCity, getStation, isTatkalClass, tatkalClosesAt, tatkalSplit, type Train, type TrainClass } from "../shared";
import { plannedQuotas, runDepartureEpoch, scheduleId, tatkalRulesFor } from "../trains/service";
import { confirmWaitingPassengers, syncBerthRecords } from "../trains/berthRecords";
import { busInventoryId } from "../buses/service";
import type {
  aboutSchema, announcementSchema,
  busSchema,
  couponSchema,
  faqSchema,
  operationsSettingsSchema,
  operatorSchema,
  routeSchema,
  scheduleSchema,
  supportTicketUpdateSchema,
  trainSchema,
} from "./schemas";
import { createNotification } from "../notifications/service";
import { notifyRunCancelled } from "../notifications/disruptions";
import { dropMealOrders } from "../meals/service";
import { checkedCoachOrder } from "../trains/coaches";

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "item";
}

/** Generic audited upsert. Returns the document id. */
async function auditedUpsert(ctx: CallContext, collection: string, id: string, data: DocumentData, entityType: string): Promise<string> {
  const ref = db().collection(collection).doc(id);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const before = snap.exists ? snap.data() : null;
    tx.set(ref, { ...data, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid, ...(snap.exists ? {} : { createdAt: FieldValue.serverTimestamp(), createdBy: ctx.uid }) }, { merge: false });
    writeAudit(ctx, { action: `${entityType}.${snap.exists ? "update" : "create"}`, entityType, entityId: id, before, after: data }, tx);
  });
  return id;
}

async function auditedPatch(ctx: CallContext, collection: string, id: string, patch: DocumentData, entityType: string, action: string): Promise<void> {
  const ref = db().collection(collection).doc(id);
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) fail("not-found", `${entityType} not found.`);
    const before = Object.fromEntries(Object.keys(patch).map((k) => [k, snap.data()?.[k] ?? null]));
    tx.update(ref, { ...patch, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
    writeAudit(ctx, { action, entityType, entityId: id, before, after: patch }, tx);
  });
}

// ───────────── Trains ─────────────

export async function upsertTrain(ctx: CallContext, input: z.infer<typeof trainSchema>) {
  const id = input.id ?? `train-${input.number}`;
  const existing = await db().collection("trains").doc(id).get();
  const dup = await db().collection("trains").where("number", "==", input.number).limit(2).get();
  if (dup.docs.some((d) => d.id !== id)) fail("already-exists", `Train number ${input.number} already exists.`);
  const data: Omit<Train, "id"> = {
    // What the form does not show (service dates, Tatkal settings, coach order, featured) stays as it was.
    ...(existing.data() as Omit<Train, "id"> | undefined),
    number: input.number,
    name: input.name,
    type: input.type,
    stops: input.stops,
    stationCodes: input.stops.map((s) => s.code),
    runningDays: [...new Set(input.runningDays)].sort(),
    classes: input.classes,
    active: input.active,
    isDemo: existing.exists ? Boolean(existing.data()?.isDemo) : false,
    provider: existing.exists ? (existing.data()?.provider ?? "surya") : "surya",
    routeId: input.routeId ?? null,
  };
  // A station that is no longer on the route can't be where the train turns round.
  if (data.reversesAt) data.reversesAt = data.reversesAt.filter((c) => data.stationCodes.includes(c));
  return { id: await auditedUpsert(ctx, "trains", id, data, "train") };
}

export async function setCoachOrder(ctx: CallContext, input: { trainId: string; order: string[]; reversesAt: string[] }) {
  await auditedPatch(ctx, "trains", input.trainId, await checkedCoachOrder(ctx, input), "train", "train.coaches");
  return { ok: true };
}

export async function setEntityActive(ctx: CallContext, input: { collection: "trains" | "buses" | "operators" | "routes" | "coupons" | "announcements" | "faqs"; id: string; active: boolean }) {
  await auditedPatch(ctx, input.collection, input.id, { active: input.active }, input.collection.replace(/s$/, ""), `${input.collection.replace(/s$/, "")}.${input.active ? "enable" : "disable"}`);
  return { ok: true };
}

/** Hard delete only when nothing references the entity; otherwise it must be deactivated. */
export async function deleteEntity(ctx: CallContext, input: { collection: "trains" | "buses" | "routes" | "operators" | "announcements" | "faqs"; id: string }) {
  const ref = db().collection(input.collection).doc(input.id);
  const snap = await ref.get();
  if (!snap.exists) fail("not-found", "Not found.");
  if (input.collection === "trains" || input.collection === "buses") {
    const field = input.collection === "trains" ? "journey.trainId" : "journey.busId";
    const used = await db().collection("bookings").where(field, "==", input.id).limit(1).get();
    if (!used.empty) fail("failed-precondition", "This entry has bookings. Deactivate it instead of deleting it.");
  }
  if (input.collection === "operators") {
    const used = await db().collection("buses").where("operatorId", "==", input.id).limit(1).get();
    if (!used.empty) fail("failed-precondition", "This operator still has buses. Remove or reassign them first.");
  }
  await ref.delete();
  await writeAuditAsync(ctx, { action: `${input.collection.replace(/s$/, "")}.delete`, entityType: input.collection, entityId: input.id, before: snap.data() });
  return { ok: true };
}

// ───────────── Buses / operators / routes ─────────────

export async function upsertBus(ctx: CallContext, input: z.infer<typeof busSchema>) {
  const op = await db().collection("operators").doc(input.operatorId).get();
  if (!op.exists) fail("invalid-argument", "Select a valid bus operator.");
  const id = input.id ?? `bus-${input.fromCityId}-${input.toCityId}-${input.departureTime.replace(":", "")}-${slugify(input.fleetNo)}`;
  const existing = await db().collection("buses").doc(id).get();
  const data = {
    // What the form does not show stays as it was.
    ...existing.data(),
    ...input,
    id: undefined,
    operatorName: op.data()!.name as string,
    isDemo: existing.exists ? Boolean(existing.data()?.isDemo) : false,
    provider: existing.exists ? (existing.data()?.provider ?? "surya") : "surya",
    rating: existing.exists ? (existing.data()?.rating ?? null) : null,
    runningDays: [...new Set(input.runningDays)].sort(),
  };
  return { id: await auditedUpsert(ctx, "buses", id, data, "bus") };
}

export async function upsertOperator(ctx: CallContext, input: z.infer<typeof operatorSchema>) {
  const id = input.id ?? `op-${slugify(input.name)}`;
  const existing = await db().collection("operators").doc(id).get();
  return { id: await auditedUpsert(ctx, "operators", id, { ...input, id: undefined, isDemo: existing.exists ? Boolean(existing.data()?.isDemo) : false }, "operator") };
}

export async function upsertRoute(ctx: CallContext, input: z.infer<typeof routeSchema>) {
  // Every stop must be a known Surya station (railway) or city (bus); no free text.
  const unknown = input.stops.filter((s) => (input.mode === "train" ? !getStation(s) : !getCity(s)));
  if (unknown.length) fail("invalid-argument", `Unknown ${input.mode === "train" ? "station" : "city"}: ${unknown.join(", ")}. Pick stops from the list.`);
  if (new Set(input.stops).size !== input.stops.length) fail("invalid-argument", "A stop appears more than once.");
  const id = input.id ?? `route-${input.mode}-${slugify(input.source)}-${slugify(input.destination)}`;
  const existing = await db().collection("routes").doc(id).get();
  return { id: await auditedUpsert(ctx, "routes", id, { ...input, id: undefined, isDemo: existing.exists ? Boolean(existing.data()?.isDemo) : false }, "route") };
}

// ───────────── Schedules & inventory ─────────────

export async function updateSchedule(ctx: CallContext, input: z.infer<typeof scheduleSchema>) {
  const coll = input.mode === "train" ? "trains" : "buses";
  await getSettings();
  const entity = await db().collection(coll).doc(input.entityId).get();
  if (!entity.exists) fail("not-found", `${input.mode === "train" ? "Train" : "Bus"} not found.`);
  const id = scheduleId(input.mode, input.entityId, input.date);
  const trainEntity = input.mode === "train" ? ({ id: entity.id, ...entity.data() } as Train) : null;
  const ref = db().collection("schedules").doc(id);
  const newlyCancelled = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const invRefs =
      input.mode === "train" && input.capacity
        ? Object.keys(input.capacity).map((cls) => db().collection("trainInventory").doc(`${input.entityId}_${input.date}_${cls}`))
        : [];
    const invSnaps = await Promise.all(invRefs.map((r) => tx.get(r)));
    const data = { mode: input.mode, entityId: input.entityId, date: input.date, bookingOpen: input.bookingOpen, cancelled: input.cancelled, note: input.note ?? null, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid };
    tx.set(ref, data, { merge: true });
    invRefs.forEach((r, i) => {
      const cls = r.id.split("_").pop()!;
      const capacity = input.capacity![cls as keyof typeof input.capacity]!;
      const cur = invSnaps[i].data();
      if (cur && capacity < (cur.booked ?? 0)) fail("failed-precondition", `Capacity for ${cls} cannot be lower than berths already booked (${cur.booked}).`);
      // General berths are numbered 1…limit and Tatkal berths after them, so General can't grow past its range.
      const classCap = trainEntity?.classes[cls as TrainClass]?.capacity ?? capacity;
      const limit = cur ? (cur.berthLimit as number | undefined) : tatkalSplit(classCap, trainEntity && isTatkalClass(cls as TrainClass, tatkalRulesFor(trainEntity)) ? tatkalRulesFor(trainEntity).quotaPercent : 0).general;
      if (limit !== undefined && capacity > limit && !cur?.tatkalReleased)
        fail("failed-precondition", `General capacity for ${cls} can be at most ${limit}; the rest of the class is the Tatkal quota. Change the Tatkal quota for this run in Admin → Tatkal instead.`);
      // This is the General quota's capacity; the Tatkal quota is set in Admin → Tatkal.
      const releaseAt = trainEntity ? tatkalClosesAt(runDepartureEpoch(trainEntity, input.date), tatkalRulesFor(trainEntity)) : null;
      tx.set(r, { trainId: input.entityId, startDate: input.date, classCode: cls, quota: "GN", capacity, ...(cur ? {} : { booked: 0, rac: 0, wl: 0, nextBerthSeq: 0, berthLimit: capacity, releaseAt, tatkalReleased: false, ...(trainEntity ? { quotaHeld: plannedQuotas(trainEntity, cls as TrainClass, capacity) } : {}) }), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
    if (input.mode === "bus") {
      tx.set(db().collection("busInventory").doc(busInventoryId(input.entityId, input.date)), { busId: input.entityId, date: input.date, bookingOpen: input.bookingOpen && !input.cancelled }, { merge: true });
    }
    writeAudit(ctx, { action: "schedule.update", entityType: "schedule", entityId: id, before: snap.data() ?? null, after: { ...data, updatedAt: undefined, capacity: input.capacity ?? null } }, tx);
    return input.cancelled && snap.data()?.cancelled !== true;
  });
  // Everyone booked on the run hears about it once, when it is cancelled.
  let notified = 0;
  if (newlyCancelled) {
    const e = entity.data()!;
    const run = input.mode === "train" ? { trainId: input.entityId, startDate: input.date } : { busId: input.entityId, date: input.date };
    notified = await notifyRunCancelled(run, input.mode === "train" ? `${e.number} ${e.name}` : `Bus ${e.fleetNo}`, (await getSettings()).booking.refundClaims);
    if (input.mode === "train") await dropMealOrders({ trainId: input.entityId, startDate: input.date }, "Train cancelled");
  }
  return { id, notified };
}

export async function listSchedules(input: { mode: "train" | "bus"; entityId: string; fromDate?: string; days?: number }) {
  const from = input.fromDate ?? todayIST();
  const to = addDays(from, input.days ?? 30);
  const snap = await db().collection("schedules").where("entityId", "==", input.entityId).get();
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as { mode: string; date: string }) }))
    .filter((s) => s.mode === input.mode && s.date >= from && s.date <= to);
}

// ───────────── Coupons & content ─────────────

export async function upsertCoupon(ctx: CallContext, input: z.infer<typeof couponSchema>) {
  const existing = await db().collection("coupons").doc(input.code).get();
  const data = { ...input, usedCount: existing.exists ? (existing.data()?.usedCount ?? 0) : 0, isDemo: existing.exists ? Boolean(existing.data()?.isDemo) : false };
  return { id: await auditedUpsert(ctx, "coupons", input.code, data, "coupon") };
}

export async function upsertAnnouncement(ctx: CallContext, input: z.infer<typeof announcementSchema>) {
  const id = input.id ?? db().collection("announcements").doc().id;
  return { id: await auditedUpsert(ctx, "announcements", id, { ...input, id: undefined }, "announcement") };
}

export async function upsertFaq(ctx: CallContext, input: z.infer<typeof faqSchema>) {
  const id = input.id ?? db().collection("faqs").doc().id;
  return { id: await auditedUpsert(ctx, "faqs", id, { ...input, id: undefined }, "faq") };
}

/** Saves the About page. The log names each photo change without keeping the picture. */
export async function updateAbout(ctx: CallContext, input: z.infer<typeof aboutSchema>) {
  const ref = db().collection("appSettings").doc("about");
  const forLog = (d: DocumentData | null) => d && { ...d, leaders: ((d.leaders ?? []) as { photo?: string }[]).map((l) => ({ ...l, photo: l.photo?.startsWith("data:") ? `photo, ${Math.round(l.photo.length / 1370)} KB` : l.photo })) };
  await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    tx.set(ref, { ...input, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
    writeAudit(ctx, { action: `about.${snap.exists ? "update" : "create"}`, entityType: "settings", entityId: "about", before: forLog(snap.exists ? snap.data()! : null), after: forLog(input) }, tx);
  });
  return { ok: true };
}

export async function updateSettingsDoc(ctx: CallContext, docId: "public" | "operations" | "tatkal", data: DocumentData) {
  await auditedUpsert(ctx, "appSettings", docId, data, "settings");
  if (docId === "operations" || docId === "tatkal") clearSettingsCache();
  return { ok: true };
}

/**
 * Saves the operational settings. Switching segment-wise booking on first brings the berth records in line with the
 * bookings, and is refused while two passengers hold the same berth over the same stretch. Waiting passengers then
 * get the newly usable berths before new customers do.
 */
export async function updateOperationsSettings(ctx: CallContext, data: z.infer<typeof operationsSettingsSchema>) {
  const saved = await getSettings();
  const current = saved.booking;
  const booking = { ...current, ...data.booking };
  const turningOn = booking.segmentWise && !current.segmentWise;
  if (turningOn) {
    const { conflicts } = await syncBerthRecords({ apply: true, now: ctx.now });
    if (conflicts.length) {
      const c = conflicts[0]!;
      fail("failed-precondition", `Segment-wise booking was not switched on: ${conflicts.length} berth(s) are held by two passengers at once (for example ${c.coach} berth ${c.berth} on the run of ${c.startDate}: ${c.references.join(", ")}). Move one of them in Passenger charts, then try again.`);
    }
  }
  await updateSettingsDoc(ctx, "operations", { ...data, booking, concessions: { ...saved.concessions, ...data.concessions } });
  const waiting = turningOn ? await confirmWaitingPassengers(ctx.now) : null;
  return { ok: true, ...(waiting ? { confirmedFromWaitlist: waiting.confirmed } : {}) };
}

export async function updateSupportTicket(ctx: CallContext, input: z.infer<typeof supportTicketUpdateSchema>) {
  const ref = db().collection("supportTickets").doc(input.ticketId);
  const snap = await ref.get();
  if (!snap.exists) fail("not-found", "Ticket not found.");
  const patch: DocumentData = { status: input.status, updatedAt: FieldValue.serverTimestamp() };
  if (input.reply) patch.replies = FieldValue.arrayUnion({ by: "support", byUid: ctx.uid, message: input.reply, at: Date.now() });
  await ref.update(patch);
  await writeAuditAsync(ctx, { action: "support.update", entityType: "supportTicket", entityId: input.ticketId, before: { status: snap.data()!.status }, after: { status: input.status, replied: !!input.reply } });
  if (input.reply) await createNotification(snap.data()!.uid, { type: "ANNOUNCEMENT", title: "Support replied to your request", body: input.reply.slice(0, 200) });
  return { ok: true };
}

// ───────────── Analytics ─────────────

export async function getAnalytics(now: number) {
  const bookings = db().collection("bookings");
  const today = todayIST(now);
  const since = now - 30 * 86400000;
  const [users, total, train, bus, confirmed, cancelled, pending, refundsPending, recent, captured] = await Promise.all([
    db().collection("users").count().get(),
    bookings.count().get(),
    bookings.where("mode", "==", "train").count().get(),
    bookings.where("mode", "==", "bus").count().get(),
    bookings.where("status", "==", "CONFIRMED").count().get(),
    bookings.where("status", "==", "CANCELLED").count().get(),
    bookings.where("status", "==", "PENDING_PAYMENT").count().get(),
    db().collection("refunds").where("status", "in", ["PENDING", "PROCESSING"]).count().get(),
    bookings.where("expiresAt", ">=", since).select("mode", "status", "paymentStatus", "fare.totalPaise", "isDemo", "expiresAt", "journey.departureEpoch", "journey.arrivalEpoch").get(),
    // Single-field query (no composite index needed); split verified vs test payments in memory.
    db().collection("payments").where("status", "==", "CAPTURED").select("amountPaise", "isDemo").get(),
  ]);
  let verifiedRevenuePaise = 0;
  let testRevenuePaise = 0;
  for (const p of captured.docs) {
    const amt = Number(p.get("amountPaise")) || 0;
    if (p.get("isDemo") === true) testRevenuePaise += amt;
    else verifiedRevenuePaise += amt;
  }

  const days: Record<string, { date: string; train: number; bus: number; revenuePaise: number; demoRevenuePaise: number }> = {};
  for (let i = 29; i >= 0; i--) {
    const d = todayIST(now - i * 86400000);
    days[d] = { date: d, train: 0, bus: 0, revenuePaise: 0, demoRevenuePaise: 0 };
  }
  let todays = 0;
  let upcoming = 0;
  let completed = 0;
  for (const doc of recent.docs) {
    const b = doc.data();
    const created = doc.createTime.toMillis();
    const d = todayIST(created);
    if (d === today) todays++;
    if (b.status === "CONFIRMED") {
      if ((b.journey?.departureEpoch ?? 0) > now) upcoming++;
      else if ((b.journey?.arrivalEpoch ?? 0) < now) completed++;
    }
    if (!days[d] || (b.mode !== "train" && b.mode !== "bus")) continue;
    days[d][b.mode as "train" | "bus"]++;
    if (b.paymentStatus === "PAID" || b.paymentStatus === "REFUND_PENDING" || b.paymentStatus === "PARTIALLY_REFUNDED" || b.status === "CONFIRMED") {
      if (b.isDemo) days[d].demoRevenuePaise += b.fare?.totalPaise ?? 0;
      else days[d].revenuePaise += b.fare?.totalPaise ?? 0;
    }
  }
  // Inventory utilisation for upcoming bus trips with any activity.
  const inv = await db().collection("busInventory").where("date", ">=", today).limit(200).get();
  let bookedSeats = 0;
  let trips = 0;
  for (const d of inv.docs) {
    trips++;
    bookedSeats += Object.keys(d.data().booked ?? {}).length;
  }
  return {
    totals: {
      users: users.data().count,
      bookings: total.data().count,
      trainBookings: train.data().count,
      busBookings: bus.data().count,
      confirmed: confirmed.data().count,
      cancelled: cancelled.data().count,
      pendingPayments: pending.data().count,
      refundsPending: refundsPending.data().count,
      todaysBookings: todays,
      upcomingJourneys: upcoming,
      completedJourneys: completed,
      verifiedRevenuePaise,
      demoRevenuePaise: testRevenuePaise,
    },
    utilization: { activeBusTrips: trips, bookedSeats },
    daily: Object.values(days),
    note: "Revenue counts only payments verified server-side. Test payments made before launch are reported separately and involve no money.",
  };
}
