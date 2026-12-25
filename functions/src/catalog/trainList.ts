/**
 * Surya's train list from 26 December 2026: 978 routes, one train a day each way. The trains going out are 14101 to
 * 15078; each comes back under the same name with a 2 in front (14109 goes to Karwar, 24109 comes back).
 * Six busy routes also have a train every 2 hours each way, 06:00 to 22:00 (15101 to 15209, back 25101 to 25209).
 *
 * trainList.json holds, for each: number, return number, name, type, classes, departure out, departure back, and the
 * stops out and back as "code km arrival departure" (minutes after leaving the first station, along the real track).
 * No two trains leave the same station at the same time. Trains average about 75 km/h between stops (less on a ghat),
 * so an overnight train gets in 1½ to 2 hours before an ordinary train: 14109 leaves KSR at 18:50, Byndoor 03:35.
 */
import LIST from "./trainList.json";
import { classConfig } from "./fareRates";
import { LISTED_ROUTE, minutesToTime, timeToMinutes, type Train, type TrainClass, type TrainStop } from "../shared";

/** The first day of the new list. The trains before it run for the last time the day before. */
export const TRAIN_LIST_DATE = "2026-12-26";

type Row = [number: string, back: string, name: string, type: string, classes: string, start: string, startBack: string, out: string, back: string];

/** Flagship trains, shown first in search results. */
const FEATURED = new Set(["14127", "24127"]);

function stopsOf(start: string, way: string): TrainStop[] {
  const t0 = timeToMinutes(start);
  const rows = way.split(",").map((s) => s.split(" "));
  return rows.map(([code, km, arr, dep], i) => {
    const at = (m: string | undefined) => minutesToTime((t0 + Number(m)) % 1440);
    return {
      code: code!,
      arrival: i === 0 ? null : at(arr),
      departure: i === rows.length - 1 ? null : at(dep),
      dayOffset: Math.floor((t0 + Number(arr)) / 1440),
      distanceKm: Number(km),
    };
  });
}

/** Every train of the new list, running daily from `from`. */
export function buildTrainList(from: string = TRAIN_LIST_DATE): Train[] {
  return (LIST as unknown as Row[]).flatMap(([number, back, name, type, classes, start, startBack, out, home]) =>
    (
      [
        [number, start, out],
        [back, startBack, home],
      ] as const
    ).map(([no, at, way]) => {
      const stops = stopsOf(at, way);
      return {
        id: `st-${no}`,
        number: no,
        name,
        type,
        stops,
        stationCodes: stops.map((s) => s.code),
        runningDays: [0, 1, 2, 3, 4, 5, 6],
        classes: classConfig(classes.split(" ") as TrainClass[], stops[stops.length - 1]!.distanceKm),
        active: true,
        isDemo: false,
        provider: "surya",
        routeId: `${LISTED_ROUTE}${number}`,
        serviceStartDate: from,
        featured: FEATURED.has(no),
      } as Train;
    }),
  );
}

/** The return train of a train on the list: 14109 ↔ 24109. */
export const returnNumber = (number: string): string => (number.startsWith("1") ? "2" : "1") + number.slice(1);
