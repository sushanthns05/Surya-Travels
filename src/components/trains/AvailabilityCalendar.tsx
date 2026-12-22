import { useState } from "react";
import { clsx } from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Alert, Button, Skeleton } from "@/components/common/ui";
import { availabilityColor, availabilityText } from "@/components/trains/TrainCard";
import { useAsync } from "@/hooks/useAsync";
import { publicApi } from "@/services/api";
import { addDays, CALENDAR_DAYS, dayOfWeek, formatDateIST, formatINR, todayIST, type AvailabilityCalendar as Calendar, type CalendarDay, type TrainClass } from "@shared";
import { dateLocale, mark, say, tr, useLang } from "@/i18n";

const WEEKDAYS = [mark("Sun"), mark("Mon"), mark("Tue"), mark("Wed"), mark("Thu"), mark("Fri"), mark("Sat")];
const SHORT: Partial<Record<CalendarDay["status"], (n: number) => string>> = { AVAILABLE: (n) => tr("{0} left", n), RAC: (n) => `RAC ${n}`, WAITLIST: (n) => `WL ${n}`, NOT_AVAILABLE: () => tr("Full"), BOOKING_CLOSED: () => tr("Closed") };
const dayNumber = (d: string) => Number(d.slice(8));
const month = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString(dateLocale(), { month: "short", timeZone: "UTC" });

/** General quota availability of one class for 30 days. Choosing a day moves the whole page to that date. */
export function AvailabilityCalendar({ trainId, from, to, classCode, date, onPick }: { trainId: string; from: string; to: string; classCode: TrainClass; date: string; onPick: (date: string) => void }) {
  useLang();
  const today = todayIST();
  // Open on the block of 30 days that holds the chosen date.
  const blockOf = (d: string) => addDays(today, Math.max(0, Math.floor((Date.parse(d) - Date.parse(today)) / 86_400_000 / CALENDAR_DAYS)) * CALENDAR_DAYS);
  const [start, setStart] = useState(() => blockOf(date));
  const { data, loading, error, reload } = useAsync(() => publicApi<Calendar>("availabilityCalendar", { trainId, from, to, classCode, start }), [trainId, from, to, classCode, start]);
  const end = addDays(start, CALENDAR_DAYS - 1);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{tr("{0} on other dates {1}", classCode, <span className="font-normal text-muted">{tr("· General quota")}</span>)}</h3>
        <div className="flex items-center gap-1 text-sm">
          <Button size="sm" variant="ghost" aria-label={tr("Earlier dates")} disabled={start <= today} onClick={() => setStart(addDays(start, -CALENDAR_DAYS))} icon={<ChevronLeft className="size-4" />} />
          <span className="whitespace-nowrap tabular-nums text-muted">{dayNumber(start)} {month(start)} – {dayNumber(end)} {month(end)}</span>
          <Button size="sm" variant="ghost" aria-label={tr("Later dates")} disabled={!data || end >= data.lastBookable} onClick={() => setStart(addDays(start, CALENDAR_DAYS))} icon={<ChevronRight className="size-4" />} />
        </div>
      </div>
      {error ? (
        <Alert kind="error" className="mt-2">{error} <button className="font-semibold underline" onClick={() => void reload()}>{tr("Try again")}</button></Alert>
      ) : loading || !data ? (
        <Skeleton className="mt-2 h-64 w-full rounded-lg" />
      ) : (
        <div className="mt-2 grid grid-cols-7 gap-1 text-center">
          {WEEKDAYS.map((d) => <span key={d} className="text-[11px] font-semibold text-muted">{say(d)}</span>)}
          {Array.from({ length: dayOfWeek(data.start) }, (_, i) => <span key={`gap-${i}`} aria-hidden />)}
          {data.days.map((d) => {
            const short = SHORT[d.status]?.(d.count);
            const full = d.status === "NOT_RUNNING" ? tr("does not run") : d.status === "NOT_OPEN_YET" ? tr("booking not open yet") : availabilityText({ status: d.status, count: d.count }).toLowerCase();
            const chosen = d.date === date;
            return (
              <button
                key={d.date}
                disabled={!short}
                aria-pressed={chosen}
                aria-label={`${formatDateIST(d.date)}: ${full}${d.farePaise ? `, ${formatINR(d.farePaise)}` : ""}`}
                onClick={() => onPick(d.date)}
                className={clsx("flex min-h-14 min-w-0 flex-col items-center justify-center rounded-md border px-0.5 py-1 leading-tight", chosen ? "border-royal-600 bg-royal-50 ring-1 ring-royal-600" : short ? "border-line hover:border-royal-600/50" : "border-transparent text-muted opacity-60")}
              >
                <span className="text-sm font-semibold tabular-nums">{dayNumber(d.date)}</span>
                {short ? <span className={clsx("whitespace-nowrap text-[10px] font-semibold sm:text-xs", availabilityColor(d.status as never))}>{short}</span> : <span className="text-[10px]" aria-hidden>–</span>}
                {d.farePaise !== undefined && <span className="hidden text-[11px] tabular-nums text-muted sm:block">{formatINR(d.farePaise)}</span>}
              </button>
            );
          })}
        </div>
      )}
      <p className="mt-2 text-xs text-muted">{tr("Choose a day to see its fare and book. A dash means the train does not run that day, or booking has not opened.")}</p>
    </div>
  );
}
