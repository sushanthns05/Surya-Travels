/** Admin, Aviation Management: what staff see and do. Passport numbers are never part of any answer. */
import type { CallContext } from "../lib/context";
import { db } from "../lib/firebase";
import { emailProvider } from "../notifications/delivery";
import { paymentMode } from "../lib/settings";
import type { FlightBookingDoc } from "./bookings";
import { AIRLINE_CANCELLED, loadFlight, view } from "./bookings";
import { referenceInfo } from "./reference/service";
import { env, flightConfig, flightSettings } from "./settings";
import { usageReport } from "./usage";

type Row = { id: string } & FlightBookingDoc;
async function all(): Promise<Row[]> {
  const s = await db().collection("flightBookings").get();
  return s.docs.map((d) => ({ ...(d.data() as unknown as FlightBookingDoc), id: d.id })).sort((a, b) => b.createdAtMs - a.createdAtMs);
}
const row = (b: Row) => ({ id: b.id, reference: b.reference, status: b.status, paymentStatus: b.paymentStatus, airline: b.offer.owner.name, route: b.offer.slices.map((s) => `${s.from.iata}-${s.to.iata}`).join(", "), departEpoch: b.departEpoch, passengers: b.passengers.length, totalPaise: b.fare.totalPaise, airlinePnr: b.order?.airlinePnr ?? null, ticketed: b.order?.ticketed ?? false, createdAt: b.createdAtMs, email: b.contact.email, upiUtr: b.upiUtr ?? null, fareExpiresAt: b.offer.expiresAt, review: b.review ?? null });

export async function aviationOverview(ctx: CallContext) {
  const [rows, config, settings, usage] = await Promise.all([all(), flightConfig(ctx), flightSettings(true), usageReport()]);
  const count = (s: string) => rows.filter((b) => b.status === s).length;
  return {
    config: { ...config, map: { ...config.map, mapboxToken: config.map.mapboxToken ? "set" : null } },
    settings,
    reference: referenceInfo(),
    // Only whether each value is set, never the value.
    environment: Object.fromEntries(["DUFFEL_API_TOKEN", "DUFFEL_WEBHOOK_SECRET", "FLIGHT_DATA_KEY", "FLIGHTAWARE_API_KEY", "MAPBOX_ACCESS_TOKEN", "RAZORPAY_KEY_ID", "RAZORPAY_WEBHOOK_SECRET"].map((k) => [k, !!env(k)])),
    channels: { email: emailProvider() || null, payment: paymentMode() },
    counts: { total: rows.length, confirmed: count("CONFIRMED"), paymentReview: count("PAYMENT_REVIEW"), needsReview: count("NEEDS_REVIEW"), airlineCancelled: rows.filter((b) => b.status === "CANCELLED" && b.review?.code === AIRLINE_CANCELLED).length, failed: count("FAILED"), cancelled: count("CANCELLED") },
    todayUsage: usage.days.filter((d) => d.date === usage.days[0]?.date),
    budgetUsd: usage.budgetUsd,
  };
}
export async function aviationBookings(q: { status?: string; text?: string; page: number }) {
  const t = (q.text ?? "").trim().toLowerCase();
  const rows = (await all()).filter((b) => (!q.status || b.status === q.status) && (!t || [b.reference, b.order?.airlinePnr, b.contact.email, ...b.passengers.map((p) => p.name)].some((x) => x?.toLowerCase().includes(t))));
  return { total: rows.length, bookings: rows.slice(q.page * 25, (q.page + 1) * 25).map(row) };
}
export async function aviationBooking(id: string) {
  const b = await loadFlight(id);
  const [pay, ref, notices] = await Promise.all(["payments", "refunds", "flightNotices"].map((c) => db().collection(c).where("bookingId", "==", id).get()));
  return {
    booking: view(id, b),
    supplier: { orderId: b.order?.id ?? null, live: b.providerLive, orderAttempt: b.orderAttempt ?? null, review: b.review ?? null, syncedAt: b.order?.syncedAt ?? null },
    payments: pay!.docs.map((d) => d.data()).map((p) => ({ provider: p.provider, amountPaise: p.amountPaise, status: p.status, utr: p.utr ?? null, paymentId: p.paymentId })),
    refunds: ref!.docs.map((d) => ({ id: d.id, amountPaise: d.data().amountPaise, status: d.data().status, reason: d.data().reason })),
    notices: notices!.docs.map((d) => d.data()).map((n) => ({ news: n.news, email: n.email, at: n.at })).sort((x, y) => y.at - x.at),
  };
}
export async function aviationPassengers(text = "") {
  const t = text.trim().toLowerCase();
  return { passengers: (await all()).filter((b) => b.status === "CONFIRMED").flatMap((b) => b.passengers.map((p) => ({ bookingId: b.id, reference: b.reference, name: p.name, type: p.type, document: p.document, ticketNumber: p.ticketNumber ?? null, route: row(b).route, departEpoch: b.departEpoch }))).filter((p) => !t || p.name.toLowerCase().includes(t) || p.reference.toLowerCase().includes(t)).slice(0, 200) };
}
export async function aviationMoney() {
  const [pay, ref] = await Promise.all(["payments", "refunds"].map((c) => db().collection(c).where("mode", "==", "flight").get()));
  const at = (d: FirebaseFirestore.DocumentData) => (d.createdAt?.toMillis?.() as number | undefined) ?? 0;
  return {
    payments: pay!.docs.map((d) => d.data()).map((p) => ({ reference: p.reference, bookingId: p.bookingId, provider: p.provider, amountPaise: p.amountPaise, status: p.status, at: at(p) })).sort((a, b) => b.at - a.at).slice(0, 200),
    refunds: ref!.docs.map((d) => ({ id: d.id, ...(d.data() as FirebaseFirestore.DocumentData) }) as FirebaseFirestore.DocumentData).map((r) => ({ id: r.id as string, reference: r.reference, bookingId: r.bookingId, amountPaise: r.amountPaise, status: r.status, reason: r.reason, at: at(r) })).sort((a, b) => b.at - a.at).slice(0, 200),
  };
}
export async function aviationReport(q: { from: number; to: number }) {
  const rows = (await all()).filter((b) => b.createdAtMs >= q.from && b.createdAtMs < q.to);
  const sold = rows.filter((b) => b.order && b.status !== "FAILED");
  const group = (key: (b: Row) => string) => Object.entries(sold.reduce<Record<string, { bookings: number; paise: number }>>((o, b) => { const k = key(b); (o[k] ??= { bookings: 0, paise: 0 }).bookings++; o[k]!.paise += b.fare.totalPaise; return o; }, {})).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.paise - a.paise).slice(0, 20);
  const byStatus = rows.reduce<Record<string, number>>((o, b) => ({ ...o, [b.status]: (o[b.status] ?? 0) + 1 }), {});
  return { started: rows.length, byStatus, confirmed: sold.length, soldPaise: sold.reduce((n, b) => n + b.fare.totalPaise, 0), refundPaise: rows.reduce((n, b) => n + (b.refund?.amountPaise ?? 0), 0), airlines: group((b) => b.offer.owner.name), routes: group((b) => row(b).route) };
}
export async function aviationLog(ctx: CallContext) {
  const [audit, notices, events, tickets] = await Promise.all([
    ctx.role === "support" ? null : db().collection("adminAuditLogs").where("entityType", "in", ["flightBooking", "flightSettings", "flightReference", "suryaFlight", "suryaDeparture"]).get(),
    db().collection("flightNotices").orderBy("at", "desc").limit(100).get(),
    db().collection("flightWebhookEvents").orderBy("createdAt", "desc").limit(50).get(),
    db().collection("supportTickets").orderBy("createdAt", "desc").limit(300).get(),
  ]);
  const at = (d: FirebaseFirestore.DocumentData) => (d.createdAt?.toMillis?.() as number | undefined) ?? 0;
  return {
    audit: (audit?.docs ?? []).map((d) => d.data()).map((a) => ({ action: a.action, entityId: a.entityId, actor: a.actorEmail, role: a.actorRole, note: a.note, at: at(a) })).sort((a, b) => b.at - a.at).slice(0, 150),
    notices: notices.docs.map((d) => d.data()).map((n) => ({ reference: n.reference, news: n.news, email: n.email, at: n.at })),
    events: events.docs.map((d) => d.data()).map((e) => ({ type: e.type, result: e.result, at: at(e) })),
    cases: tickets.docs.map((d) => ({ id: d.id, d: d.data() })).filter(({ d }) => /^STF-/i.test(d.bookingReference ?? "") || /\bSTF-/i.test(d.message ?? "")).map(({ id, d }) => ({ id, subject: d.subject, status: d.status, reference: d.bookingReference ?? null, email: d.email, at: at(d) })),
  };
}
