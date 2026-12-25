import { FieldValue } from "firebase-admin/firestore";
import { catalog } from "../lib/catalogCache";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { writeAudit } from "../lib/audit";
import type { CallContext } from "../lib/context";
import { addDays, buildRunStops, getStation, lastRunOver, runsOn, todayIST, TRAIN_DELAY_REASONS, type DelayUpdate, type Train, trainOn, type TrainDelayReason } from "../shared";
import { getSettings } from "../lib/settings";
import { delayAlertDue, notifyTrainDelay } from "../notifications/disruptions";
import { loadTrain, scheduleId } from "./service";
import { getRetimeFrom } from "../lib/timetable";

export const runStatusId = (trainId: string, startDate: string) => `${trainId}_${startDate}`;

interface RunStatusDoc {
  delayMinutes: number;
  fromStation: string;
  note: string | null;
  reason?: TrainDelayReason | null;
  reportedAt: number;
}

export const reasonLabel = (r: string | null | undefined) => (r && r in TRAIN_DELAY_REASONS ? TRAIN_DELAY_REASONS[r as TrainDelayReason] : null);

/** The delay updates published for one run, newest first (at most `limit`). */
export async function delayUpdates(trainId: string, startDate: string, limit = 12): Promise<DelayUpdate[]> {
  try {
    const snap = await db().collection("trainRunEvents").where("runId", "==", runStatusId(trainId, startDate)).get();
    return snap.docs
      .map((d) => d.data() as { at: number; delayMinutes: number; reason?: string | null; note?: string | null; fromStation?: string | null })
      .sort((a, b) => b.at - a.at)
      .slice(0, limit)
      .map((e) => ({ at: e.at, delayMinutes: e.delayMinutes, reason: e.reason ?? null, reasonLabel: reasonLabel(e.reason), note: e.note ?? null, fromStation: e.fromStation ?? null, fromName: e.fromStation ? (getStation(e.fromStation)?.name ?? e.fromStation) : null }));
  } catch {
    return [];
  }
}

function namedStops(train: Train) {
  return train.stops.map((s) => {
    const st = getStation(s.code);
    return { ...s, name: st?.name ?? s.code, city: st?.city ?? "" };
  });
}

/** The run to show when no date is given: the oldest run still on the move, else the next departure. */
export function pickStartDate(train: Train, now: number, retimeFrom: string | null = null): string {
  const today = todayIST(now);
  const spanDays = train.stops[train.stops.length - 1].dayOffset + 1;
  let upcoming: string | null = null;
  for (let back = spanDays; back >= -7; back--) {
    const d = addDays(today, -back);
    if (!runsOn(train, d)) continue;
    const stops = buildRunStops(d, namedStops(trainOn(train, d, retimeFrom)));
    const dep = stops[0].schDep!;
    const arr = stops[stops.length - 1].schArr!;
    if (dep <= now && now < arr) return d;
    if (dep > now && !upcoming) upcoming = d;
  }
  return upcoming ?? today;
}

export async function getRunningStatus(trainId: string, startDate: string | undefined, now: number) {
  const train = await loadTrain(trainId);
  if (!train.active) fail("not-found", "This train is not currently in service.");
  const retimeFrom = await getRetimeFrom();
  const date = startDate ?? pickStartDate(train, now, retimeFrom);
  const runs = runsOn(train, date);
  const [statusSnap, schedSnap] = await Promise.all([
    db().collection("trainRunStatus").doc(runStatusId(train.id, date)).get(),
    db().collection("schedules").doc(scheduleId("train", train.id, date)).get(),
  ]);
  const status = statusSnap.exists ? (statusSnap.data() as RunStatusDoc) : null;
  const named = namedStops(trainOn(train, date, retimeFrom));
  const fromIndex = status ? Math.max(0, named.findIndex((s) => s.code === status.fromStation)) : 0;
  return {
    train: { id: train.id, number: train.number, name: train.name, type: train.type, isDemo: train.isDemo, runningDays: train.runningDays },
    service: { id: train.id, number: train.number, name: train.name, type: train.type, isDemo: train.isDemo, runningDays: train.runningDays },
    startDate: date,
    runsOnDate: runs,
    cancelled: schedSnap.data()?.cancelled === true,
    delay: status && status.delayMinutes > 0 ? { minutes: status.delayMinutes, fromStation: status.fromStation, fromName: getStation(status.fromStation)?.name ?? null, note: status.note, reason: status.reason ?? null, reasonLabel: reasonLabel(status.reason), reportedAt: status.reportedAt } : null,
    stops: runs ? buildRunStops(date, named, status?.delayMinutes ?? 0, fromIndex) : [],
    serverNow: now,
    source: status ? "TIMETABLE_AND_OPERATIONS" : "TIMETABLE",
  };
}

/** Light-weight train lookup by number or name for the running-status page. */
export async function findTrains(q: string, now = Date.now()) {
  const term = q.trim().toLowerCase();
  const all = (await catalog<Omit<Train, "id">>("trains")) as Train[];
  return all
    .filter((t) => t.active && !lastRunOver(t, now))
    .filter((t) => t.number.startsWith(term) || t.name.toLowerCase().includes(term))
    .sort((a, b) => a.number.localeCompare(b.number))
    .slice(0, 12)
    .map((t) => ({ id: t.id, number: t.number, name: t.name, from: t.stops[0].code, to: t.stops[t.stops.length - 1].code, isDemo: t.isDemo }));
}

/** Operations staff record a delay for a specific run; it propagates to expected times from that station on. */
export async function reportTrainDelay(ctx: CallContext, input: { trainId: string; startDate: string; delayMinutes: number; fromStation: string; note?: string | null; reason?: TrainDelayReason | null }) {
  const train = await loadTrain(input.trainId);
  if (!train.stops.some((s) => s.code === input.fromStation)) fail("invalid-argument", "That station is not on this train's route.");
  if (!runsOn(train, input.startDate)) fail("failed-precondition", "This train does not run on that date.");
  const ref = db().collection("trainRunStatus").doc(runStatusId(train.id, input.startDate));
  const step = (await getSettings()).booking.delayAlertMinutes;
  const due = await db().runTransaction(async (tx) => {
    const before = await tx.get(ref);
    const alerted = Number(before.data()?.alertedMinutes ?? 0);
    const alert = delayAlertDue(input.delayMinutes, alerted, step);
    if (input.delayMinutes > 0 && !input.reason) fail("invalid-argument", "Choose the reason for the delay.");
    const reason = input.delayMinutes > 0 ? (input.reason ?? null) : null;
    const data = { trainId: train.id, startDate: input.startDate, delayMinutes: input.delayMinutes, fromStation: input.fromStation, note: input.note ?? null, reason, reportedAt: ctx.now, reportedBy: ctx.uid, alertedMinutes: alert ? input.delayMinutes : alerted, updatedAt: FieldValue.serverTimestamp() };
    tx.set(ref, data);
    // Kept as a timeline so customers can see how the delay developed and why.
    tx.set(db().collection("trainRunEvents").doc(), { runId: ref.id, trainId: train.id, startDate: input.startDate, at: ctx.now, delayMinutes: input.delayMinutes, reason, note: input.note ?? null, fromStation: input.fromStation, by: ctx.uid });
    writeAudit(ctx, { action: "train.delay.report", entityType: "trainRun", entityId: ref.id, before: before.data() ?? null, after: { ...data, updatedAt: undefined } }, tx);
    return alert;
  });
  const notified = due ? await notifyTrainDelay(train, input.startDate, input.delayMinutes, input.fromStation, ctx.now) : 0;
  return { id: ref.id, notified };
}
