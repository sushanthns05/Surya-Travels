/**
 * Surya line control on the server: one plan for every Surya train run from three days ago to four days ahead,
 * built from the timetable plus the delays reported by operations, with runs that are cancelled left out. The
 * plan says where each train waits for another (crossing, precedence, following) — see shared/lineControl.ts.
 *
 * It is rebuilt in the background at most every few minutes, and straight away when operations report a delay,
 * cancel a run or change a section's tracks. Building it takes several seconds of CPU for the whole network, so
 * it runs in a worker thread (planWorker.ts): the server keeps answering requests while it works.
 */
import { getRealFrom, getRetimeFrom } from "../lib/timetable";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { FieldValue } from "firebase-admin/firestore";
import { catalog, onInvalidate } from "../lib/catalogCache";
import { db } from "../lib/firebase";
import { fail } from "../lib/errors";
import { writeAuditAsync } from "../lib/audit";
import type { CallContext } from "../lib/context";
import { computePlan, type PlanInput, type PlanOutput, type SectionInfo } from "./planCompute";
import {
  addDays,
  getStation,
  HOLD_LABELS,
  runsOn,
  sectionKey,
  todayIST,
  type LinePlanResult,
  type RunPlan,
  type Tracks,
  type Train,
} from "../shared";

const WINDOW_BACK = 3;
const WINDOW_AHEAD = 4;
const MAX_AGE_MS = 5 * 60_000;
const MIN_REBUILD_GAP_MS = 30_000;

export type { SectionInfo };

// ── Worker thread ────────────────────────────────────────────────────────────────────────────────────────────
let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (r: PlanOutput) => void; reject: (e: Error) => void }>();

function failAll(err: Error): void {
  for (const p of pending.values()) p.reject(err);
  pending.clear();
  worker = null;
}

/** Runs computePlan in the worker thread when the compiled worker is there (production), else inline (tests). */
function computeOffThread(input: PlanInput): Promise<PlanOutput> {
  const file = join(__dirname, "planWorker.js");
  if (process.env.LINE_PLAN_INLINE === "1" || !existsSync(file)) return Promise.resolve().then(() => computePlan(input));
  if (!worker) {
    const w = new Worker(file);
    w.unref();
    w.on("message", (m: { id: number; ok: boolean; result?: PlanOutput; error?: string }) => {
      const p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result!);
      else p.reject(new Error(m.error ?? "Line plan failed"));
    });
    w.on("error", (e) => failAll(e instanceof Error ? e : new Error(String(e))));
    w.on("exit", () => failAll(new Error("Line plan worker stopped")));
    worker = w;
  }
  const id = nextId++;
  return new Promise<PlanOutput>((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker!.postMessage({ id, input });
  });
}

export interface LinePlan extends LinePlanResult {
  builtAt: number;
  from: string;
  to: string;
  sections: Map<string, SectionInfo>;
}

async function buildPlan(now: number, centre?: string): Promise<LinePlan> {
  const today = centre ?? todayIST(now);
  const from = addDays(today, -WINDOW_BACK);
  const to = addDays(today, WINDOW_AHEAD);
  const trains = ((await catalog<Omit<Train, "id">>("trains", now)) as Train[]).filter((t) => t.active);

  const [delaySnap, cancelSnap, overrideSnap] = await Promise.all([
    db().collection("trainRunStatus").where("startDate", ">=", from).get().catch(() => null),
    db().collection("schedules").where("cancelled", "==", true).get().catch(() => null),
    db().collection("lineSections").get().catch(() => null),
  ]);
  const delays: PlanInput["delays"] = [];
  for (const d of delaySnap?.docs ?? []) {
    const v = d.data() as { trainId?: string; startDate?: string; delayMinutes?: number; fromStation?: string };
    if (v.trainId && v.startDate && v.startDate <= to && (v.delayMinutes ?? 0) > 0) delays.push([`${v.trainId}_${v.startDate}`, { minutes: v.delayMinutes!, fromStation: v.fromStation ?? "" }]);
  }
  const cancelled: string[] = [];
  for (const d of cancelSnap?.docs ?? []) {
    const v = d.data() as { mode?: string; entityId?: string; date?: string };
    if (v.mode === "train" && v.entityId && v.date) cancelled.push(`${v.entityId}_${v.date}`);
  }
  const overrides: [string, Tracks][] = [];
  for (const d of overrideSnap?.docs ?? []) {
    const v = d.data() as { tracks?: number };
    if (v.tracks === 1 || v.tracks === 2 || v.tracks === 4) overrides.push([d.id, v.tracks]);
  }

  const retimeFrom = await getRetimeFrom();
  const result = await computeOffThread({ trains, from, to, delays, cancelled, overrides, retimeFrom, realFrom: getRealFrom() });
  return { ...result, builtAt: Date.now(), from, to };
}

let current: LinePlan | null = null;
let building: Promise<LinePlan> | null = null;
let dirty = false;
// Anything an admin changes (or a booking) marks the plan out of date; it is rebuilt on the next request.
onInvalidate(() => {
  dirty = true;
});

function rebuild(now: number): Promise<LinePlan> {
  building ??= buildPlan(now)
    .then((p) => {
      current = p;
      dirty = false;
      return p;
    })
    .finally(() => {
      building = null;
    });
  return building;
}

/** The rolling plan. Returns the current one at once and refreshes it in the background when it is old. */
export async function getLinePlan(now = Date.now()): Promise<LinePlan> {
  if (!current || current.from !== addDays(todayIST(now), -WINDOW_BACK)) return rebuild(now);
  const age = Date.now() - current.builtAt;
  if ((dirty && age > MIN_REBUILD_GAP_MS) || age > MAX_AGE_MS) void rebuild(now).catch(() => undefined);
  return current;
}

/** Rebuilds now and waits for it: after a delay report, a cancellation or a track change. */
export async function refreshLinePlan(now = Date.now()): Promise<LinePlan> {
  if (building) await building.catch(() => undefined);
  dirty = true;
  return rebuild(now);
}

const farPlans = new Map<string, LinePlan>();
/** The plan for one run: from the rolling plan, or (for a date outside it) a plan built around that date. */
export async function runPlanFor(trainId: string, startDate: string, now = Date.now()): Promise<RunPlan | null> {
  try {
    let plan = await getLinePlan(now);
    if (startDate < plan.from || startDate > plan.to) {
      plan = farPlans.get(startDate) ?? (await buildPlan(now, startDate));
      farPlans.set(startDate, plan);
      if (farPlans.size > 4) farPlans.delete(farPlans.keys().next().value!);
    }
    return plan.runs.get(`${trainId}_${startDate}`) ?? null;
  } catch {
    return null;
  }
}
onInvalidate(() => farPlans.clear());

/** Operations: what line control has planned for one day (runs starting that day), with filters. */
export async function linePlanForDay(input: { date?: string; station?: string; train?: string; kind?: string; limit?: number }, now: number) {
  const plan = await getLinePlan(now);
  const date = input.date ?? todayIST(now);
  const usePlan = date >= plan.from && date <= plan.to ? plan : await buildPlan(now, date);
  const trains = ((await catalog<Omit<Train, "id">>("trains", now)) as Train[]);
  const byId = new Map(trains.map((t) => [t.id, t]));
  const station = input.station?.trim().toUpperCase() || null;
  const q = input.train?.trim().toLowerCase() || null;
  const rows: {
    runKey: string; startDate: string; trainNumber: string; trainName: string; type: string; station: string; stationName: string;
    toStation: string; toName: string; minutes: number; kind: string; label: string; departAt: number; otherNumber: string; otherName: string;
  }[] = [];
  const totals = { runs: 0, held: 0, holds: 0, crossings: 0, precedences: 0, following: 0, heldMinutes: 0 };
  for (const [key, rp] of usePlan.runs) {
    const startDate = key.slice(-10);
    if (startDate !== date) continue;
    const t = byId.get(key.slice(0, -11));
    if (!t) continue;
    if (rp.holds.length) totals.held++;
    for (const h of rp.holds) {
      totals.holds++;
      totals.heldMinutes += h.minutes;
      if (h.kind === "CROSSING") totals.crossings++;
      else if (h.kind === "PRECEDENCE") totals.precedences++;
      else totals.following++;
      if (station && h.code !== station) continue;
      if (q && !(t.number.startsWith(q) || t.name.toLowerCase().includes(q) || h.other.number.startsWith(q))) continue;
      if (input.kind && h.kind !== input.kind) continue;
      rows.push({
        runKey: key, startDate, trainNumber: t.number, trainName: t.name, type: t.type, station: h.code, stationName: getStation(h.code)?.name ?? h.code,
        toStation: h.toCode, toName: getStation(h.toCode)?.name ?? h.toCode, minutes: h.minutes, kind: h.kind, label: HOLD_LABELS[h.kind], departAt: h.departAt,
        otherNumber: h.other.number, otherName: h.other.name,
      });
    }
  }
  totals.runs = trains.filter((t) => t.active && runsOn(t, date)).length;
  rows.sort((a, b) => a.departAt - b.departAt);
  return { date, builtAt: usePlan.builtAt, totals, rows: rows.slice(0, Math.min(500, input.limit ?? 300)), more: Math.max(0, rows.length - (input.limit ?? 300)) };
}

/** Operations: the sections and their tracks, busiest first, optionally for one station or train. */
export async function listLineSections(input: { q?: string; tracks?: number; limit?: number }, now: number) {
  const plan = await getLinePlan(now);
  const q = input.q?.trim().toUpperCase() || null;
  let list = [...plan.sections.values()];
  if (q) list = list.filter((s) => s.a === q || s.b === q || (getStation(s.a)?.name ?? "").toUpperCase().includes(q) || (getStation(s.b)?.name ?? "").toUpperCase().includes(q));
  if (input.tracks) list = list.filter((s) => s.tracks === input.tracks);
  list.sort((x, y) => y.trainsPerDay - x.trainsPerDay);
  const counts = { single: 0, double: 0, four: 0, admin: 0 };
  for (const s of plan.sections.values()) {
    if (s.tracks === 1) counts.single++;
    else if (s.tracks === 2) counts.double++;
    else counts.four++;
    if (s.source === "admin") counts.admin++;
  }
  return {
    counts,
    total: list.length,
    sections: list.slice(0, Math.min(500, input.limit ?? 200)).map((s) => ({ ...s, aName: getStation(s.a)?.name ?? s.a, bName: getStation(s.b)?.name ?? s.b })),
  };
}

/** Operations: set how many tracks a section has (null = back to the automatic choice). Re-plans at once. */
export async function setLineTracks(ctx: CallContext, input: { a: string; b: string; tracks: Tracks | null }) {
  const key = sectionKey(input.a, input.b);
  const plan = await getLinePlan(ctx.now);
  if (!plan.sections.has(key)) fail("not-found", "No Surya train runs directly between these two stations.");
  const ref = db().collection("lineSections").doc(key);
  const before = (await ref.get()).data() ?? null;
  if (input.tracks === null) await ref.delete();
  else await ref.set({ tracks: input.tracks, updatedAt: FieldValue.serverTimestamp(), updatedBy: ctx.uid });
  void writeAuditAsync(ctx, { action: "line.tracks.set", entityType: "lineSection", entityId: key, before, after: input.tracks === null ? null : { tracks: input.tracks } });
  const next = await refreshLinePlan(ctx.now);
  return { key, tracks: next.sections.get(key)?.tracks ?? null, stats: next.stats };
}
