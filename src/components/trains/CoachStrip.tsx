import { clsx } from "clsx";
import { TrainFront } from "lucide-react";
import { useAsync } from "@/hooks/useAsync";
import { say, tr, useLang } from "@/i18n";
import { publicApi } from "@/services/api";
import { coachPlace, getStation, OTHER_COACHES, type CoachPosition } from "@shared";

/** The train as it stands on the platform, engine first, with the passengers' coaches marked. */
export function CoachStrip({ trainId, station, mine, className }: { trainId: string; station: string; mine: string[]; className?: string }) {
  useLang();
  const { data } = useAsync(() => publicApi<CoachPosition>("getCoachPosition", { trainId, station }), [trainId, station]);
  if (!data) return null;
  const own = [...new Set(mine)].filter((c) => data.coaches.includes(c));
  const engine = data.coaches[0] === "ENG";
  return (
    <section className={className} aria-label={tr("Coach position")}>
      <h2 className="text-sm font-semibold">{tr("Coach position at {0}", getStation(station)?.name ?? station)}</h2>
      {own.map((c) => (
        <p key={c} className="mt-1 text-sm">
          {engine ? tr("{0} is coach {1} from the engine.", <b>{c}</b>, coachPlace(data.coaches, c)) : tr("{0} is coach {1} from the front.", <b>{c}</b>, coachPlace(data.coaches, c))}
        </p>
      ))}
      <ol className="mt-2 flex gap-1 overflow-x-auto pb-2" tabIndex={0}>
        {data.coaches.map((c, i) => (
          <li key={i} title={OTHER_COACHES[c] ? say(OTHER_COACHES[c]) : undefined} aria-current={own.includes(c) || undefined} className={clsx("grid h-9 min-w-10 shrink-0 place-items-center rounded-md border px-1.5 text-xs font-semibold", own.includes(c) ? "border-royal-600 bg-royal-600 text-white" : c === "ENG" ? "border-navy-900 bg-navy-900 text-white" : "border-line bg-canvas text-muted")}>
            {c === "ENG" ? <TrainFront className="size-4" aria-label={tr("Engine")} /> : c}
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted">{data.confirmed ? tr("The order can change on the day. Check the display on the platform.") : tr("This is the usual order for this train. Check the display on the platform.")}</p>
    </section>
  );
}
