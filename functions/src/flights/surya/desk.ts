/** What Surya Airlines' staff do on the day: gates, delays, departures and arrivals, positions and cancellations. */
import { FieldValue } from "firebase-admin/firestore";
import type { CallContext } from "../../lib/context";
import { writeAuditAsync } from "../../lib/audit";
import { fail } from "../../lib/errors";
import { db } from "../../lib/firebase";
import type { AircraftPosition } from "../../shared/flights";
import { DEPARTURE_STEPS, STEP_LABELS, type DepartureStep, type DepartureUpdate } from "../../shared/suryaFlights";
import { applyOrder, loadFlight, settleAirlineCancellation } from "../bookings";
import { ensureReference } from "../reference/service";
import { asOrder, cancelOrder, ordersCol, type SuryaOrder } from "./provider";
import { tracksCol } from "./tracking";
import { departuresCol, emptyDeparture, keyOf, runOf, runsOn, suryaFlights, type Departure, type Run } from "./timetable";

async function runFor(number: string, date: string): Promise<Run> {
  await ensureReference();
  const f = (await suryaFlights(true)).find((x) => x.number === number);
  return f && runsOn(f, date) ? runOf(f, date) : fail("not-found", "This flight does not run on that date.");
}
const read = (s: FirebaseFirestore.DocumentSnapshot, number: string, date: string) => (s.exists ? (s.data() as unknown as Departure) : emptyDeparture(number, date));

export async function updateDeparture(ctx: CallContext, u: DepartureUpdate) {
  const r = await runFor(u.number, u.date);
  const at = DEPARTURE_STEPS.indexOf(u.step);
  if (at >= DEPARTURE_STEPS.indexOf("BOARDING") && ctx.now < r.departEpoch - 6 * 3600_000) fail("failed-precondition", `It is too early to mark this flight as "${STEP_LABELS[u.step]}".`);
  const ref = departuresCol().doc(keyOf(u.number, u.date));
  const before = await db().runTransaction(async (tx) => {
    const d = read(await tx.get(ref), u.number, u.date);
    if (d.cancelled) fail("failed-precondition", "This departure is cancelled.");
    // The time of each step is when staff reported it. Going back a step removes the later times.
    const times: Departure["times"] = {};
    DEPARTURE_STEPS.forEach((s: DepartureStep, i) => {
      const old = d.times?.[s];
      if (i <= at && old) times[s] = old;
      else if (i === at && i > 0) times[s] = ctx.now;
    });
    tx.set(ref, { ...d, update: u, times });
    return d.update ?? null;
  });
  await writeAuditAsync(ctx, { action: "surya.departure.update", entityType: "suryaDeparture", entityId: ref.id, before, after: u });
  return { ok: true };
}

const distanceKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const k = Math.PI / 180;
  return 12_742 * Math.asin(Math.sqrt(Math.sin(((b.lat - a.lat) * k) / 2) ** 2 + Math.cos(a.lat * k) * Math.cos(b.lat * k) * Math.sin(((b.lon - a.lon) * k) / 2) ** 2));
};
export async function reportPosition(ctx: CallContext, p: { number: string; date: string; lat: number; lon: number; altitudeFt: number | null; speedKt: number | null; heading: number | null }) {
  await runFor(p.number, p.date);
  const id = keyOf(p.number, p.date);
  const ref = departuresCol().doc(id);
  await db().runTransaction(async (tx) => {
    const [ds, ts] = await Promise.all([tx.get(ref), tx.get(tracksCol().doc(id))]);
    const d = read(ds, p.number, p.date);
    if (!["LEFT_GATE", "TOOK_OFF", "LANDED"].includes(d.update?.step ?? "")) fail("failed-precondition", "Mark the flight as left the gate first. Positions are taken only while it is under way.");
    const old = d.position;
    const hours = old ? (ctx.now - old.at) / 3600_000 : 0;
    if (old && hours * 3600 < 5) return;
    if (old && distanceKm(old, p) > 5 + hours * 1300) fail("invalid-argument", "This position is too far from the last one, so it was not saved. Check that the device is on this flight.");
    const climbFpm = old && old.altitudeFt !== null && p.altitudeFt !== null && hours < 0.1 ? Math.round((p.altitudeFt - old.altitudeFt) / (hours * 60)) : null;
    const position = { lat: p.lat, lon: p.lon, at: ctx.now, altitudeFt: p.altitudeFt === null ? null : Math.round(p.altitudeFt), speedKt: p.speedKt === null ? null : Math.round(p.speedKt), heading: p.heading === null ? null : Math.round(p.heading), climbFpm };
    const keep = ctx.now - (d.trackedAt ?? 0) >= 60_000;
    tx.set(ref, { ...d, position, ...(keep ? { trackedAt: ctx.now } : {}) });
    if (keep) {
      const point: AircraftPosition = { lat: p.lat, lon: p.lon, altitudeFt: position.altitudeFt, groundspeedKt: position.speedKt, heading: position.heading, verticalSpeedFpm: climbFpm, trend: null, at: ctx.now, measured: true };
      tx.set(tracksCol().doc(id), { points: [...((ts.data()?.points ?? []) as AircraftPosition[]), point].slice(-1500), updatedAt: FieldValue.serverTimestamp() });
    }
  });
  return { ok: true, at: ctx.now };
}

/**
 * Surya cancels one departure. Every ticket on it is cancelled and refunded in full. Where part of the trip has already
 * been flown, staff decide the amount in the booking. Safe to repeat: it goes on with what an earlier try left undone.
 */
export async function cancelDeparture(ctx: CallContext, i: { number: string; date: string; reason: string }) {
  await runFor(i.number, i.date);
  const ref = departuresCol().doc(keyOf(i.number, i.date));
  const orders = await db().runTransaction(async (tx) => {
    const d = read(await tx.get(ref), i.number, i.date);
    if (["TOOK_OFF", "LANDED", "ARRIVED"].includes(d.update?.step ?? "")) fail("failed-precondition", "This flight has already taken off.");
    // New orders are refused from here on.
    if (!d.cancelled) tx.set(ref, { ...d, holds: {}, cancelled: { at: ctx.now, reason: i.reason } });
    return Object.keys(d.orders);
  });
  await writeAuditAsync(ctx, { action: "surya.departure.cancel", entityType: "suryaDeparture", entityId: ref.id, after: { orders: orders.length }, note: i.reason });
  let refunded = 0;
  const toCheck: string[] = [];
  for (const id of orders) {
    const o = (await ordersCol().doc(id).get()).data() as unknown as SuryaOrder;
    try {
      const flown = o.legs.some((l) => l.key !== ref.id && l.departEpoch < ctx.now);
      const cancelledAt = o.cancelledAt ?? (await cancelOrder(id, ctx.now));
      const before = await loadFlight(o.bookingId);
      if (before.status !== "CANCELLED") await applyOrder(o.bookingId, asOrder(id, { ...o, cancelledAt }), ctx.now, !flown);
      const b = await loadFlight(o.bookingId);
      if (b.review?.code !== "cancelled_by_airline") continue;
      if (flown) toCheck.push(b.reference);
      else {
        await settleAirlineCancellation(ctx, o.bookingId, b.payment!.amountPaise, `Flight cancelled by Surya Airlines: ${i.reason}`);
        refunded++;
      }
    } catch (e) {
      console.error("[flights] cancellation not finished for one booking", o.bookingId, (e as Error).message);
      toCheck.push(o.metadata.surya_reference ?? o.bookingId);
    }
  }
  return { refunded, toCheck };
}
