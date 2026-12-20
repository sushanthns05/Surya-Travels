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
  { code: "DEMO_SIGNAL", label: "Unexpected Signal Drop", note: "Temporary signal failure near the junction; cleared at cautious speed" },
  { code: "DEMO_EMERGENCY_BRAKE", label: "Emergency Brake / Chain Pull", note: "Brief unexpected halt for safety check after an emergency brake application" },
  { code: "DEMO_CROSSING", label: "Express Crossing", note: "Held on loop line to let a higher-priority express train cross safely" },
  { code: "DEMO_MAINTENANCE", label: "Caution / Track Check", note: "Unexpected speed restriction for quick track safety inspection" },
  { code: "DEMO_WEATHER", label: "Heavy Rain / Low Visibility", note: "Reduced running speed briefly due to heavy downpour on this section" },
  { code: "DEMO_CONGESTION", label: "Platform Congestion", note: "Awaiting platform clearance at the upcoming major junction" },
] as const;

const NORMAL_DELAY_MINUTES = [1, 2, 3, 4] as const;
const WORST_CASE_DELAY_MINUTES = [12, 18, 25, 30] as const;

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
  // Premium superfast fleet: ~85% run strictly on time; ~15% hit an occasional unexpected mid-route delay.
  if (h % 20 >= 3) return null;

  const reason = DEMO_REASONS[(h >>> 4) % DEMO_REASONS.length]!;
  // Almost always < 5 min; only rare worst-case incidents (10% of delayed runs) go up to 30 min max.
  const isWorstCase = (h >>> 16) % 10 === 0;
  const delayMinutes = isWorstCase
    ? WORST_CASE_DELAY_MINUTES[(h >>> 8) % WORST_CASE_DELAY_MINUTES.length]!
    : NORMAL_DELAY_MINUTES[(h >>> 8) % NORMAL_DELAY_MINUTES.length]!;
  const fromIndex = stopCount > 2 ? 1 + ((h >>> 12) % Math.max(1, stopCount - 2)) : 0;

  return {
    delayMinutes,
    fromIndex,
    code: reason.code,
    label: reason.label,
    note: reason.note,
  };
}

