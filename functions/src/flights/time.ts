/** Airlines give local airport times without an offset; these turn them into moments and back. */
import { zoneAt } from "../shared/zones";

const formats = new Map<string, Intl.DateTimeFormat>();
function format(zone: string): Intl.DateTimeFormat {
  let f = formats.get(zone);
  if (!f) formats.set(zone, (f = new Intl.DateTimeFormat("en-GB", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })));
  return f;
}
/** "YYYY-MM-DDTHH:MM" on the clocks of that zone. */
export function epochToLocal(at: number, zone: string): string {
  const p = Object.fromEntries(format(zoneAt(zone, at)).formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export function localToEpoch(local: string, zone: string): number {
  const wall = Date.parse(`${local.slice(0, 16)}Z`);
  const offset = (t: number) => Date.parse(`${epochToLocal(t, zone)}Z`) - Math.floor(t / 60_000) * 60_000;
  // Twice, so that times near a clock change use the offset that holds at that moment.
  return wall - offset(wall - offset(wall));
}
