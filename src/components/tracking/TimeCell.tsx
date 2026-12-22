import { formatTimeIST } from "@/services/tracking";
import { tr, useLang } from "@/i18n";

/**
 * One side of a stop's timings (arrival or departure). On top, the timetable time; under it, once it has
 * happened, the actual time: green when on time or early, red when late. Before then, an expected time that
 * differs from the timetable shows in amber (late) or green (early).
 */
export function TimeCell({
  scheduled,
  actual,
  expected,
  empty,
  className,
}: {
  scheduled: number | null;
  actual: number | null;
  expected: number | null | undefined;
  empty: string | null;
  className: string;
}) {
  useLang();
  if (scheduled === null) {
    return (
      <div className={`shrink-0 whitespace-nowrap pt-2 ${className}`}>
        <p className="text-[11px] text-slate-300">{empty ?? "—"}</p>
      </div>
    );
  }
  // Compared as the clock shows them: 01:00:40 for 01:00 is on time, not a minute late.
  const minute = (t: number) => Math.floor(t / 60_000);
  const late = actual !== null ? minute(actual) - minute(scheduled) : 0;
  const expLate = actual === null && expected != null ? minute(expected) - minute(scheduled) : 0;
  return (
    <div className={`shrink-0 whitespace-nowrap pt-2 ${className}`}>
      <p className="text-[13px] font-semibold leading-4 tabular-nums text-navy-900">{formatTimeIST(scheduled)}</p>
      {actual !== null ? (
        <p
          className={`mt-1 text-[12px] font-semibold leading-4 tabular-nums ${late > 0 ? "text-red-600" : "text-emerald-600"}`}
          title={late > 0 ? tr("{0} min late", late) : late < 0 ? tr("{0} min early", -late) : tr("On time")}
        >
          {formatTimeIST(actual)}
        </p>
      ) : expLate !== 0 ? (
        <p
          className={`mt-1 text-[11px] font-medium leading-4 tabular-nums ${expLate > 0 ? "text-amber-600" : "text-emerald-600"}`}
          title={expLate > 0 ? tr("Expected {0} min late", expLate) : tr("Expected {0} min early", -expLate)}
        >
          {tr("exp {0}", formatTimeIST(expected!))}
        </p>
      ) : null}
    </div>
  );
}
