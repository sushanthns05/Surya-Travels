import clsx from "clsx";
import { todayDateInput } from "@/services/tracking";

/** Today plus the next `days` days, as IST YYYY-MM-DD strings. */
export function upcomingDates(days = 4): string[] {
  const base = todayDateInput();
  const [y, m, d] = base.split("-").map(Number);
  return Array.from({ length: days + 1 }, (_, i) => {
    const dt = new Date(Date.UTC(y!, m! - 1, d! + i));
    return dt.toISOString().slice(0, 10);
  });
}

function label(date: string, i: number): { top: string; bottom: string } {
  const dt = new Date(`${date}T00:00:00Z`);
  const bottom = dt.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  const top = i === 0 ? "Today" : i === 1 ? "Tomorrow" : dt.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
  return { top, bottom };
}

/** Pick which run to track: today or any of the next 4 days. */
export function DayStrip({ value, onPick }: { value: string; onPick: (date: string) => void }) {
  const dates = upcomingDates(4);
  return (
    <div role="radiogroup" aria-label="Journey date" className="flex gap-2 overflow-x-auto pb-1">
      {dates.map((d, i) => {
        const l = label(d, i);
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
            <span className="block font-semibold">{l.top}</span>
            <span className={clsx("block", active ? "text-white/80" : "text-muted")}>{l.bottom}</span>
          </button>
        );
      })}
    </div>
  );
}
