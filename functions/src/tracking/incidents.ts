/**
 * Everyday stops out on the line: the small things that hold a train up between stations on a real railway (a
 * crossing train in the loop, points being set for a track change, a signal at danger, a level-crossing gate, cattle
 * on the line, rain, waiting for a platform). Two or three on a night run on the Karwar line (a busy single line
 * at night), one or two on other long runs, now and then one on a short run; usually a few minutes, now and then a
 * quarter of an hour.
 *
 * Worked out from the train, its start date and its stops, so a run always gets the same ones and every page and
 * refresh agrees. Live GPS from the crew and delays recorded by Surya operations take their place. Off with
 * RUN_INCIDENTS=false.
 */

export interface RunIncident {
  /** The section it happens on: between stop `stopIndex` and the next one. */
  stopIndex: number;
  /** Where it stops, km from the section's first station. */
  km: number;
  minutes: number;
  code: string;
  label: string;
  note: string;
  /** Stops in a halt's passing loop (crossing train) rather than at a signal. */
  loop: boolean;
}

const REASONS: { code: string; label: string; note: (next: string) => string; loop?: boolean; nightOnly?: boolean; outer?: boolean }[] = [
  { code: "LINE_CROSSING", label: "Waiting in the loop for a crossing train", note: () => "Held in a passing loop on the single line while a train from the other direction goes by", loop: true },
  { code: "LINE_TRACK_CHANGE", label: "Held for a track change", note: () => "Stopped while the points ahead are set to move the train to the other line" },
  { code: "LINE_SIGNAL", label: "Signal at danger ahead", note: () => "Stopped at a red signal until the section ahead is clear" },
  { code: "LINE_LEVEL_CROSSING", label: "Waiting for a level-crossing gate", note: () => "Waiting for the gate at a level crossing to be closed to road traffic" },
  { code: "LINE_CATTLE", label: "Cattle on the line", note: () => "Brought to a stop for cattle on the track; moving again once it was clear" },
  { code: "LINE_PLATFORM", label: "Waiting for a free platform", note: (next) => `Held at the outer signal of ${next} until a platform is free`, outer: true },
  { code: "LINE_RAIN", label: "Heavy rain, low visibility", note: () => "Stopped briefly in heavy rain and low visibility, then running at caution", nightOnly: true },
];

/** The Karwar line: trains to or from Karwar. */
const KARWAR = "KAWR";

function hashOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function runIncidents(
  trainNumber: string,
  startDate: string,
  stops: { code: string; distanceKm: number; name?: string }[],
  /** First departure, "HH:MM". */
  departure: string | null,
): RunIncident[] {
  if (process.env.RUN_INCIDENTS === "false" || stops.length < 2) return [];
  const h = hashOf(`${trainNumber}|${startDate}|incidents`);
  const hour = Number((departure ?? "12:00").slice(0, 2));
  const night = hour >= 18 || hour < 4;
  const karwar = stops.some((s) => s.code === KARWAR);
  const sections = stops.length - 1;
  // Sections long enough to stop part way along (at least 6 km).
  const usable = stops.slice(0, -1).map((s, i) => i).filter((i) => stops[i + 1]!.distanceKm - stops[i]!.distanceKm >= 6);
  if (!usable.length) return [];

  const r = h % 100;
  let count: number;
  if (karwar && night) count = r < 55 ? 3 : 2;
  else if (karwar) count = r < 60 ? 2 : 1;
  else if (sections >= 8) count = r < 45 ? 2 : r < 90 ? 1 : 0;
  else if (sections >= 3) count = r < 55 ? 1 : 0;
  else count = r < 30 ? 1 : 0;
  count = Math.min(count, usable.length);

  // Spread them along the journey: one in each part.
  const out: RunIncident[] = [];
  const used = new Set<number>();
  for (let n = 0; n < count; n++) {
    const part = usable.filter((i) => Math.floor((i * count) / sections) === n && !used.has(i));
    const pool = part.length ? part : usable.filter((i) => !used.has(i));
    if (!pool.length) break;
    const hn = hashOf(`${trainNumber}|${startDate}|incident|${n}`);
    const i = pool[hn % pool.length]!;
    used.add(i);
    const reasons = REASONS.filter((x) => !x.nightOnly || night);
    const reason = reasons[(hn >>> 8) % reasons.length]!;
    const span = stops[i + 1]!.distanceKm - stops[i]!.distanceKm;
    const km = reason.outer ? Math.max(1, span - 1.5) : Math.round(span * (0.3 + ((hn >>> 16) % 40) / 100) * 10) / 10;
    // Usually 3–9 minutes; now and then 10–15 (more often at night on the Karwar line).
    const longOne = (hn >>> 20) % 100 < (karwar && night ? 25 : 12);
    const minutes = longOne ? 10 + ((hn >>> 4) % 6) : 3 + ((hn >>> 4) % 7);
    out.push({ stopIndex: i, km, minutes, code: reason.code, label: reason.label, note: reason.note(stops[i + 1]!.name ?? stops[i + 1]!.code), loop: !!reason.loop });
  }
  return out.sort((a, b) => a.stopIndex - b.stopIndex);
}

/** Why a train loses time without stopping on the line: a late start, slow running, a longer halt. */
export interface RunCause {
  kind: "LATE_START" | "SLOW" | "DWELL";
  /** LATE_START: 0 (the first station). SLOW: the section from this stop. DWELL: this stop. */
  stopIndex: number;
  minutes: number;
  code: string;
  label: string;
  note: string;
}

const LATE_START = [
  { code: "LATE_START_RAKE", label: "Late start: train being cleaned and checked", note: "Left its first station late while the coaches were cleaned and checked" },
  { code: "LATE_START_MAINTENANCE", label: "Late start: coach maintenance", note: "Left its first station late after a last-minute fix to a coach" },
  { code: "LATE_START_CONNECTION", label: "Late start: waiting for connecting passengers", note: "Held at its first station for passengers from a late connecting train" },
];
const SLOW = [
  { code: "SLOW_TRACK_WORK", label: "Speed restriction: track work", note: "Running slowly past track work on this stretch" },
  { code: "SLOW_CAUTION", label: "Running at caution: track inspection", note: "A caution order is in force on this stretch while the track is inspected" },
  { code: "SLOW_FOLLOWING", label: "Following a slower train", note: "Running behind a slower train on this stretch, with no loop to pass it" },
  { code: "SLOW_WEATHER", label: "Slow running: rain and poor visibility", note: "Running slowly in rain and poor visibility", nightOnly: true },
];
const DWELL = [
  { code: "DWELL_BOARDING", label: "Longer halt: heavy boarding", note: (at: string) => `Stood longer at ${at} while a large number of passengers boarded` },
  { code: "DWELL_PARCELS", label: "Longer halt: parcel and luggage loading", note: (at: string) => `Stood longer at ${at} while parcels and luggage were loaded` },
  { code: "DWELL_CREW", label: "Longer halt: crew change", note: (at: string) => `Stood longer at ${at} for the change of crew` },
];

/**
 * The time a run loses on the way, decided once for the run (the same every time it is looked at). Most runs have a
 * good day; some lose a few minutes; a few have a bad day, more often at night on the Karwar line. Off with
 * RUN_INCIDENTS=false.
 */
export function runCauses(
  trainNumber: string,
  startDate: string,
  stops: { code: string; distanceKm: number; name?: string }[],
  departure: string | null,
): RunCause[] {
  if (process.env.RUN_INCIDENTS === "false" || stops.length < 2) return [];
  const hour = Number((departure ?? "12:00").slice(0, 2));
  const night = hour >= 18 || hour < 4;
  const karwar = stops.some((s) => s.code === KARWAR);
  const m = hashOf(`${trainNumber}|${startDate}|day`) % 100;
  const [good, slight] = karwar && night ? [35, 70] : karwar ? [50, 85] : [60, 90];
  const day = m < good ? 0 : m < slight ? 1 : 2; // good, slightly late, bad
  const pick = <T>(list: T[], h: number) => list[h % list.length]!;
  const out: RunCause[] = [];

  // A late start.
  const hs = hashOf(`${trainNumber}|${startDate}|start`);
  if (hs % 100 < [5, 30, 70][day]!) {
    const r = pick(LATE_START, hs >>> 8);
    const minutes = day === 2 ? 5 + ((hs >>> 16) % 11) : day === 1 ? 3 + ((hs >>> 16) % 6) : 2 + ((hs >>> 16) % 3);
    out.push({ kind: "LATE_START", stopIndex: 0, minutes, ...r });
  }
  // Slow running on a few stretches.
  const slowList = SLOW.filter((x) => !x.nightOnly || night);
  let slow = 0;
  for (let i = 0; i < stops.length - 1 && slow < 3; i++) {
    if (stops[i + 1]!.distanceKm - stops[i]!.distanceKm < 8) continue;
    const h = hashOf(`${trainNumber}|${startDate}|slow|${i}`);
    if (h % 100 >= [4, 12, 25][day]!) continue;
    const r = pick(slowList, h >>> 8);
    const minutes = day === 2 ? 3 + ((h >>> 16) % 7) : 2 + ((h >>> 16) % 4);
    out.push({ kind: "SLOW", stopIndex: i, minutes, code: r.code, label: r.label, note: r.note });
    slow++;
  }
  // A longer halt at a station or two.
  let dwell = 0;
  for (let i = 1; i < stops.length - 1 && dwell < 2; i++) {
    const h = hashOf(`${trainNumber}|${startDate}|dwell|${i}`);
    if (h % 100 >= [4, 10, 18][day]!) continue;
    const r = pick(DWELL, h >>> 8);
    out.push({ kind: "DWELL", stopIndex: i, minutes: 1 + ((h >>> 16) % 4), code: r.code, label: r.label, note: r.note(stops[i]!.name ?? stops[i]!.code) });
    dwell++;
  }
  return out;
}
