import { FieldValue } from "firebase-admin/firestore";
import { catalog } from "../lib/catalogCache";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { writeAudit } from "../lib/audit";
import type { CallContext } from "../lib/context";
import { addDays, busStops, getCity, istToEpoch, runsOn, todayIST, type Bus, type RunStop, BUS_DELAY_REASONS, type BusDelayReason } from "../shared";
import { scheduleId } from "../trains/service";
import { getSettings } from "../lib/settings";
import { delayAlertDue, notifyBusDelay } from "../notifications/disruptions";
import { loadBus } from "./service";

export const busRunStatusId = (busId: string, date: string) => `${busId}_${date}`;

/** Approximate road distance from the timetable (average 55 km/h) — used only for the progress display. */
const kmFor = (minutes: number) => Math.round((minutes / 60) * 55);

/**
 * Bus run timeline: boarding points, then dropping points, timed from the departure date (IST).
 * A delay reported by operations shifts every point from `fromPointId` onwards.
 */
export function buildBusRunStops(bus: Bus, date: string, delayMin = 0, fromPointId?: string): RunStop[] {
  // Boarding points, the towns on the way, then the dropping points.
  const pts = busStops(bus).map((p) => ({ ...p, kind: p.kind === "BOARDING" ? "Boarding" : p.kind === "DROPPING" ? "Dropping" : "Stop" }));
  const start = istToEpoch(date, pts[0].time, pts[0].dayOffset);
  const midnight = istToEpoch(date, "00:00");
  const fromIdx = fromPointId ? Math.max(0, pts.findIndex((p) => p.id === fromPointId)) : 0;
  const d = Math.max(0, delayMin) * 60000;
  return pts.map((p, i) => {
    const t = istToEpoch(date, p.time, p.dayOffset);
    const first = i === 0;
    const last = i === pts.length - 1;
    const shift = d > 0 && i >= fromIdx ? d : 0;
    return {
      code: p.id,
      name: p.name,
      city: `${p.kind} · ${getCity(p.cityId)?.name ?? ""}`,
      distanceKm: p.km != null && bus.via?.length ? p.km : kmFor((t - start) / 60000),
      day: Math.floor((t - midnight) / 86_400_000) + 1,
      // A bus stand on the way: it pulls in its halt minutes before it leaves.
      schArr: first ? null : t - (p.kind === "Stop" ? (p.haltMin ?? 0) * 60000 : 0),
      schDep: last ? null : t,
      expArr: first ? null : t - (p.kind === "Stop" ? (p.haltMin ?? 0) * 60000 : 0) + shift,
      expDep: last ? null : t + shift,
    };
  });
}

export function pickBusDate(bus: Bus, now: number): string {
  const today = todayIST(now);
  let upcoming: string | null = null;
  for (let back = 2; back >= -7; back--) {
    const d = addDays(today, -back);
    if (!runsOn(bus, d)) continue;
    const stops = buildBusRunStops(bus, d);
    if (stops[0].schDep! <= now && now < stops[stops.length - 1].schArr!) return d;
    if (stops[0].schDep! > now && !upcoming) upcoming = d;
  }
  return upcoming ?? today;
}

export async function getBusRunningStatus(busId: string, date: string | undefined, now: number) {
  const bus = await loadBus(busId);
  if (!bus.active) fail("not-found", "This bus is not currently in service.");
  const day = date ?? pickBusDate(bus, now);
  const runs = runsOn(bus, day);
  const [statusSnap, schedSnap] = await Promise.all([
    db().collection("busRunStatus").doc(busRunStatusId(bus.id, day)).get(),
    db().collection("schedules").doc(scheduleId("bus", bus.id, day)).get(),
  ]);
  const st = statusSnap.data() as { delayMinutes: number; fromPointId: string; note: string | null; reason?: BusDelayReason | null; reportedAt: number } | undefined;
  const stops = runs ? buildBusRunStops(bus, day, st?.delayMinutes ?? 0, st?.fromPointId) : [];
  return {
    service: { id: bus.id, number: bus.fleetNo, name: bus.name, type: `${getCity(bus.fromCityId)?.name} → ${getCity(bus.toCityId)?.name}`, isDemo: bus.isDemo, runningDays: bus.runningDays },
    startDate: day,
    runsOnDate: runs,
    cancelled: schedSnap.data()?.cancelled === true,
    delay: st && st.delayMinutes > 0 ? { minutes: st.delayMinutes, fromStation: st.fromPointId, fromName: stops.find((s) => s.code === st.fromPointId)?.name ?? null, note: st.note, reason: st.reason ?? null, reasonLabel: st.reason ? (BUS_DELAY_REASONS[st.reason] ?? null) : null, reportedAt: st.reportedAt } : null,
    stops,
    serverNow: now,
    source: st ? "TIMETABLE_AND_OPERATIONS" : "TIMETABLE",
  };
}

export async function findBuses(q: string) {
  const term = q.trim().toLowerCase();
  const all = (await catalog<Omit<Bus, "id">>("buses")) as Bus[];
  return all
    .filter((b) => b.active)
    .filter((b) => {
      const from = getCity(b.fromCityId)?.name.toLowerCase() ?? "";
      const to = getCity(b.toCityId)?.name.toLowerCase() ?? "";
      return b.fleetNo.toLowerCase().includes(term) || `${from} ${to}`.includes(term) || from.startsWith(term) || b.name.toLowerCase().includes(term);
    })
    .sort((a, b) => a.fromCityId.localeCompare(b.fromCityId) || a.toCityId.localeCompare(b.toCityId) || a.departureTime.localeCompare(b.departureTime))
    .slice(0, 30)
    .map((b) => ({ id: b.id, fleetNo: b.fleetNo, name: b.name, from: getCity(b.fromCityId)?.name ?? b.fromCityId, to: getCity(b.toCityId)?.name ?? b.toCityId, departureTime: b.departureTime }));
}

export async function reportBusDelay(ctx: CallContext, input: { busId: string; date: string; delayMinutes: number; fromPointId: string; note?: string | null; reason?: BusDelayReason | null }) {
  const bus = await loadBus(input.busId);
  if (![...bus.boardingPoints, ...bus.droppingPoints].some((p) => p.id === input.fromPointId)) fail("invalid-argument", "That point is not on this bus route.");
  if (!runsOn(bus, input.date)) fail("failed-precondition", "This bus does not run on that date.");
  const ref = db().collection("busRunStatus").doc(busRunStatusId(bus.id, input.date));
  const step = (await getSettings()).booking.delayAlertMinutes;
  const due = await db().runTransaction(async (tx) => {
    const before = await tx.get(ref);
    const alerted = Number(before.data()?.alertedMinutes ?? 0);
    const alert = delayAlertDue(input.delayMinutes, alerted, step);
    if (input.delayMinutes > 0 && !input.reason) fail("invalid-argument", "Choose the reason for the delay.");
    const data = { busId: bus.id, date: input.date, delayMinutes: input.delayMinutes, fromPointId: input.fromPointId, note: input.note ?? null, reason: input.delayMinutes > 0 ? (input.reason ?? null) : null, reportedAt: ctx.now, reportedBy: ctx.uid, alertedMinutes: alert ? input.delayMinutes : alerted, updatedAt: FieldValue.serverTimestamp() };
    tx.set(ref, data);
    writeAudit(ctx, { action: "bus.delay.report", entityType: "busRun", entityId: ref.id, before: before.data() ?? null, after: { ...data, updatedAt: undefined } }, tx);
    return alert;
  });
  const notified = due ? await notifyBusDelay(bus, input.date, input.delayMinutes, ctx.now) : 0;
  return { id: ref.id, notified };
}
