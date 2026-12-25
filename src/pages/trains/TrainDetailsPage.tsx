import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { clsx } from "clsx";
import { ArrowLeft, ArrowRight, Clock, MapPin, Radio, Route as RouteIcon, Train } from "lucide-react";
import { Alert, Button, DemoBadge, EmptyState, Money, Spinner } from "@/components/common/ui";
import { useMasterList } from "@/services/savedPassengers";
import { PassengerForm, blankPassenger, validatePassengers, type PassengerRow } from "@/components/booking/PassengerForm";
import { availabilityColor, availabilityText, DemandHint, isBookableStatus, quotaView } from "@/components/trains/TrainCard";
import { AvailabilityCalendar } from "@/components/trains/AvailabilityCalendar";
import { OtherWays } from "@/components/trains/OtherWays";
import { useAsync, useLiveRefresh } from "@/hooks/useAsync";
import { quotaFromUrl } from "@/hooks/useQuotas";
import { QuotaPicker } from "@/components/booking/QuotaPicker";
import { useTatkalLive } from "@/services/tatkalLive";
import { TatkalPanel } from "@/components/booking/TatkalCountdown";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { publicApi } from "@/services/api";
import { loadDraft, newIdempotencyKey, saveDraft, type TrainDraft } from "@/utils/draft";
import {
  CHILD_FREE_AGE,
  CONCESSION_KINDS,
  CONCESSION_NAMES,
  concessionQuota,
  addDays,
  formatDateIST, formatDateTimeIST,
  getStation,
  HELD_QUOTA_HELP,
  isHeldQuota,
  QUOTA_NAMES,
  quotaPassengerError,
  runningDaysLabel,
  todayIST,
  TATKAL_MAX_PASSENGERS,
  TRAIN_CLASS_NAMES,
  type ConcessionSettings,
  type PublicHeldQuota,
  type Quota,
  type TrainClass,
  type TrainSearchResult,
  type TrainStop,
} from "@shared";
import { sayDuration, say, sayDays, tr, useLang } from "@/i18n";

interface TrainDetails {
  id: string;
  number: string;
  name: string;
  type: string;
  featured?: boolean;
  runningDays: number[];
  classes: TrainClass[];
  stops: (TrainStop & { name: string; city: string })[];
  isDemo: boolean;
  journey: TrainSearchResult | null;
}

const MAX_PASSENGERS = 6;

export function TrainDetailsPage() {
  useLang();
  const { trainId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const date = params.get("date") ?? addDays(todayIST(), 1);
  const [cls, setCls] = useState<TrainClass | "">((params.get("class") as TrainClass) ?? "");
  const quota = quotaFromUrl(params.get("quota"));
  const setQuota = (q: Quota) => setParams((p) => { if (q === "GN") p.delete("quota"); else p.set("quota", q); return p; }, { replace: true });

  const { data, loading, error, refresh } = useAsync(() => publicApi<TrainDetails>("getTrainDetails", { trainId, from: from || undefined, to: to || undefined, date }), [trainId, from, to, date]);
  useLiveRefresh(refresh, 60_000, !loading && !error && !!data);
  useDocumentTitle(data ? `${data.number} ${data.name}` : tr("Train details"));

  const { data: config } = useAsync(() => publicApi<{ concessions?: ConcessionSettings }>("getConfig"), []);
  const concessions = concessionQuota(quota) ? CONCESSION_KINDS.filter((k) => (config?.concessions?.[k] ?? 0) > 0 && (k !== "DISABILITY" || quota === "HP")) : [];

  const existing = loadDraft("train");
  const resume = existing && existing.trainId === trainId && existing.date === date && existing.from === from ? existing : null;
  const [rows, setRows] = useState<PassengerRow[]>(resume?.passengers ?? [blankPassenger()]);
  const [contact, setContact] = useState(resume?.contact ?? { phone: "", email: user?.email ?? "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const masterList = useMasterList();

  useEffect(() => {
    if (user?.email && !contact.email) setContact((c) => ({ ...c, email: user.email! }));
  }, [user, contact.email]);

  const journey = data?.journey ?? null;
  useEffect(() => {
    if (journey && !cls) {
      const first = journey.classes.find((c) => { const v = quotaView(c, quota); return v && isBookableStatus(v.status); });
      if (first) setCls(first.classCode);
    }
  }, [journey, cls, quota]);

  const selectedClass = journey?.classes.find((c) => c.classCode === cls);
  const tatkalMax = selectedClass?.tatkal?.maxPassengers ?? TATKAL_MAX_PASSENGERS;
  const special = isHeldQuota(quota) ? selectedClass?.quotas?.[quota as PublicHeldQuota] : undefined;
  const maxPassengers = quota === "TQ" ? tatkalMax : (special?.maxPassengers ?? MAX_PASSENGERS);
  // Tatkal availability changes by the second when it opens: follow it live (Socket.IO) while on Tatkal.
  useTatkalLive(journey ? [{ mode: "train", id: trainId, date: journey.startDate }] : [], (e) => { if (e !== "booking:updated") void refresh(); }, (quota === "TQ" || quota === "PT") && !!journey);
  const view = selectedClass ? quotaView(selectedClass, quota) : null;
  const selected = selectedClass && view ? { classCode: selectedClass.classCode, ...view } : undefined;
  const chargeable = rows.filter((r) => Number(r.age) >= CHILD_FREE_AGE).length;
  const estimate = selected ? selected.farePaise * chargeable : 0;
  const tooMany = rows.length > maxPassengers;
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const bookable = !!selected && isBookableStatus(selected.status) && !tooMany;

  const segment = useMemo(() => {
    if (!data) return { a: -1, b: -1 };
    return { a: data.stops.findIndex((s) => s.code === from), b: data.stops.findIndex((s) => s.code === to) };
  }, [data, from, to]);

  const review = () => {
    if (!journey || !selected) return;
    const errs = validatePassengers(rows, contact);
    setErrors(errs);
    if (Object.keys(errs).length) {
      document.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
      return;
    }
    const wrong = quotaPassengerError(quota, rows.map((r) => ({ age: Number(r.age), gender: r.gender })), maxPassengers);
    setQuotaError(wrong);
    if (wrong) return;
    const draft: TrainDraft = {
      mode: "train",
      trainId,
      trainNumber: journey.number,
      trainName: journey.name,
      from: journey.from,
      to: journey.to,
      date,
      classCode: selected.classCode,
      quota,
      departure: journey.departure,
      arrival: journey.arrival,
      durationMin: journey.durationMin,
      farePerAdultPaise: selected.farePaise,
      availabilityLabel: `${availabilityText(selected, quota)}${quota === "GN" && selectedClass?.currentBooking ? ` · ${tr("Current booking")}` : ""}`,
      passengers: rows.map((r) => ({ ...r, age: Number(r.age) })),
      contact,
      berthRule: resume?.berthRule,
      waitlisted: quota === "GN" && (selected.status === "WAITLIST" || (selected.status === "RAC" && rows.length > 1)),
      alternateOk: resume?.alternateOk,
      idProof: resume?.idProof,
      idempotencyKey: resume?.idempotencyKey && resume.classCode === selected.classCode && (resume.quota ?? "GN") === quota ? resume.idempotencyKey : newIdempotencyKey(),
      isDemo: journey.isDemo,
    };
    saveDraft(draft);
    if (!user) navigate("/login", { state: { from: { pathname: "/checkout/train" }, reason: tr("Sign in to continue your booking.") } });
    else navigate("/checkout/train");
  };

  if (loading) return <Spinner label={tr("Loading train details")} className="py-24" />;
  if (error || !data)
    return (
      <div className="container-page py-10">
        <EmptyState icon={<Train className="size-6" />} title={tr("Train not found")} action={<Link to="/trains" className="text-sm font-semibold text-royal-700">{tr("Search trains")}</Link>}>{error}</EmptyState>
      </div>
    );

  return (
    <div className="container-page py-6">
      <button onClick={() => navigate(-1)} className="mb-4 inline-flex items-center gap-1 text-sm font-medium text-muted hover:text-ink"><ArrowLeft className="size-4" />{" "}{tr("Back to results")}</button>
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="min-w-0 space-y-6">
          <section className="card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold"><span className="mr-2 rounded bg-navy-50 px-2 py-0.5 text-sm text-navy-900">{data.number}</span>{data.name}{data.featured && <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-amber-400 to-orange-500 px-2 py-0.5 align-middle text-[11px] font-bold text-white shadow-sm">{tr("★ Featured")}</span>}</h1>
                <p className="mt-1 text-sm text-muted">{tr("{0} · Runs {1} · Classes {2}", data.type, sayDays(runningDaysLabel(data.runningDays)), data.classes.join(", "))}</p>
                <Link to={`/trains/${trainId}/running${journey ? `?date=${journey.startDate}` : ""}`} className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-royal-700 hover:underline"><Radio className="size-4" />{" "}{tr("Live running status")}</Link>
              </div>
              {data.isDemo && <DemoBadge label={tr("Demo train · simulated schedule")} />}
            </div>
            {journey ? (
              <div className="mt-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl bg-canvas p-4">
                <div><p className="text-2xl font-bold tabular-nums">{journey.departure}</p><p className="text-sm text-muted">{getStation(journey.from)?.name} ({journey.from})</p><p className="text-xs text-muted">{formatDateIST(date)}</p></div>
                <div className="text-center text-xs text-muted"><Clock className="mx-auto mb-1 size-4" />{tr("{0}{1}{2} km", sayDuration(journey.durationMin), <br />, journey.distanceKm)}</div>
                <div className="text-right"><p className="text-2xl font-bold tabular-nums">{journey.arrival}</p><p className="text-sm text-muted">{getStation(journey.to)?.name} ({journey.to})</p><p className="text-xs text-muted">{formatDateIST(new Date(journey.arrivalEpoch + 330 * 60000).toISOString().slice(0, 10))}</p></div>
              </div>
            ) : (
              <Alert kind="warning" className="mt-4">{tr("This train does not run between the selected stations on {0}. Choose another date or stations from the route below.", formatDateIST(date))}</Alert>
            )}
            <div className="mt-4 flex flex-wrap items-end gap-3">
              <div>
                <label htmlFor="jdate" className="label">{tr("Journey date")}</label>
                <input id="jdate" type="date" className="input h-10" min={todayIST()} max={addDays(todayIST(), 120)} value={date} onChange={(e) => e.target.value && setParams((p) => { p.set("date", e.target.value); return p; })} />
              </div>
            </div>
          </section>

          {journey && (
            <section className="card p-5" aria-labelledby="classes-h">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 id="classes-h" className="font-semibold">{tr("Choose a class")}</h2>
                <QuotaPicker value={quota} onChange={setQuota} />
              </div>
              <p className="mt-1 text-xs text-muted">{tr("Fare per adult passenger, including reservation charge, Smart Fare{0}. Smart Fare rises as the travel date gets closer and on longer and weekend journeys.{1}", quota === "TQ" ? tr(" and the ₹75 Tatkal charge") : quota === "PT" ? tr(" and the Premium Tatkal increase") : "", journey.isDemo ? tr(" Availability is simulated.") : "")}</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label={tr("Travel class")}>
                {journey.classes.map((c) => {
                  const v = quotaView(c, quota);
                  if (!v)
                    return (
                      <div key={c.classCode} className="rounded-xl border border-dashed border-line p-3 text-muted">
                        <span className="font-bold">{c.classCode}</span>
                        <p className="text-xs">{say(TRAIN_CLASS_NAMES[c.classCode])}</p>
                        <p className="mt-1 text-xs">{tr("No {0} quota in this class", QUOTA_NAMES[quota])}</p>
                      </div>
                    );
                  const disabled = !isBookableStatus(v.status);
                  return (
                    <button
                      key={c.classCode}
                      role="radio"
                      aria-checked={cls === c.classCode}
                      disabled={disabled}
                      onClick={() => setCls(c.classCode)}
                      className={clsx("rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60", cls === c.classCode ? "border-royal-600 bg-royal-50 ring-2 ring-royal-600/20" : "border-line hover:border-muted/40")}
                    >
                      <div className="flex items-baseline justify-between"><span className="font-bold">{c.classCode}</span><Money paise={v.farePaise} className="font-semibold" /></div>
                      <p className="text-xs text-muted">{say(TRAIN_CLASS_NAMES[c.classCode])}</p>
                      <p className={clsx("mt-1 text-xs font-semibold", availabilityColor(v.status))}>{availabilityText(v, quota)}</p>
                      <DemandHint c={c} status={v.status} count={v.count} quota={quota} />
                    </button>
                  );
                })}
              </div>
              {quota === "TQ" && selectedClass?.tatkal && (
                <>
                  <TatkalPanel
                    className="mt-4"
                    status={selectedClass.tatkal.tatkalStatus ?? "NOT_OPEN"}
                    opensAtEpoch={selectedClass.tatkal.opensAtEpoch}
                    closesAtEpoch={selectedClass.tatkal.closesAtEpoch}
                    free={selectedClass.tatkal.free}
                    total={selectedClass.tatkal.quota}
                    chargePaise={selectedClass.tatkal.tatkalChargePaise}
                    maxPassengers={tatkalMax}
                    onOpen={() => void refresh()}
                  />
                  <p className="mt-2 text-xs text-muted">
                    {tr("Berths are given out by the server in the order requests reach it. Pay within the Tatkal payment time shown at checkout, or the berths go to the next customer. Confirmed Tatkal tickets are not refundable; waitlisted Tatkal tickets are refunded as per the cancellation policy.")}
                  </p>
                </>
              )}
              {isHeldQuota(quota) && (
                <Alert kind="info" className="mt-4" title={tr("{0} quota", say(QUOTA_NAMES[quota]))}>
                  {tr("{0} At most {1} passengers per booking, confirmed berths only.", say(HELD_QUOTA_HELP[quota]), maxPassengers)}
                  {special?.premiumPct !== undefined && <>{tr("Right now the fare is {0} above the normal fare. If it rises before you book, we show you the new fare first.", <b>{special.premiumPct}%</b>)}</>}
                </Alert>
              )}
              {quota === "GN" && selectedClass?.chartPrepared && (
                <Alert kind="info" className="mt-4" title={selectedClass.currentBooking ? tr("Current booking") : tr("Chart prepared")}>
                  {selectedClass.currentBooking
                    ? <>{tr("The chart is prepared, so only berths still vacant are sold, as confirmed berths. Booking closes at {0}. Pay straight away: your payment must be confirmed before the train leaves.", <b>{formatDateTimeIST(selectedClass.currentBooking.closesAtEpoch)}</b>)}</>
                    : <>{tr("There is nothing left to book in this class after the chart.")}</>}{" "}
                  <Link className="font-semibold underline" to={`/vacant-berths?train=${trainId}&date=${journey?.startDate ?? date}&class=${selectedClass.classCode}`}>{tr("See vacant berths")}</Link>
                </Alert>
              )}
              {tooMany && <Alert kind="error" className="mt-4">{tr("{0} bookings allow at most {1} passengers. Remove a passenger to continue.", say(QUOTA_NAMES[quota]), maxPassengers)}</Alert>}
              {selected && (selected.status === "RAC" || selected.status === "WAITLIST") && (
                <Alert kind="warning" className="mt-4">{selected.status === "RAC" ? (
                    <>{tr("All berths in this class are booked, so you will get {0} (Reservation Against Cancellation): you can travel sharing a side-lower berth, and you move up to a full confirmed berth automatically as soon as someone cancels.", <b>{tr("RAC")}</b>)}</>
                  ) : (
                    <>{tr("All berths and RAC places are booked, so you will be {0}. You move up to RAC and then to a confirmed berth automatically as others cancel; we notify you at every step. If the ticket is still fully waitlisted when the chart is prepared 4 hours before departure, it is cancelled and refunded, minus ₹60 per passenger.", <b>{tr("waitlisted")}</b>)}</>
                  )}
                  {selected.status === "WAITLIST" && quota === "GN" && selectedClass?.chance && (
                    <span className="mt-2 block">
                      {tr("{0} of past passengers who booked near WL {1} {2} had a confirmed berth when the chart was prepared ({3} passengers). This is not a promise.", <b>{tr("About {0}%", selectedClass.chance.pct)}</b>, selected.count, selectedClass.chance.basis === "TRAIN" ? tr("in this class on this train") : tr("in {0} on Surya trains", selected.classCode), selectedClass.chance.sample)}
                    </span>
                  )}</Alert>
              )}
              {selectedClass && quota === "GN" && selectedClass.status !== "AVAILABLE" && (
                <OtherWays className="mt-4" from={journey.from} to={journey.to} date={date} trainId={trainId} classCode={selectedClass.classCode} passengers={rows.length} />
              )}
              {cls && journey.classes.some((c) => c.classCode === cls) && (
                <div className="mt-6 border-t border-line pt-4">
                  <AvailabilityCalendar trainId={trainId} from={journey.from} to={journey.to} classCode={cls} date={date} onPick={(d) => setParams((p) => { p.set("date", d); return p; })} />
                </div>
              )}
            </section>
          )}

          {journey && bookable && (
            <section className="card p-5" aria-labelledby="pax-h">
              <h2 id="pax-h" className="mb-4 font-semibold">{tr("Passenger details")}</h2>
              <PassengerForm rows={rows} onChange={setRows} contact={contact} onContactChange={setContact} errors={errors} mode="train" max={maxPassengers} cls={selected?.classCode} date={date} list={masterList} />
              {quotaError && <Alert kind="error" className="mt-4">{quotaError}</Alert>}
            </section>
          )}

          <section className="card p-5" aria-labelledby="route-h">
            <h2 id="route-h" className="flex items-center gap-2 font-semibold"><RouteIcon className="size-4 text-muted" />{" "}{tr("Route & stops")}</h2>
            <div className="mt-4 overflow-x-auto">
              <table className="table-base min-w-[34rem]">
                <thead><tr><th>#</th><th>{tr("Station")}</th><th>{tr("Arrives")}</th><th>{tr("Departs")}</th><th>{tr("Day")}</th><th className="text-right">{tr("Distance")}</th></tr></thead>
                <tbody>
                  {data.stops.map((s, i) => {
                    const inSeg = segment.a >= 0 && i >= segment.a && i <= segment.b;
                    return (
                      <tr key={s.code} className={clsx(inSeg && "bg-royal-50/50")}>
                        <td className="text-muted">{i + 1}</td>
                        <td>
                          <span className="font-medium">{s.name}</span> <span className="text-xs text-muted">({s.code})</span>
                          {(i === segment.a || i === segment.b) && <MapPin className="ml-1 inline size-3.5 text-royal-600" aria-label={i === segment.a ? tr("Boarding") : tr("Destination")} />}
                        </td>
                        <td className="tabular-nums">{s.arrival ?? tr("Starts")}</td>
                        <td className="tabular-nums">{s.departure ?? tr("Ends")}</td>
                        <td>{s.dayOffset + 1}</td>
                        <td className="text-right tabular-nums">{tr("{0} km", s.distanceKm)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <div className="card p-5">
            <h2 className="font-semibold">{tr("Fare summary")}</h2>
            {selected ? (
              <>
                <dl className="mt-3 space-y-2 text-sm">
                  <div className="flex justify-between"><dt className="text-muted">{tr("Class")}</dt><dd className="font-medium">{selected.classCode} · {say(TRAIN_CLASS_NAMES[selected.classCode])}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted">{tr("Quota")}</dt><dd className="font-medium">{say(QUOTA_NAMES[quota])}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted">{tr("Fare per adult")}</dt><dd><Money paise={selected.farePaise} /></dd></div>
                  {selectedClass?.smartFare && (
                    <div className="rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
                      {tr("{0} {1}. Book earlier for a lower fare.", <span className="font-semibold">{tr("Smart Fare +{0}% included:", selectedClass.smartFare.pct)}</span>, selectedClass.smartFare.reasons.map(say).join(", "))}
                    </div>
                  )}
                  <div className="flex justify-between"><dt className="text-muted">{tr("Chargeable passengers")}</dt><dd>{chargeable}</dd></div>
                  <div className="flex justify-between border-t border-line pt-2 text-base font-semibold"><dt>{tr("Estimated base fare")}</dt><dd><Money paise={estimate} /></dd></div>
                </dl>
                <p className="mt-2 text-xs text-muted">{tr("Convenience fee, taxes and any discount are calculated securely at checkout.")}</p>
                {concessions.length > 0 && <p className="mt-2 rounded-md bg-green-50 px-2 py-1.5 text-xs text-green-900">{tr("Taken off at checkout for passengers who qualify: {0}. Carry proof of age or eligibility.", concessions.map((k) => `${CONCESSION_NAMES[k]} ${config!.concessions![k]}%`).join(", "))}</p>}
              </>
            ) : (
              <p className="mt-2 text-sm text-muted">{tr("Select a class to see fares.")}</p>
            )}
            <Button block size="lg" className="mt-4" disabled={!bookable} onClick={review} icon={<ArrowRight className="size-4" />}>{tr("Review booking")}</Button>
            {!user && <p className="mt-2 text-center text-xs text-muted">{tr("You'll be asked to sign in first. {0}", <Link to="/login" state={{ from: location }} className="font-semibold text-royal-700">{tr("Sign in")}</Link>)}</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}
