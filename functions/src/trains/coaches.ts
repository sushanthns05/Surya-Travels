/** Where each coach stands on the platform: shown to customers, and set by the admins for each train. */
import type { CallContext } from "../lib/context";
import { fail } from "../lib/errors";
import { coachesAt, coachOrderOf, coachOrderProblem, usualCoachOrder, type CoachPosition } from "../shared";
import { loadTrain } from "./service";

export async function getCoachPosition(q: { trainId: string; station?: string }): Promise<CoachPosition> {
  const train = await loadTrain(q.trainId);
  const station = q.station ?? train.stops[0]!.code;
  if (!train.stops.some((s) => s.code === station)) fail("invalid-argument", "This train does not stop at that station.");
  return { trainNumber: train.number, station, ...coachesAt(train, station) };
}

/** What the admin form starts from. */
export async function getCoachOrder(trainId: string) {
  const train = await loadTrain(trainId);
  return { ...coachOrderOf(train), usual: usualCoachOrder(train.classes), reversesAt: train.reversesAt ?? [], stations: train.stops.slice(1, -1).map((s) => s.code) };
}

/** Checked here; saved with an audit entry by the admin service. An empty order goes back to the usual one. */
export async function checkedCoachOrder(_ctx: CallContext, input: { trainId: string; order: string[]; reversesAt: string[] }) {
  const train = await loadTrain(input.trainId);
  const problem = input.order.length ? coachOrderProblem(input.order, train.classes) : null;
  if (problem) fail("invalid-argument", problem);
  const between = new Set(train.stops.slice(1, -1).map((s) => s.code));
  const wrong = input.reversesAt.filter((c) => !between.has(c));
  if (wrong.length) fail("invalid-argument", `${wrong.join(", ")} is not a stop between the first and last station.`);
  return { coachOrder: input.order.length ? input.order : null, reversesAt: [...new Set(input.reversesAt)] };
}
