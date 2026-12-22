import { Link } from "react-router";
import { ArrowRight, Bus, Repeat, Train } from "lucide-react";
import { Skeleton } from "@/components/common/ui";
import { availabilityColor, availabilityText, isBookableStatus } from "@/components/trains/TrainCard";
import { useAsync } from "@/hooks/useAsync";
import { publicApi } from "@/services/api";
import { formatDateIST,formatINR, getStation, type Alternatives, type Connection, type TrainClass, type TrainSearchResult } from "@shared";
import { sayDuration, tr, useLang } from "@/i18n";

const trainHref = (t: TrainSearchResult, cls?: TrainClass) => `/trains/${t.trainId}?${new URLSearchParams({ from: t.from, to: t.to, date: t.journeyDate, ...(cls ? { class: cls } : {}) })}`;

/** Other Surya trains and buses with confirmed places for everyone, for someone facing RAC, a waiting list or a full train. */
export function OtherWays({ from, to, date, trainId, classCode, passengers, className }: { from: string; to: string; date: string; trainId?: string; classCode?: TrainClass; passengers: number; className?: string }) {
  useLang();
  const { data, loading, error } = useAsync(() => publicApi<Alternatives>("findAlternatives", { from, to, date, trainId, classCode, passengers }), [from, to, date, trainId, classCode, passengers]);
  if (error) return null; // Only a suggestion: the page works without it.
  const none = data && !data.trains.length && !data.buses.length;
  return (
    <section className={className} aria-labelledby="other-ways-h">
      <h3 id="other-ways-h" className="text-sm font-semibold">{tr("Other ways to travel with confirmed seats")}</h3>
      {loading ? <Skeleton className="mt-2 h-24 w-full rounded-lg" /> : none ? (
        <p className="mt-1 text-sm text-muted">{tr("No other Surya train or bus has {0} on this route around this date.", passengers > 1 ? tr("{0} confirmed seats", passengers) : tr("a confirmed seat"))}</p>
      ) : (
        <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
          {data?.trains.map((t) => {
            const best = t.classes.find((c) => c.classCode === classCode) ?? t.classes[0]!;
            return (
              <Row key={`${t.trainId}${t.journeyDate}`} to={trainHref(t, best.classCode)} icon={<Train className="size-4" />} title={`${t.number} ${t.name}`} when={`${t.journeyDate === date ? "" : `${formatDateIST(t.journeyDate)} · `}${t.departure} → ${t.arrival} · ${sayDuration(t.durationMin)}`}>
                <b className="text-green-700">{tr("{0} · {1} left", best.classCode, best.count)}</b> <span className="tabular-nums">{formatINR(best.farePaise)}</span>
              </Row>
            );
          })}
          {data?.buses.map((b) => (
            <Row key={b.busId} to={`/buses/${b.busId}/seats?date=${b.date}&from=${b.fromCityId}&to=${b.toCityId}`} icon={<Bus className="size-4" />} title={tr("Bus · {0}", b.name)} when={`${b.departure} → ${b.arrival} · ${sayDuration(b.durationMin)}`}>
              <b className="text-green-700">{tr("{0} seats left", b.seatsAvailable)}</b> <span className="tabular-nums">{tr("from {0}", formatINR(b.minFarePaise))}</span>
            </Row>
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({ to, icon, title, when, children }: { to: string; icon: React.ReactNode; title: string; when: string; children: React.ReactNode }) {
  return (
    <li>
      <Link to={to} className="flex items-center gap-3 px-3 py-2.5 text-sm hover:bg-royal-50/50">
        <span className="shrink-0 text-muted" aria-hidden>{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{title}</span>
          <span className="block text-xs text-muted">{when}</span>
          <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs">{children}</span>
        </span>
        <ArrowRight className="size-4 shrink-0 text-royal-700" aria-hidden />
      </Link>
    </li>
  );
}

/** A journey with one change. The two trains are separate tickets, so each has its own booking link. */
export function ConnectionCard({ c, preferredClass }: { c: Connection; preferredClass?: TrainClass }) {
  useLang();
  const [a, b] = c.legs;
  return (
    <article className="card p-4 sm:p-5" aria-label={tr("Change at {0}", c.viaName)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">{tr("Change at {0} ({1})", c.viaName, c.via)}</h3>
        <p className="text-sm text-muted">{tr("{0} in all", sayDuration(c.durationMin))}</p>
      </div>
      <LegRow n={1} t={a} preferredClass={preferredClass} />
      <p className="my-2 flex items-center gap-2 rounded-lg bg-canvas px-3 py-2 text-xs text-muted"><Repeat className="size-4 shrink-0" aria-hidden /> {tr("{0} to change trains at {1}", sayDuration(c.changeMin), c.viaName)}</p>
      <LegRow n={2} t={b} preferredClass={preferredClass} />
    </article>
  );
}

function LegRow({ n, t, preferredClass }: { n: 1 | 2; t: TrainSearchResult; preferredClass?: TrainClass }) {
  useLang();
  // The class asked for, or else the cheapest with confirmed seats.
  const open = t.classes.filter((c) => isBookableStatus(c.status)).sort((x, y) => x.farePaise - y.farePaise);
  const best = open.find((c) => c.classCode === preferredClass && c.status === "AVAILABLE") ?? open.find((c) => c.status === "AVAILABLE") ?? open[0]!;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 text-sm">
        <p className="font-medium">{t.number} {t.name}</p>
        <p className="text-muted">{getStation(t.from)?.name} <b className="tabular-nums text-ink">{t.departure}</b> → {getStation(t.to)?.name} <b className="tabular-nums text-ink">{t.arrival}</b></p>
        <p className="text-xs text-muted">{formatDateIST(t.journeyDate)} · {best.classCode} <span className={availabilityColor(best.status)}>{availabilityText(best)}</span> · {formatINR(best.farePaise)}</p>
      </div>
      <Link to={trainHref(t, best.classCode)} className="inline-flex h-10 items-center gap-1 rounded-lg bg-royal-600 px-3 text-sm font-semibold text-white hover:bg-royal-700">{tr("Book train {0}", n)} <ArrowRight className="size-4" /></Link>
    </div>
  );
}
