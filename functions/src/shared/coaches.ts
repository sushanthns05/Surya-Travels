/** Coaches of a train and the order they stand in on the platform. */
import { TRAIN_CLASSES, type Train, type TrainClass } from "./types";

export const COACH_PREFIX: Record<TrainClass, string> = { "1A": "H", "2A": "A", "3A": "B", "3E": "M", SL: "S", CC: "C", EC: "E", "2S": "D" };
export const PER_COACH: Record<TrainClass, number> = { "1A": 24, "2A": 46, "3A": 64, "3E": 80, SL: 72, CC: 78, EC: 56, "2S": 108 };

/** Vehicles nobody books a berth in. */
export const OTHER_COACHES: Record<string, string> = { ENG: "Engine", PC: "Pantry car", GS: "General coach", SLR: "Luggage and guard's coach" };
export const MAX_COACHES = 30;
/** Classes from the engine back, when the admins have not set an order. */
const USUAL_ORDER: TrainClass[] = ["1A", "2A", "3A", "3E", "EC", "CC", "SL", "2S"];

const CLASS_OF_PREFIX = Object.fromEntries(TRAIN_CLASSES.map((c) => [COACH_PREFIX[c], c])) as Record<string, TrainClass>;

/** Class of a passenger coach such as "S3", or null. */
export const coachClass = (code: string): TrainClass | null => {
  const m = /^([A-Z])[1-9]\d?$/.exec(code);
  return m ? (CLASS_OF_PREFIX[m[1]!] ?? null) : null;
};

/** The passenger coaches a train needs for its berths. */
export function neededCoaches(classes: Train["classes"]): string[] {
  return USUAL_ORDER.flatMap((c) => Array.from({ length: Math.ceil((classes[c]?.capacity ?? 0) / PER_COACH[c]) }, (_, i) => `${COACH_PREFIX[c]}${i + 1}`));
}

export const usualCoachOrder = (classes: Train["classes"]): string[] => ["ENG", ...neededCoaches(classes)];

/** "eng, h1 a1  a2" → ["ENG", "H1", "A1", "A2"] */
export const parseCoachOrder = (text: string): string[] => text.toUpperCase().split(/[\s,;>-]+/).filter(Boolean);

/** Why this order can't be used for the train, or null when it can. */
export function coachOrderProblem(order: string[], classes: Train["classes"]): string | null {
  if (order.length > MAX_COACHES) return `A train can have at most ${MAX_COACHES} coaches.`;
  const unknown = order.filter((c) => !OTHER_COACHES[c] && !coachClass(c));
  if (unknown.length) return `Unknown coach: ${unknown.join(", ")}.`;
  if (order.slice(1).includes("ENG")) return "The engine (ENG) goes first.";
  const passenger = order.filter((c) => coachClass(c));
  const twice = passenger.filter((c, i) => passenger.indexOf(c) !== i);
  if (twice.length) return `${[...new Set(twice)].join(", ")} appears twice.`;
  const missing = neededCoaches(classes).filter((c) => !passenger.includes(c));
  if (missing.length) return `Missing coaches that passengers are booked in: ${missing.join(", ")}.`;
  return null;
}

/** The saved order, or the usual one when none was saved or the train has since got more coaches. */
export function coachOrderOf(train: Pick<Train, "classes" | "coachOrder">): { order: string[]; confirmed: boolean } {
  const saved = train.coachOrder;
  return saved?.length && !coachOrderProblem(saved, train.classes) ? { order: saved, confirmed: true } : { order: usualCoachOrder(train.classes), confirmed: false };
}

/**
 * Coaches from the front of the train as it comes into a station. Where a train leaves in the opposite direction, the
 * engine goes to the other end, so the coaches stand the other way round from the next station on.
 */
export function coachesAt(train: Pick<Train, "classes" | "coachOrder" | "reversesAt" | "stops">, station: string): { coaches: string[]; confirmed: boolean } {
  const { order, confirmed } = coachOrderOf(train);
  const at = train.stops.findIndex((s) => s.code === station);
  const turns = (train.reversesAt ?? []).filter((c) => {
    const i = train.stops.findIndex((s) => s.code === c);
    return i > 0 && i < at;
  }).length;
  if (turns % 2 === 0) return { coaches: order, confirmed };
  const engine = order[0] === "ENG";
  return { coaches: [...(engine ? ["ENG"] : []), ...order.slice(engine ? 1 : 0).reverse()], confirmed };
}

/** Place of a coach counted from the front, not counting the engine: 1 = first coach. Null when it isn't in the train. */
export function coachPlace(coaches: string[], code: string): number | null {
  const i = coaches.filter((c) => c !== "ENG").indexOf(code);
  return i < 0 ? null : i + 1;
}

export interface CoachPosition {
  trainNumber: string;
  station: string;
  /** From the front of the train at this station. */
  coaches: string[];
  /** False while the admins have not set the order for this train. */
  confirmed: boolean;
}
