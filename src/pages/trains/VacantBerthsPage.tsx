import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { clsx } from "clsx";
import { Armchair, RefreshCw, Search, TrainFront } from "lucide-react";
import { Alert, Button, EmptyState, PageHeader, Spinner } from "@/components/common/ui";
import { useAsync } from "@/hooks/useAsync";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { publicApi } from "@/services/api";
import { addDays, formatDateIST, formatDateTimeIST, getStation, isValidDateString, todayIST, type TrainClass } from "@shared";
import { mark, say, tr, useLang } from "@/i18n";

interface VacantChart {
  train: { id: string; number: string; name: string; from: string; fromName: string; to: string; toName: string; departure: string };
  startDate: string;
  state: "NOT_RUNNING" | "CANCELLED" | "NOT_PREPARED" | "COMPLETED" | "PREPARED";
  chartAt: number;
  at: number;
  classes: { classCode: TrainClass; className: string; vacant: number }[];
  classCode: TrainClass | null;
  coaches: { coach: string; berths: { berth: number; type: string; free?: { from: string; to: string }[] }[] }[];
  kept: number;
  book: { from: string; to: string; date: string } | null;
}
interface TrainHit { id: string; number: string; name: string; from: string; to: string }

const TYPES: Record<string, string> = { LB: mark("Lower"), MB: mark("Middle"), UB: mark("Upper"), SL: mark("Side lower"), SU: mark("Side upper"), WS: mark("Window"), MS: mark("Middle seat"), AS: mark("Aisle") };
const stationName = (c: string) => getStation(c)?.name ?? c;

/** Public chart of vacant berths by train, date and coach. It shows berths only, never passengers. */
export function VacantBerthsPage() {
  useLang();
  useDocumentTitle(tr("Vacant berths"));
  const [params, setParams] = useSearchParams();
  const trainId = params.get("train") ?? "";
  const date = isValidDateString(params.get("date") ?? "") ? params.get("date")! : todayIST();
  const cls = params.get("class") ?? "";
  const set = (v: Record<string, string>) => setParams((p) => { for (const [k, x] of Object.entries(v)) if (x) p.set(k, x); else p.delete(k); return p; }, { replace: true });
  const { data, loading, error, refresh } = useAsync(() => (trainId ? publicApi<VacantChart>("vacantBerths", { trainId, startDate: date, ...(cls ? { classCode: cls } : {}) }) : Promise.resolve(null)), [trainId, date, cls]);
  const [coach, setCoach] = useState("");
  const shown = data?.coaches.find((c) => c.coach === coach) ?? data?.coaches[0];
  const whole = shown?.berths.filter((b) => !b.free) ?? [];
  const partly = shown?.berths.filter((b) => b.free) ?? [];

  return (
    <div className="container-page max-w-3xl py-8">
      <PageHeader title={tr("Vacant berths")} subtitle={tr("See which berths are empty on a train once its chart is prepared, 4 hours before it leaves its first station.")} />
      <TrainPicker onPick={(t) => { setCoach(""); set({ train: t.id, class: "" }); }} />
      {trainId && (
        <div className="mt-4 max-w-xs">
          <label htmlFor="vb-date" className="label">{tr("Date the train leaves its first station")}</label>
          <input id="vb-date" type="date" className="input" value={date} min={addDays(todayIST(), -4)} max={addDays(todayIST(), 1)} onChange={(e) => { setCoach(""); set({ date: e.target.value }); }} />
        </div>
      )}
      <div className="mt-6" aria-live="polite">
        {!trainId ? null : loading && !data ? <Spinner label={tr("Loading vacant berths")} /> : error ? <Alert kind="error">{error}</Alert> : data && (
          <section className="card overflow-hidden">
            <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line p-4 sm:p-5">
              <div className="min-w-0">
                <h2 className="font-semibold"><span className="mr-2 rounded bg-navy-50 px-1.5 py-0.5 text-xs font-bold text-navy-900">{data.train.number}</span>{data.train.name}</h2>
                <p className="mt-1 text-sm text-muted">{tr("{0} → {1} · leaves {2} at {3}", data.train.fromName, data.train.toName, formatDateIST(data.startDate), data.train.departure)}</p>
              </div>
              <Button size="sm" variant="outline" loading={loading} icon={<RefreshCw className="size-4" />} onClick={() => void refresh()}>{tr("Refresh")}</Button>
            </header>
            <div className="space-y-5 p-4 sm:p-5">
              {data.state !== "PREPARED" ? (
                <Alert kind={data.state === "CANCELLED" ? "warning" : "info"}>
                  {data.state === "NOT_RUNNING" ? tr("This train does not run on this date.")
                    : data.state === "CANCELLED" ? tr("This train is cancelled on this date.")
                    : data.state === "COMPLETED" ? tr("This train has finished its journey.")
                    : <>{tr("The chart is not prepared yet. Vacant berths appear here from {0}.", <b>{formatDateTimeIST(data.chartAt)}</b>)}</>}
                </Alert>
              ) : (
                <>
                  <div role="group" aria-label={tr("Class")} className="flex flex-wrap gap-2">
                    {data.classes.map((c) => (
                      <button key={c.classCode} type="button" aria-pressed={data.classCode === c.classCode} title={c.className} onClick={() => { setCoach(""); set({ class: c.classCode }); }} className={clsx("min-h-11 rounded-lg border px-3 py-1.5 text-left text-sm", data.classCode === c.classCode ? "border-royal-600 bg-royal-50/50" : "border-line hover:border-royal-600/50")}>
                        <b>{c.classCode}</b> <span className={clsx("text-xs font-semibold", c.vacant ? "text-green-700" : "text-muted")}>{tr("{0} vacant", c.vacant)}</span>
                      </button>
                    ))}
                  </div>
                  {!shown ? <p className="text-sm text-muted">{tr("No berth is vacant in this class.")}</p> : (
                    <>
                      <div role="group" aria-label={tr("Coach")} className="flex flex-wrap gap-2">
                        {data.coaches.map((c) => (
                          <button key={c.coach} type="button" aria-pressed={shown.coach === c.coach} onClick={() => setCoach(c.coach)} className={clsx("min-h-9 rounded-md px-3 text-sm font-semibold", shown.coach === c.coach ? "bg-navy-900 text-white" : "bg-canvas hover:bg-line/60")}>{c.coach} <span className="font-normal opacity-70">({c.berths.length})</span></button>
                        ))}
                      </div>
                      {whole.length > 0 && (
                        <div>
                          <h3 className="mb-2 text-sm font-semibold">{tr("Coach {0}: vacant for the whole route", shown.coach)}</h3>
                          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5 md:grid-cols-6">
                            {whole.map((b) => <li key={b.berth} className="rounded-lg border border-green-600/30 bg-green-50 px-2 py-1.5 text-center"><b className="tabular-nums">{b.berth}</b><span className="block text-xs text-muted">{say(TYPES[b.type] ?? "") ?? b.type}</span></li>)}
                          </ul>
                        </div>
                      )}
                      {partly.length > 0 && (
                        <div>
                          <h3 className="mb-2 text-sm font-semibold">{tr("Coach {0}: vacant for part of the route", shown.coach)}</h3>
                          <ul className="divide-y divide-line rounded-lg border border-line text-sm">
                            {partly.map((b) => <li key={b.berth} className="flex gap-3 px-3 py-2"><b className="w-24 shrink-0 tabular-nums">{b.berth} <span className="font-normal text-muted">{say(TYPES[b.type] ?? "") ?? b.type}</span></b><span className="min-w-0">{b.free!.map((f) => `${stationName(f.from)} → ${stationName(f.to)}`).join(", ")}</span></li>)}
                          </ul>
                        </div>
                      )}
                    </>
                  )}
                  {data.kept > 0 && <p className="text-xs text-muted">{tr("Vacant berths in this class that may be kept for RAC passengers and staff: {0}. So fewer can be booked.", data.kept)}</p>}
                  {data.book ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-canvas p-3">
                      <p className="text-sm"><b>{tr("Current booking is open.")}</b> <span className="text-muted">{tr("Berths are given out when you book.")}</span></p>
                      <Link className="inline-flex h-9 items-center rounded-lg bg-royal-600 px-3 text-sm font-semibold text-white hover:bg-royal-700" to={`/trains/${data.train.id}?${new URLSearchParams({ from: data.book.from, to: data.book.to, date: data.book.date, ...(data.classCode ? { class: data.classCode } : {}) })}`}>{tr("Book from {0}", stationName(data.book.from))}</Link>
                    </div>
                  ) : <p className="text-xs text-muted">{tr("Online booking has closed for this train.")}</p>}
                  <p className="text-xs text-muted">{tr("Updated {0}.", formatDateTimeIST(data.at))}</p>
                </>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function TrainPicker({ onPick }: { onPick: (t: TrainHit) => void }) {
  useLang();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = window.setTimeout(() => setTerm(q.trim()), 300);
    return () => window.clearTimeout(t);
  }, [q]);
  const { data, loading, error } = useAsync(() => (term.length >= 2 ? publicApi<{ trains: TrainHit[] }>("findTrains", { q: term }) : Promise.resolve(null)), [term]);
  return (
    <div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Train number or name, e.g. 14118")} className="input h-12 pl-10" aria-label={tr("Train number or name")} />
      </div>
      {term.length >= 2 && (
        <div className="mt-3">
          {loading ? <Spinner label={tr("Searching trains")} className="py-4" /> : error ? <Alert kind="error">{error}</Alert> : !data?.trains.length ? (
            <EmptyState icon={<TrainFront className="size-6" />} title={tr("No trains found")}>{tr("Check the train number or try part of the name.")}</EmptyState>
          ) : (
            <ul className="card divide-y divide-line">
              {data.trains.map((t) => (
                <li key={t.id}>
                  <button type="button" className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-canvas" onClick={() => { setQ(""); setTerm(""); onPick(t); }}>
                    <span className="min-w-0"><span className="mr-2 rounded bg-navy-50 px-1.5 py-0.5 text-xs font-bold text-navy-900">{t.number}</span><span className="font-medium">{t.name}</span><span className="block text-xs text-muted">{stationName(t.from)} → {stationName(t.to)}</span></span>
                    <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-royal-700"><Armchair className="size-4" aria-hidden />{" "}{tr("Show")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
