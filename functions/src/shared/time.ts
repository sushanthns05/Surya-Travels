/**
 * Date/time helpers. All journey dates are "YYYY-MM-DD" strings in Asia/Kolkata (IST)
 * and all clock times are "HH:MM" (24h) IST.
 */
export const IST_OFFSET_MIN = 330;
const DAY_MS = 86_400_000;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidDateString(d: string): boolean {
  const m = DATE_RE.exec(d);
  if (!m) return false;
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return dt.getUTCFullYear() === +m[1] && dt.getUTCMonth() === +m[2] - 1 && dt.getUTCDate() === +m[3];
}

export function isValidTime(t: string): boolean {
  return TIME_RE.test(t);
}

/** Today's date in IST as YYYY-MM-DD. */
export function todayIST(now: number = Date.now()): string {
  return new Date(now + IST_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date ${date}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) + days * DAY_MS).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday */
export function dayOfWeek(date: string): number {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date ${date}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
}

export function timeToMinutes(t: string): number {
  const m = TIME_RE.exec(t);
  if (!m) throw new Error(`Invalid time ${t}`);
  return +m[1] * 60 + +m[2];
}

export function minutesToTime(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Epoch milliseconds for an IST date + time (+ optional day offset). */
export function istToEpoch(date: string, time: string, dayOffset = 0): number {
  const m = DATE_RE.exec(date);
  if (!m) throw new Error(`Invalid date ${date}`);
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return base + dayOffset * DAY_MS + (timeToMinutes(time) - IST_OFFSET_MIN) * 60_000;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((istToEpoch(b, "00:00") - istToEpoch(a, "00:00")) / DAY_MS);
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

export function runningDaysLabel(days: number[]): string {
  if (days.length === 7) return "Daily";
  return [...days].sort((a, b) => a - b).map((d) => DAY_NAMES[d]).join(", ");
}

/** Dates follow the language chosen in the app; the server always uses English unless told otherwise. */
const DATE_LOCALES = { en: "en-IN", hi: "hi-IN-u-nu-latn", kn: "kn-IN-u-nu-latn" } as const;
let dateLang: keyof typeof DATE_LOCALES = "en";
export const setDateLanguage = (lang: keyof typeof DATE_LOCALES) => { dateLang = lang; };

/** Human friendly IST date, e.g. "Sat, 19 Dec 2026". */
export function formatDateIST(date: string, lang = dateLang): string {
  const m = DATE_RE.exec(date);
  if (!m) return date;
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return dt.toLocaleDateString(DATE_LOCALES[lang], { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export function formatDateTimeIST(epochMs: number, lang = dateLang): string {
  return new Date(epochMs).toLocaleString(DATE_LOCALES[lang], {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

/** True when a service runs on `date`: a scheduled weekday on or after its first day of service. */
export function runsOn(s: { runningDays: number[]; serviceStartDate?: string | null; serviceEndDate?: string | null }, date: string): boolean {
  return s.runningDays.includes(dayOfWeek(date)) && (!s.serviceStartDate || date >= s.serviceStartDate) && (!s.serviceEndDate || date <= s.serviceEndDate);
}

/** Completed years on a date. */
export function ageOn(bornOn: string, date: string): number {
  const [by, bm, bd] = bornOn.split("-").map(Number) as [number, number, number];
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}
