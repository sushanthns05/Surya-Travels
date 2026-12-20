/**
 * Deterministic demo delay generator for testing and previewing delay banners/reasons.
 * Only active when DEMO_DELAYS_ENABLED=true on Render. Real operations delays and live GPS
 * always take precedence.
 */

export interface DemoDelaySpec {
  delayMinutes: number;
  fromIndex: number;
  code: string;
  label: string;
  note: string;
}

const DEMO_REASONS = [
  { code: "DEMO_SIGNAL", label: "Signal Failure", note: "Temporary signal fault near the preceding junction; cleared at cautious speed" },
  { code: "DEMO_CROSSING", label: "Express Crossing", note: "Held on loop line to let a higher-priority express train cross safely" },
  { code: "DEMO_MAINTENANCE", label: "Track Maintenance", note: "Engineering speed restriction due to scheduled track inspection" },
  { code: "DEMO_WEATHER", label: "Weather / Low Visibility", note: "Reduced running speed due to heavy rain / fog on this section" },
  { code: "DEMO_OHE", label: "Power / OHE Inspection", note: "Brief halt for overhead electric line check before resuming" },
  { code: "DEMO_CONGESTION", label: "Platform Congestion", note: "Awaiting platform clearance at the upcoming major junction" },
] as const;

const DEMO_DELAY_MINUTES = [5, 8, 10, 12, 15, 18] as const;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getDemoDelayForRun(
  trainNumber: string,
  journeyDate: string,
  stopCount: number,
): DemoDelaySpec | null {
  if (process.env.DEMO_DELAYS_ENABLED !== "true") return null;
  if (stopCount < 2) return null;

  const h = hashString(`${trainNumber}:${journeyDate}`);
  // Premium superfast fleet: ~90% run on time; only ~10% experience an occasional situational delay.
  if (h % 10 !== 0) return null;

  const reason = DEMO_REASONS[(h >>> 4) % DEMO_REASONS.length]!;
  const delayMinutes = DEMO_DELAY_MINUTES[(h >>> 8) % DEMO_DELAY_MINUTES.length]!;
  const fromIndex = stopCount > 2 ? 1 + ((h >>> 12) % Math.max(1, stopCount - 2)) : 0;

  return {
    delayMinutes,
    fromIndex,
    code: reason.code,
    label: reason.label,
    note: reason.note,
  };
}

