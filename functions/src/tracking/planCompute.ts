/**
 * The CPU-heavy part of building the line plan: turning every train run in the window into planned stops and
 * running line control over them. Pure (no database), so it can run in a worker thread and keep the server
 * free to answer requests while it works — see planWorker.ts and lineControl.ts.
 */
import { trackKm, useRealTimetable } from "../catalog/realTimetable";
import {
  addDays,
  autoTracks,
  buildRunStops,
  isListedTrain,
  planLine,
  runsOn,
  sectionKey,
  sectionLoads,
  type LinePlanResult,
  type PlanRun,
  type Tracks,
  type Train,
  trainOn,
} from "../shared";

export interface SectionInfo {
  key: string;
  a: string;
  b: string;
  /** Trains a day using it, both directions together (averaged over the week). */
  trainsPerDay: number;
  /** Minutes a day a single track would be occupied. */
  busyMinutes: number;
  autoTracks: Tracks;
  tracks: Tracks;
  source: "auto" | "admin";
}

export interface PlanInput {
  trains: Train[];
  from: string;
  to: string;
  /** `${trainId}_${startDate}` → reported delay. */
  delays: [string, { minutes: number; fromStation: string }][];
  /** `${trainId}_${startDate}` of cancelled runs. */
  cancelled: string[];
  /** First start date on the faster Express timetable, or null while it is off. */
  retimeFrom?: string | null;
  /** When the timetable on real track distances started, or null before that. */
  realFrom?: number | null;
  /** Section key → tracks set by an admin. */
  overrides: [string, Tracks][];
}

export type PlanOutput = LinePlanResult & { sections: Map<string, SectionInfo> };

/** Stretches this long have passing loops along the way, so trains going opposite ways need not wait at their ends. */
const LOOP_KM = 25;
/** Lines with this many trains a day are double track. */
const DOUBLE_FROM = 16;

/**
 * Trains of the list of 26 December 2026 are planned on their own, apart from the last runs of the timetable before
 * it: those keep the plan they left with, so nothing jumps on the map while they finish.
 */
export function computePlan(input: PlanInput): PlanOutput {
  const last = input.trains.filter((t) => t.serviceEndDate && !isListedTrain(t));
  if (!last.length || !input.trains.some(isListedTrain)) return planTogether(input);
  const ended = new Set(last.map((t) => t.id));
  const before = planTogether({ ...input, trains: last });
  const now = planTogether({ ...input, trains: input.trains.filter((t) => !ended.has(t.id)) });
  const [a, b] = [before.stats, now.stats];
  const sum = Object.fromEntries(Object.keys(b).map((k) => [k, k === "maxHoldMinutes" ? Math.max(a[k], b[k]) : a[k as keyof typeof a] + b[k as keyof typeof b]])) as unknown as typeof b;
  return { runs: new Map([...before.runs, ...now.runs]), rejected: [...before.rejected, ...now.rejected], stats: sum, sections: now.sections };
}

function planTogether(input: PlanInput): PlanOutput {
  // The worker thread has its own copy of this setting.
  if (input.realFrom !== undefined) useRealTimetable(input.realFrom);
  const { trains, from, to } = input;
  const delays = new Map(input.delays);
  const cancelled = new Set(input.cancelled);
  const overrides = new Map(input.overrides);

  const listed = trains.some(isListedTrain);
  const sections = new Map<string, SectionInfo>();
  for (const [key, v] of sectionLoads(trains)) {
    let auto = autoTracks(v.trainsPerDay, v.busyMinutes);
    if (auto === 1 && listed && (v.trainsPerDay >= DOUBLE_FROM || (trackKm(v.a, v.b) ?? 0) >= LOOP_KM)) auto = 2;
    const o = overrides.get(key);
    sections.set(key, { key, a: v.a, b: v.b, trainsPerDay: Math.round(v.trainsPerDay * 10) / 10, busyMinutes: Math.round(v.busyMinutes), autoTracks: auto, tracks: o ?? auto, source: o ? "admin" : "auto" });
  }

  const runs: PlanRun[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    for (const t of trains) {
      if (!runsOn(t, date)) continue;
      const key = `${t.id}_${date}`;
      if (cancelled.has(key)) continue;
      const d = delays.get(key);
      const tt = trainOn(t, date, input.retimeFrom ?? null);
      const named = tt.stops.map((s) => ({ ...s, name: s.code, city: "" }));
      const fromIdx = d ? Math.max(0, tt.stops.findIndex((s) => s.code === d.fromStation)) : 0;
      const rs = buildRunStops(date, named, d?.minutes ?? 0, fromIdx);
      runs.push({ key, trainId: t.id, number: t.number, name: t.name, type: t.type, rank: t.featured ? -1 : 0, startDate: date, stops: rs.map((s) => ({ code: s.code, km: s.distanceKm, arr: s.expArr, dep: s.expDep })) });
    }
  }
  const result = planLine(runs, { tracksOf: (a, b) => sections.get(sectionKey(a, b))?.tracks ?? 2, fixedOrigins: true });
  return { ...result, sections };
}
