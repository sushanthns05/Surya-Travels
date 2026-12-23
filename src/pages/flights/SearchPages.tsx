import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { BadgeCheck, Clock, Filter, Globe2, Plane, Radar, SearchX } from "lucide-react";
import { Alert, Button, EmptyState, Modal, Skeleton } from "@/components/common/ui";
import { NotConfigured, useFlightConfig, AirlineLogo } from "@/components/flights/bits";
import { cabinName, FlightSearchForm } from "@/components/flights/FlightSearchForm";
import { bagText, changeText, freeCancelText, localDay, localTime, OfferCard, OfferPrice, refundText, stopsText } from "@/components/flights/OfferCard";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { errorMessage } from "@/services/api";
import { getOffer, knownAirport, loadAirports, paramsToSearch, recentSearches, rememberSearch, searchFlights, searchToParams, type SearchAnswer } from "@/services/flights";
import { addDays, formatINR, todayIST } from "@shared";
import { DAY_PARTS, FLIGHT_SORTS, filterOffers, flightSearchSchema, maxStops, NO_FLIGHT_FILTERS, offerAmount, sortOffers, type DayPart, type FlightFilters, type FlightOffer, type FlightSearch, type FlightSort, type OtherDates } from "@shared/flights";
import { mark, say, sayDuration, tr, useLang } from "@/i18n";

/** Places to start from, not flights open for booking: choosing one only fills in the search. */
const POPULAR = ["DEL", "BOM", "GOI", "DXB", "SIN", "BKK", "LHR", "KUL"];
/** Where the airport's own town is not the name people know. */
const KNOWN_AS: Record<string, string> = { GOI: "Goa", KUL: "Kuala Lumpur" };

export function FlightsHomePage() {
  useLang();
  useDocumentTitle(tr("Flights"));
  const navigate = useNavigate();
  const config = useFlightConfig();
  const [recent] = useState(recentSearches);
  const [start, setStart] = useState<{ key: number; q?: FlightSearch }>({ key: 0 });
  const [, ready] = useState(0);
  useEffect(() => { void loadAirports([...POPULAR, ...recent.flatMap((r) => r.slices.flatMap((s) => [s.from, s.to]))]).then(() => ready(1)).catch(() => undefined); }, [recent]);
  const go = (q: FlightSearch) => navigate(`/flights/search?${searchToParams(q)}`);
  const c = config.data;
  return (
    <>
      <section className="relative bg-navy-900">
        <div className="absolute inset-x-0 bottom-0 h-24 bg-canvas" aria-hidden />
        <div className="container-page relative pb-6 pt-10">
          <p className="mb-1 font-semibold text-sun-500">{tr("Surya Flights")}</p>
          <h1 className="text-3xl font-bold text-white sm:text-4xl">{tr("Flights across India and the world")}</h1>
          <p className="mb-6 mt-2 max-w-2xl text-white/80">{tr("Real fares from the airlines. Your seat is confirmed only when the airline confirms it.")}</p>
          <FlightSearchForm key={start.key} initial={start.q} onSearch={go} />
        </div>
      </section>
      <div className="container-page space-y-8 py-8">
        {c && !c.booking.ready && <NotConfigured title={tr("No flights are open for booking yet")}>{tr("Surya Airlines flies from 25 December 2026. Its flights appear here as soon as they open for booking. Airport information below works today.")}</NotConfigured>}
        {c?.booking.ready && c.booking.reason && <Alert kind="info">{c.booking.reason}</Alert>}
        {recent.length > 0 && (
          <section aria-labelledby="recent">
            <h2 id="recent" className="mb-3 text-lg font-bold">{tr("Recent searches")}</h2>
            <div className="flex flex-wrap gap-2">
              {recent.map((q, i) => {
                const past = q.slices[0]!.date < todayIST();
                return <button key={i} onClick={() => (past ? setStart((s) => ({ key: s.key + 1, q: { ...q, slices: q.slices.map((s, n) => ({ ...s, date: addDays(todayIST(), 7 + n * 7) })) } })) : go(q))} className="card px-4 py-3 text-left text-sm hover:border-royal-600"><b>{q.slices.map((s) => `${s.from} → ${s.to}`).join(", ")}</b><span className="block text-xs text-muted">{past ? tr("Choose new dates") : localDay(q.slices[0]!.date)}</span></button>;
              })}
            </div>
          </section>
        )}
        <section aria-labelledby="popular">
          <h2 id="popular" className="mb-3 text-lg font-bold">{tr("Popular destinations")}</h2>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {POPULAR.map((code) => {
              const a = knownAirport(code);
              return <button key={code} onClick={() => { setStart((s) => ({ key: s.key + 1, q: { slices: [{ from: s.q?.slices[0]?.from ?? "", to: code, date: addDays(todayIST(), 7) }], adults: 1, childAges: [], infants: 0, cabin: "economy" } })); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="card flex items-center justify-between p-4 text-left hover:border-royal-600"><span><span className="block font-semibold">{KNOWN_AS[code] ?? a?.city ?? code}</span><span className="block text-xs text-muted">{a?.country ?? ""}</span></span><span className="rounded bg-navy-50 px-1.5 py-0.5 text-xs font-bold text-navy-900">{code}</span></button>;
            })}
          </div>
        </section>
        <section className="grid gap-4 md:grid-cols-3">
          {([["/flights/live", Radar, tr("Live Flight Tracker"), tr("See where a flight is, from reports sent by the aircraft.")], ["/flights/status", Clock, tr("Flight Status"), tr("Departure and arrival times, delays, terminals and gates.")], ["/flights/international", Globe2, tr("International Travel"), tr("Passport, visa and baggage checks, with links to official sources.")]] as const).map(([to, Icon, title, text]) => (
            <Link key={to} to={to} className="card flex gap-3 p-5 hover:border-royal-600"><Icon className="size-6 shrink-0 text-royal-600" aria-hidden /><span><span className="block font-semibold">{title}</span><span className="mt-1 block text-sm text-muted">{text}</span></span></Link>
          ))}
        </section>
      </div>
    </>
  );
}

/** The same search with one journey on another date. Later journeys move along only if they would now come first. */
function onDate(q: FlightSearch, slice: number, date: string): FlightSearch {
  const days = Math.round((Date.parse(date) - Date.parse(q.slices[slice]!.date)) / 86_400_000);
  const clash = q.slices.some((s, i) => i > slice && s.date < date);
  return { ...q, slices: q.slices.map((s, i) => (i === slice ? { ...s, date } : i > slice && clash ? { ...s, date: addDays(s.date, days) } : s)) };
}
function NearestDates({ query, other, onChoose, onChange }: { query: FlightSearch; other: OtherDates[]; onChoose: (q: FlightSearch) => void; onChange: () => void }) {
  return (
    <div className="space-y-4">
      {other.map(({ slice, dates }) => {
        const s = query.slices[slice]!;
        return (
          <section key={slice} className="card px-4 py-8 text-center sm:px-6">
            <h2 className="text-base font-semibold">{tr("No flights with seats on {0}", localDay(s.date))}</h2>
            <p className="mt-1 text-sm text-muted">{tr("{0} has seats on these dates:", `${knownAirport(s.from)?.city ?? s.from} → ${knownAirport(s.to)?.city ?? s.to}`)}</p>
            <div className="mx-auto mt-5 grid max-w-2xl grid-cols-2 gap-3 sm:grid-cols-3">
              {dates.map((d) => (
                <button key={d.date} onClick={() => onChoose(onDate(query, slice, d.date))} className="rounded-lg border border-line px-3 py-3 hover:border-royal-600 hover:bg-royal-50">
                  <span className="block font-semibold">{localDay(d.date)}</span>
                  <span className="block text-xs text-muted">{tr("from {0}", formatINR(d.fromPaise))}</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
      <div className="text-center"><Button variant="outline" onClick={onChange}>{tr("Change search")}</Button></div>
    </div>
  );
}

const SORT: Record<FlightSort, string> = { best: mark("Best"), cheapest: mark("Cheapest"), fastest: mark("Fastest"), departure: mark("Earliest departure"), arrival: mark("Earliest arrival") };
const PART: Record<DayPart, string> = { early: mark("Before 6 am"), morning: mark("6 am to noon"), afternoon: mark("Noon to 6 pm"), evening: mark("After 6 pm") };

export function FlightResultsPage() {
  useLang();
  useDocumentTitle(tr("Flight results"));
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const config = useFlightConfig();
  const text = params.toString();
  const query = useMemo(() => flightSearchSchema.safeParse(paramsToSearch(new URLSearchParams(text))), [text]);
  const [state, setState] = useState<{ answer?: SearchAnswer; error?: string; loading: boolean }>({ loading: true });
  const [filters, setFilters] = useState<FlightFilters>(NO_FLIGHT_FILTERS);
  const [sort, setSort] = useState<FlightSort>("best");
  const [compare, setCompare] = useState<string[]>([]);
  const [showCompare, setShowCompare] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [limit, setLimit] = useState(20);
  const ready = config.data?.booking.ready;

  const run = useCallback(() => {
    if (!query.success || !ready) return;
    let on = true;
    setState({ loading: true });
    setFilters(NO_FLIGHT_FILTERS);
    setCompare([]);
    setProblem(null);
    setEditing(false);
    searchFlights(query.data).then((answer) => { if (on) { setState({ answer, loading: false }); rememberSearch(query.data); } }).catch((e) => on && setState({ error: errorMessage(e), loading: false }));
    return () => { on = false; };
  }, [query, ready]);
  useEffect(() => run(), [run]);
  // Opened from a link or after a refresh, the city names are not known yet.
  const [, named] = useState(0);
  useEffect(() => { if (query.success) void loadAirports(query.data.slices.flatMap((s) => [s.from, s.to])).then(() => named((n) => n + 1)).catch(() => undefined); }, [query]);

  const offers = useMemo(() => state.answer?.offers ?? [], [state.answer]);
  const shown = useMemo(() => sortOffers(filterOffers(offers, filters), sort), [offers, filters, sort]);
  const select = async (o: FlightOffer) => {
    setChoosing(o.id);
    setProblem(null);
    try {
      // Prices move, so the airline is asked again before anything is filled in.
      const now = await getOffer(o.id);
      if (offerAmount(now.offer) !== offerAmount(o)) setProblem(tr("The airline has changed this price to {0}. Select it again to go on.", now.offer.inr ? formatINR(now.offer.inr.totalPaise) : `${now.offer.total.currency} ${now.offer.total.amount}`));
      else return navigate(`/flights/book/${o.id}`);
      setState((s) => ({ ...s, answer: { ...s.answer!, offers: s.answer!.offers.map((x) => (x.id === o.id ? now.offer : x)) } }));
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setChoosing(null);
    }
  };
  if (!query.success) return <div className="container-page py-8"><FlightSearchForm onSearch={(q) => navigate(`/flights/search?${searchToParams(q)}`)} /></div>;
  const q = query.data;
  const filterPanel = <FlightFilterPanel offers={offers} value={filters} onChange={(f) => { setFilters(f); setLimit(20); }} />;
  return (
    <div className="container-page py-6">
      <div className="mb-5">
        {editing ? <FlightSearchForm key={text} initial={q} busy={state.loading} onSearch={(n) => { const next = searchToParams(n).toString(); if (next === text) run(); else navigate(`/flights/search?${next}`); }} /> : (
          <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
            <div><h1 className="text-lg font-bold">{q.slices.map((s) => `${knownAirport(s.from)?.city ?? s.from} → ${knownAirport(s.to)?.city ?? s.to}`).join(" · ")}</h1><p className="text-sm text-muted">{q.slices.map((s) => localDay(s.date)).join(" · ")} · {tr("Travellers: {0}", q.adults + q.childAges.length + q.infants)} · {cabinName(q.cabin)}</p></div>
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>{tr("Change search")}</Button>
          </div>
        )}
      </div>
      {config.error ? <Alert kind="error">{config.error}</Alert> : config.data && !ready ? (
        <NotConfigured title={tr("No flights are open for booking yet")}>{tr("Surya Airlines flies from 25 December 2026. Its flights appear here as soon as they open for booking. Airport information below works today.")}</NotConfigured>
      ) : state.loading ? (
        <div className="space-y-3" role="status" aria-label={tr("Asking the airlines")}><p className="text-sm text-muted">{tr("Asking the airlines. This can take up to 20 seconds.")}</p>{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-36" />)}</div>
      ) : state.error ? (
        <EmptyState icon={<SearchX className="size-6" />} title={tr("We could not get fares")} action={<Button onClick={() => run()}>{tr("Try again")}</Button>}>{say(state.error)}</EmptyState>
      ) : !offers.length && state.answer?.otherDates?.length ? (
        <NearestDates query={q} other={state.answer.otherDates} onChoose={(n) => navigate(`/flights/search?${searchToParams(n)}`)} onChange={() => setEditing(true)} />
      ) : !offers.length ? (
        <EmptyState icon={<Plane className="size-6" />} title={tr("No flights found")} action={<Button variant="outline" onClick={() => setEditing(true)}>{tr("Change search")}</Button>}>{tr("The airlines we can sell have no seats for this search. Try other dates or a nearby airport.")}</EmptyState>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
          <aside className="card hidden h-fit p-4 lg:block">{filterPanel}</aside>
          <div className="min-w-0 space-y-3">
            {state.answer!.testMode && <Alert kind="warning" title="Airline test system">These are practice results that only staff can see. They are not real flights.</Alert>}
            {state.answer!.onlySurya && <Alert kind="info">{tr("These are Surya Airlines flights only. Other airlines are not connected right now.")}</Alert>}
            {problem && <Alert kind="warning">{say(problem)}</Alert>}
            <div className="flex flex-wrap items-center gap-2">
              <p className="mr-auto text-sm text-muted" role="status">{tr("{0} of {1} flights", shown.length, offers.length)}</p>
              <Button variant="outline" size="sm" className="lg:hidden" icon={<Filter className="size-4" />} onClick={() => setShowFilters(true)}>{tr("Filters")}</Button>
              <label className="flex items-center gap-2 text-sm">{tr("Sort by")}<select className="input w-auto py-2" value={sort} onChange={(e) => setSort(e.target.value as FlightSort)}>{FLIGHT_SORTS.map((s) => <option key={s} value={s}>{say(SORT[s])}</option>)}</select></label>
            </div>
            {!shown.length && <EmptyState title={tr("No flights match your filters")} action={<Button variant="outline" onClick={() => setFilters(NO_FLIGHT_FILTERS)}>{tr("Clear filters")}</Button>} />}
            {shown.slice(0, limit).map((o) => <OfferCard key={o.id} offer={o} busy={choosing === o.id} onSelect={() => void select(o)} compared={compare.includes(o.id)} onCompare={() => setCompare((c) => (c.includes(o.id) ? c.filter((x) => x !== o.id) : c.length < 3 ? [...c, o.id] : c))} />)}
            {shown.length > limit && <Button variant="outline" block onClick={() => setLimit((n) => n + 20)}>{tr("Show more flights")}</Button>}
          </div>
        </div>
      )}
      {compare.length > 0 && !showCompare && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white p-3 shadow-[var(--shadow-raised)]"><div className="container-page flex items-center justify-between gap-3"><p className="text-sm font-medium">{tr("{0} of 3 chosen to compare", compare.length)}</p><div className="flex gap-2"><Button variant="ghost" size="sm" onClick={() => setCompare([])}>{tr("Clear")}</Button><Button size="sm" disabled={compare.length < 2} onClick={() => setShowCompare(true)}>{tr("Compare")}</Button></div></div></div>
      )}
      <Modal open={showFilters} onClose={() => setShowFilters(false)} title={tr("Filters")} footer={<Button onClick={() => setShowFilters(false)}>{tr("Show {0} flights", shown.length)}</Button>}>{filterPanel}</Modal>
      <Modal open={showCompare} onClose={() => setShowCompare(false)} title={tr("Compare flights")} size="xl"><CompareTable offers={compare.map((id) => offers.find((o) => o.id === id)).filter((o): o is FlightOffer => !!o)} onSelect={(o) => { setShowCompare(false); void select(o); }} /></Modal>
    </div>
  );
}

function CompareTable({ offers, onSelect }: { offers: FlightOffer[]; onSelect: (o: FlightOffer) => void }) {
  const seg = (o: FlightOffer) => o.slices.flatMap((s) => s.segments);
  const rows: [string, (o: FlightOffer) => React.ReactNode][] = [
    [tr("Price"), (o) => <OfferPrice offer={o} className="font-bold" />],
    [tr("Times"), (o) => o.slices.map((s) => <p key={s.id}>{s.from.iata} {localTime(s.segments[0]!.departLocal)} → {s.to.iata} {localTime(s.segments[s.segments.length - 1]!.arriveLocal)}</p>)],
    [tr("Duration"), (o) => o.slices.map((s) => <p key={s.id}>{sayDuration(s.durationMin)}</p>)],
    [tr("Stops"), (o) => stopsText(maxStops(o))],
    [tr("Aircraft"), (o) => [...new Set(seg(o).map((g) => g.aircraft).filter(Boolean))].join(", ") || "—"],
    [tr("Cabin"), (o) => [...new Set(seg(o).map((g) => cabinName(g.cabin)))].join(", ")],
    [tr("Checked bags"), (o) => bagText(seg(o)[0]!.checkedBags)],
    [tr("Cabin bags"), (o) => bagText(seg(o)[0]!.cabinBags)],
    [tr("Fare type"), (o) => [...new Set(o.slices.map((s) => s.fareBrand).filter(Boolean))].join(", ") || "—"],
    [tr("Refund"), (o) => <>{refundText(o)}{freeCancelText(o) && <span className="block text-xs">{freeCancelText(o)}</span>}</>],
    [tr("Changes"), changeText],
  ];
  return (
    <div className="overflow-x-auto">
      <table className="table-base min-w-[36rem]">
        <thead><tr><th scope="col"><span className="sr-only">{tr("Flight details")}</span></th>{offers.map((o) => <th key={o.id} scope="col"><span className="flex items-center gap-2 normal-case"><AirlineLogo carrier={o.owner} size="size-7" /><span className="text-sm text-ink">{o.owner.name}</span></span></th>)}</tr></thead>
        <tbody>
          {rows.map(([label, cell]) => <tr key={label}><th scope="row">{label}</th>{offers.map((o) => <td key={o.id}>{cell(o)}</td>)}</tr>)}
          <tr><th scope="row"><span className="sr-only">{tr("Select")}</span></th>{offers.map((o) => <td key={o.id}><Button size="sm" onClick={() => onSelect(o)}>{tr("Select")}</Button></td>)}</tr>
        </tbody>
      </table>
    </div>
  );
}

function FlightFilterPanel({ offers, value: f, onChange }: { offers: FlightOffer[]; value: FlightFilters; onChange: (f: FlightFilters) => void }) {
  // Only what is really in these results can be chosen.
  const airlines = useMemo(() => {
    const m = new Map<string, { name: string; count: number }>();
    for (const o of offers) for (const [code, name] of new Map(o.slices.flatMap((s) => s.segments.map((g) => [g.marketing.iata ?? "", g.marketing.name] as const)))) if (code) m.set(code, { name, count: (m.get(code)?.count ?? 0) + 1 });
    return [...m.entries()].sort((a, b) => b[1].count - a[1].count);
  }, [offers]);
  const prices = offers.map(offerAmount);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  const longest = Math.max(...offers.flatMap((o) => o.slices.map((s) => s.durationMin)));
  const shortest = Math.min(...offers.map((o) => Math.max(...o.slices.map((s) => s.durationMin))));
  const cabins = [...new Set(offers.flatMap((o) => o.slices.flatMap((s) => s.segments.map((g) => g.cabin))))].filter((c): c is string => !!c);
  const flip = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter((x) => x !== v) : [...l, v]);
  const check = (key: string, on: boolean, toggle: () => void, label: React.ReactNode) => <label key={key} className="flex items-center gap-2 py-1 text-sm"><input type="checkbox" checked={on} onChange={toggle} className="size-4 accent-royal-600" />{label}</label>;
  const money = (n: number) => (offers[0]!.inr ? formatINR(n) : `${offers[0]!.total.currency} ${(n / 100).toFixed(0)}`);
  const group = (title: string, body: React.ReactNode) => <fieldset className="border-t border-line py-3 first:border-0 first:pt-0"><legend className="float-left mb-1 w-full text-sm font-semibold">{title}</legend><div className="clear-both">{body}</div></fieldset>;
  return (
    <div>
      {group(tr("Stops"), [0, 1, 2].filter((n) => offers.some((o) => Math.min(2, maxStops(o)) === n)).map((n) => check(String(n), f.stops.includes(n), () => onChange({ ...f, stops: flip(f.stops, n) }), n === 2 ? tr("2 or more stops") : stopsText(n))))}
      {group(tr("Airlines"), airlines.map(([code, a]) => check(code, f.airlines.includes(code), () => onChange({ ...f, airlines: flip(f.airlines, code) }), <span className="flex min-w-0 flex-1 justify-between gap-2"><span className="truncate">{a.name}</span><span className="text-muted">{a.count}</span></span>)))}
      {high > low && group(tr("Price up to {0}", money(f.maxPrice ?? high)) as string, <input type="range" aria-label={tr("Highest price")} className="w-full accent-royal-600" min={low} max={high} step={Math.max(1, Math.round((high - low) / 50))} value={f.maxPrice ?? high} onChange={(e) => onChange({ ...f, maxPrice: Number(e.target.value) >= high ? null : Number(e.target.value) })} />)}
      {longest > shortest && group(tr("Each way up to {0}", sayDuration(f.maxDurationMin ?? longest)) as string, <input type="range" aria-label={tr("Longest journey")} className="w-full accent-royal-600" min={shortest} max={longest} step={15} value={f.maxDurationMin ?? longest} onChange={(e) => onChange({ ...f, maxDurationMin: Number(e.target.value) >= longest - 14 ? null : Number(e.target.value) })} />)}
      {group(tr("Departure time"), DAY_PARTS.map((p) => check(p.key, f.depart.includes(p.key), () => onChange({ ...f, depart: flip(f.depart, p.key) }), say(PART[p.key]))))}
      {group(tr("Arrival time"), DAY_PARTS.map((p) => check(p.key, f.arrive.includes(p.key), () => onChange({ ...f, arrive: flip(f.arrive, p.key) }), say(PART[p.key]))))}
      {cabins.length > 1 && group(tr("Cabin"), cabins.map((c) => check(c, f.cabins.includes(c), () => onChange({ ...f, cabins: flip(f.cabins, c) }), cabinName(c))))}
      {offers.some((o) => o.refund.allowed) && group(tr("Fare rules"), check("refund", f.refundableOnly, () => onChange({ ...f, refundableOnly: !f.refundableOnly }), <span className="inline-flex items-center gap-1"><BadgeCheck className="size-4 text-green-700" aria-hidden />{tr("Refundable only")}</span>))}
      <Button variant="ghost" size="sm" block onClick={() => onChange(NO_FLIGHT_FILTERS)}>{tr("Clear filters")}</Button>
    </div>
  );
}
