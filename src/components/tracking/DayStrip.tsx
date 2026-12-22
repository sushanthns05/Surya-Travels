import clsx from "clsx";
import { todayDateInput } from "@/services/tracking";

/** Today plus the next `days` days (and yesterday first, when `withYesterday`), as IST YYYY-MM-DD strings. */
export function upcomingDates(days = 4, withYesterday = false): string[] {
  const base = todayDateInput();
  const [y, m, d] = base.split("-").map(Number);
  const from = withYesterday ? -1 : 0;
  return Array.from({ length: days + 1 - from }, (_, i) => {
    const dt = new Date(Date.UTC(y!, m! - 1, d! + from + i));
    return dt.toISOString().slice(0, 10);
  });
}

function label(date: string, offset: number): { top: string; bottom: string } {
  const dt = new Date(`${date}T00:00:00Z`);
  const bottom = dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  const top = offset === -1 ? "Yesterday" : offset === 0 ? "Today" : offset === 1 ? "Tomorrow" : dt.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
  return { top, bottom };
}

/** Pick which run to track: today or any of the next 4 days, and yesterday's while it is still running (or always, with `yesterday`). */
export function DayStrip({ value, onPick, liveDate, yesterday = false }: { value: string; onPick: (date: string) => void; liveDate?: string | null; yesterday?: boolean }) {
  // Yesterday's run is offered while it is still on the move (a journey that started last evening).
  const withYesterday = yesterday || (!!liveDate && liveDate < todayDateInput());
  const dates = upcomingDates(4, withYesterday || value < todayDateInput());
  const first = withYesterday || value < todayDateInput() ? -1 : 0;
  return (
    <div role="radiogroup" aria-label="Journey date" className="flex gap-2 overflow-x-auto pb-1">
      {dates.map((d, i) => {
        const l = label(d, first + i);
        const active = d === value;
        return (
          <button
            key={d}
            role="radio"
            aria-checked={active}
            onClick={() => onPick(d)}
            className={clsx(
              "min-w-[76px] shrink-0 rounded-xl border px-3 py-2 text-center text-xs transition",
              active ? "border-navy-900 bg-navy-900 text-white" : "border-line bg-white text-ink hover:border-navy-900/40",
            )}
          >
            <span className="block font-semibold">{l.top}{d === liveDate && <span className="ml-1 inline-block size-1.5 animate-pulse rounded-full bg-emerald-400 align-middle" aria-label="running now" />}</span>
            <span className={clsx("block", active ? "text-white/80" : "text-muted")}>{l.bottom}</span>
          </button>
        );
      })}
    </div>
  );
}
