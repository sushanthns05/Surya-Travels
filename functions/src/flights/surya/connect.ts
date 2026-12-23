/**
 * Trips on more than one Surya flight. A connection is offered only where the timetable really allows it: the next flight
 * leaves from the airport the last one reaches, with time to change and no more than about a day of waiting.
 */
import { addDays } from "../../shared";
import type { SuryaFlight } from "../../shared/suryaFlights";
import { airport } from "../reference/service";
import { km, runOf, runsOn, type Run } from "./timetable";

const MIN = 60_000;
/** Time to change flights: longer when passports are checked. */
export const changeTime = (a: Run, b: Run) => ([a.from, a.to, b.to].every((x) => x.countryCode === a.from.countryCode) ? 60 : 90) * MIN;
export const canChange = (a: Run, b: Run) => a.to.iata === b.from.iata && b.departEpoch - a.arriveEpoch >= changeTime(a, b);
export const LONGEST_WAIT = 25 * 60 * MIN;
/** A trip may be up to three times the direct distance. Beyond that it is a detour nobody would choose. */
const DETOUR = 3;

/** Every trip from one airport to another that starts on this date, with at most `stops` changes. */
export function trips(flights: SuryaFlight[], from: string, to: string, date: string, stops: number): Run[][] {
  const last = flights.filter((f) => f.to === to);
  const lastFrom = new Set(last.map((f) => f.from));
  const middle = stops > 1 ? flights.filter((f) => lastFrom.has(f.to) && f.from !== from && f.from !== to && f.to !== from) : [];
  const middleFrom = new Set(middle.map((f) => f.from));
  const start = airport(from), end = airport(to);
  if (!start || !end) return [];
  const direct = km(start, end);
  const out: Run[][] = [];
  const next = (trip: Run[], options: SuryaFlight[]) => {
    const a = trip[trip.length - 1]!;
    const landed = a.arriveLocal.slice(0, 10);
    return options.filter((f) => f.from === a.to.iata).flatMap((f) => [landed, addDays(landed, 1)].filter((d) => runsOn(f, d)).map((d) => runOf(f, d))).filter((b) => canChange(a, b) && b.departEpoch - a.arriveEpoch <= LONGEST_WAIT).map((b) => [...trip, b]);
  };
  for (const f of flights) {
    if (f.from !== from || !runsOn(f, date)) continue;
    if (f.to === to) out.push([runOf(f, date)]);
    else if (stops > 0 && (lastFrom.has(f.to) || middleFrom.has(f.to))) {
      const first = [runOf(f, date)];
      out.push(...next(first, last));
      for (const two of next(first, middle)) out.push(...next(two, last));
    }
  }
  return out.filter((t) => t.length === 1 || t.reduce((n, r) => n + km(r.from, r.to), 0) <= direct * DETOUR);
}

/** Leaves out a trip when another one leaves no earlier, arrives no later and has no more changes. */
export function best(list: Run[][], most: number): Run[][] {
  const leave = (t: Run[]) => t[0]!.departEpoch;
  const arrive = (t: Run[]) => t[t.length - 1]!.arriveEpoch;
  const beats = (a: Run[], b: Run[]) => leave(a) >= leave(b) && arrive(a) <= arrive(b) && a.length <= b.length && (leave(a) > leave(b) || arrive(a) < arrive(b) || a.length < b.length);
  return list.filter((t) => !list.some((x) => x !== t && beats(x, t))).sort((a, b) => arrive(a) - leave(a) - (arrive(b) - leave(b))).slice(0, most);
}
