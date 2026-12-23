import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeft, Play, Radar, Search, Square } from "lucide-react";
import { clsx } from "clsx";
import { Alert, Badge, Button, EmptyState, Skeleton, Spinner, Tabs } from "@/components/common/ui";
import { agoText, airportTime, FlightStateBadge, FreshnessBadge, NotConfigured, SourceLine, useFlightConfig, useServerNow } from "@/components/flights/bits";
import { AirportPicker } from "@/components/flights/AirportPicker";
import { useAsync, useLiveRefresh } from "@/hooks/useAsync";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import * as api from "@/services/flights";
import { freshness, parseFlightNumber, type AirlineRef, type FlightTimes, type TrackedAirport, type TrackedFlight } from "@shared/flights";
import { SURYA_AIRLINE } from "@shared/suryaFlights";
import { say, tr, useLang } from "@/i18n";

const FlightMap = lazy(() => import("@/components/flights/FlightMap"));
const FlightScene = lazy(() => import("@/components/flights/three/FlightScene"));
const isSurya = (f: TrackedFlight) => f.airline.iata === SURYA_AIRLINE.iata;
/** Said wherever only Surya's own flights are known, so that nobody takes the list for all flights. */
const onlySuryaText = () => tr("Only Surya Airlines flights are shown. Other airlines' flights are not connected yet.");
const POLL_MS = 60_000;
const best = (t: FlightTimes) => t.actual ?? t.estimated ?? t.scheduled;
const delayText = (min: number | null) => (min === null ? null : min >= 5 ? tr("{0} min late", min) : min <= -5 ? tr("{0} min early", -min) : tr("On time"));
const place = (a: TrackedAirport) => a.city ?? a.name ?? a.iata ?? a.icao ?? "—";
const code = (a: TrackedAirport) => a.iata ?? a.icao ?? "—";
function Delay({ min }: { min: number | null }) {
  const t = delayText(min);
  return t ? <Badge tone={min! >= 5 ? "amber" : "green"}>{t}</Badge> : null;
}
const TRACKING_OFF = () => tr("Live flight data is not connected yet");
const TRACKING_OFF_TEXT = () => tr("The flight tracking provider is not configured, so we cannot show positions, delays or boards. We never show made-up flights instead.");

function AirlinePicker({ value, onChange }: { value: AirlineRef | null; onChange: (a: AirlineRef | null) => void }) {
  const [text, setText] = useState(value?.name ?? "");
  const [list, setList] = useState<AirlineRef[]>([]);
  useEffect(() => {
    if (text.trim().length < 2 || text === value?.name) return setList([]);
    let on = true;
    const t = window.setTimeout(() => void api.listAirlines(text).then((r) => on && setList(r.airlines.slice(0, 8))).catch(() => undefined), 200);
    return () => { on = false; window.clearTimeout(t); };
  }, [text, value]);
  return (
    <div className="relative">
      <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted" htmlFor="airline">{tr("Airline")}</label>
      <input id="airline" className="input h-12" autoComplete="off" placeholder={tr("Airline name or code")} value={text} onChange={(e) => { setText(e.target.value); if (value) onChange(null); }} />
      {list.length > 0 && <ul className="absolute z-30 mt-1 w-full rounded-xl border border-line bg-white py-1 shadow-[var(--shadow-raised)]">{list.map((a) => <li key={a.iata}><button type="button" className="flex w-full justify-between px-3 py-2 text-left text-sm hover:bg-royal-50" onClick={() => { onChange(a); setText(a.name); setList([]); }}>{a.name}<b>{a.iata}</b></button></li>)}</ul>}
    </div>
  );
}

function FlightRows({ flights, side }: { flights: TrackedFlight[]; side?: "departures" | "arrivals" }) {
  return (
    <ul className="divide-y divide-line">
      {flights.map((f) => {
        const showDep = side !== "arrivals";
        const showArr = side !== "departures";
        const times = (label: string, a: TrackedAirport, t: FlightTimes) => <span><span className="block text-xs text-muted">{label}</span><b className="tabular-nums">{airportTime(best(t), a.timeZone)}</b>{t.scheduled && best(t) !== t.scheduled && <s className="ml-1.5 text-xs text-muted">{airportTime(t.scheduled, a.timeZone)}</s>}</span>;
        const at = side === "arrivals" ? f.destination : f.origin;
        return (
          <li key={f.id}>
            <Link to={`/flights/live/${encodeURIComponent(f.id)}`} className="grid gap-x-4 gap-y-2 p-4 text-sm hover:bg-canvas sm:grid-cols-[9rem_1fr_auto_auto] sm:items-center">
              <span><b className="block text-base">{f.flightNumber}</b><span className="text-xs text-muted">{f.airline.name}</span></span>
              <span>{side === "departures" ? tr("To {0}", `${place(f.destination)} (${code(f.destination)})`) : side === "arrivals" ? tr("From {0}", `${place(f.origin)} (${code(f.origin)})`) : `${place(f.origin)} (${code(f.origin)}) → ${place(f.destination)} (${code(f.destination)})`}
                <span className="mt-0.5 block text-xs text-muted">{[at.terminal && tr("Terminal {0}", at.terminal), at.gate && tr("Gate {0}", at.gate), side === "arrivals" && f.baggageClaim && tr("Baggage belt {0}", f.baggageClaim)].filter(Boolean).join(" · ")}</span></span>
              <span className="flex gap-5">{showDep && times(tr("Departs"), f.origin, best(f.gateOut) ? f.gateOut : f.takeOff)}{showArr && times(tr("Arrives"), f.destination, best(f.gateIn) ? f.gateIn : f.landing)}</span>
              <span className="flex flex-wrap gap-1.5 sm:justify-end"><FlightStateBadge state={f.state} />{f.state !== "CANCELLED" && <Delay min={side === "arrivals" ? f.arrivalDelayMin : f.departureDelayMin} />}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

type By = "flight" | "airport" | "route" | "airline";
export function FlightStatusPage() {
  useLang();
  useDocumentTitle(tr("Flight Status"));
  const [params, setParams] = useSearchParams();
  const config = useFlightConfig();
  const by = (["airport", "route", "airline"].find((k) => params.has(k)) ?? "flight") as By;
  const [tab, setTab] = useState<By>(by);
  const [flight, setFlight] = useState(params.get("flight") ?? "");
  const [airport, setAirport] = useState(params.get("airport") ?? "");
  const [route, setRoute] = useState(() => { const [from = "", to = ""] = (params.get("route") ?? "").split("-"); return { from, to }; });
  const [airline, setAirline] = useState<AirlineRef | null>(null);
  const [error, setError] = useState<string | null>(null);
  const kind = params.get("kind") === "arrivals" ? "arrivals" : "departures";
  const asked = params.toString();
  const ready = !!config.data?.tracking.ready;
  const load = useCallback(async () => {
    const p = new URLSearchParams(asked);
    if (!ready || !asked) return null;
    const a = p.get("airport");
    if (a) return { ...(await api.getBoard(a, p.get("kind") === "arrivals" ? "arrivals" : "departures")), side: p.get("kind") === "arrivals" ? ("arrivals" as const) : ("departures" as const) };
    if (p.get("route")) { const [f = "", t = ""] = p.get("route")!.split("-"); return { ...(await api.onRoute(f, t)), side: undefined }; }
    if (p.get("airline")) return { ...(await api.inAir({ airline: p.get("airline")! })), side: undefined };
    return p.get("flight") ? { ...(await api.trackByNumber(p.get("flight")!)), side: undefined } : null;
  }, [asked, ready]);
  const r = useAsync(load, [load]);
  useLiveRefresh(r.refresh, POLL_MS, ready && !!asked);
  const now = useServerNow(r.data?.now);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (tab === "flight") return parseFlightNumber(flight) ? setParams({ flight: flight.toUpperCase().replace(/\s/g, "") }) : setError("Enter a flight number such as AI101 or 6E123");
    if (tab === "airport") return airport ? setParams({ airport, kind }) : setError("Choose an airport from the list");
    if (tab === "route") return route.from && route.to && route.from !== route.to ? setParams({ route: `${route.from}-${route.to}` }) : setError("Choose an airport from the list");
    return airline ? setParams({ airline: airline.iata }) : setError("Choose an airline from the list");
  };
  return (
    <div className="container-page py-6">
      <h1 className="text-2xl font-bold">{tr("Flight Status")}</h1>
      <form onSubmit={submit} noValidate className="card my-5 overflow-visible p-4">
        <Tabs value={tab} onChange={(t) => { setTab(t); setError(null); }} tabs={[{ value: "flight", label: tr("Flight number") }, { value: "airport", label: tr("Airport") }, { value: "route", label: tr("Route") }, { value: "airline", label: tr("Airline") }]} className="mb-4" />
        <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
          {tab === "flight" ? <div><label htmlFor="flight-no" className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted">{tr("Flight number")}</label><input id="flight-no" className="input h-12 uppercase placeholder:normal-case" value={flight} onChange={(e) => setFlight(e.target.value)} placeholder={tr("For example AI101 or 6E123")} autoComplete="off" /></div>
            : tab === "airport" ? <AirportPicker label={tr("Airport")} value={airport} onChange={setAirport} />
            : tab === "route" ? <div className="grid gap-3 sm:grid-cols-2"><AirportPicker label={tr("From")} value={route.from} onChange={(from) => setRoute((x) => ({ ...x, from }))} /><AirportPicker label={tr("To")} value={route.to} onChange={(to) => setRoute((x) => ({ ...x, to }))} /></div>
            : <AirlinePicker value={airline} onChange={setAirline} />}
          <Button type="submit" size="lg" icon={<Search className="size-4" />}>{tr("Check status")}</Button>
        </div>
        {error && <p className="mt-2 text-sm text-red-600" role="alert">{say(error)}</p>}
      </form>
      {config.data && !ready ? <NotConfigured config={config.data} feature="tracking" title={TRACKING_OFF()}>{TRACKING_OFF_TEXT()}</NotConfigured>
        : r.loading && asked ? <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-20" />)}</div>
        : r.error ? <Alert kind="error">{say(r.error)}</Alert>
        : r.data && (
          <section className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
              {params.has("airport") ? <Tabs value={kind} onChange={(k) => setParams({ airport: params.get("airport")!, kind: k })} tabs={[{ value: "departures", label: tr("Departures") }, { value: "arrivals", label: tr("Arrivals") }]} /> : <h2 className="font-semibold">{params.has("airline") ? tr("In the air now") : tr("Flights found")}</h2>}
              <SourceLine {...r.data} now={now} />
            </div>
            {r.data.onlySurya && <p className="border-b border-line bg-royal-50 px-4 py-2 text-xs">{onlySuryaText()}</p>}
            {r.data.flights.length ? <FlightRows flights={r.data.flights} side={r.data.side} /> : <p className="p-8 text-center text-sm text-muted">{tr("The provider has no flights for this search.")}</p>}
            <p className="border-t border-line p-3 text-xs text-muted">{tr("Times are local to each airport. Always check the airport's screens.")}</p>
          </section>
        )}
    </div>
  );
}

export function LiveTrackerPage() {
  useLang();
  useDocumentTitle(tr("Live Flight Tracker"));
  const config = useFlightConfig();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<"flight" | "airline" | "airport">(params.has("airline") ? "airline" : params.has("airport") ? "airport" : "flight");
  const [flight, setFlight] = useState("");
  const [airline, setAirline] = useState<AirlineRef | null>(null);
  const [airport, setAirport] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<{ box: [number, number, number, number]; zoom: number } | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const asked = params.toString();
  const ready = !!config.data?.tracking.ready;
  const load = useCallback(async () => {
    const p = new URLSearchParams(asked);
    if (!ready || !asked) return null;
    if (p.get("flight")) { const x = await api.trackByNumber(p.get("flight")!); return { ...x, more: false }; }
    if (p.get("area")) return api.inAir({ box: p.get("area")!.split(",").map(Number) });
    return api.inAir(p.get("airline") ? { airline: p.get("airline")! } : { airport: p.get("airport")! });
  }, [asked, ready]);
  const r = useAsync(load, [load]);
  // The server shares one answer between everyone for two minutes, so asking more often would bring nothing new.
  useLiveRefresh(r.refresh, 2 * POLL_MS, ready && !!asked);
  const now = useServerNow(r.data?.now);
  const flying = useMemo(() => (r.data?.flights ?? []).filter((f) => f.position && f.state !== "ARRIVED" && f.state !== "LANDED"), [r.data]);
  const planes = useMemo(() => flying.map((f) => ({ id: f.id, lat: f.position!.lat, lon: f.position!.lon, heading: f.position!.heading, label: f.flightNumber, freshness: freshness(f.position!, now), trend: f.position!.trend, surya: isSurya(f) })), [flying, now]);
  const airports = useMemo(() => {
    const m = new Map<string, { code: string; name: string; lat: number; lon: number }>();
    for (const f of flying) for (const a of [f.origin, f.destination]) if (a.lat !== null && a.lon !== null) m.set(code(a), { code: code(a), name: a.name ?? code(a), lat: a.lat, lon: a.lon });
    return [...m.values()];
  }, [flying]);
  const pick = flying.find((f) => f.id === chosen) ?? (flying.length === 1 ? flying[0] : undefined);
  const lines = useMemo(() => (pick && pick.origin.lat !== null && pick.destination.lat !== null ? { direct: [[pick.origin.lon!, pick.origin.lat], [pick.destination.lon!, pick.destination.lat]] as [[number, number], [number, number]] } : undefined), [pick]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setChosen(null);
    if (tab === "flight") return parseFlightNumber(flight) ? setParams({ flight: flight.toUpperCase().replace(/\s/g, "") }) : setError("Enter a flight number such as AI101 or 6E123");
    if (tab === "airline") return airline ? setParams({ airline: airline.iata }) : setError("Choose an airline from the list");
    return airport ? setParams({ airport }) : setError("Choose an airport from the list");
  };
  const small = view && view.zoom >= 4 && view.box[3] > view.box[1];
  return (
    <div className="relative lg:h-[calc(100dvh-8rem)] lg:min-h-[36rem]">
      <h1 className="sr-only">{tr("Live Flight Tracker")}</h1>
      {config.data && <Suspense fallback={<Spinner className="py-24" />}><FlightMap style={config.data.map.style} planes={planes} airports={airports} lines={lines} selected={pick?.id} onSelect={setChosen} onMove={(box, zoom) => setView({ box, zoom })} focus={{ key: `${asked}:${flying.length > 0}`, points: planes.map((p) => [p.lon, p.lat]) }} className="h-[60dvh] lg:h-full" /></Suspense>}
      {config.error && <Alert kind="error" className="m-4">{config.error}</Alert>}
      <div className="space-y-3 p-4 lg:pointer-events-none lg:absolute lg:inset-y-0 lg:left-0 lg:top-12 lg:w-[24rem] lg:overflow-y-auto lg:[&>*]:pointer-events-auto">
        {config.data && !ready ? <NotConfigured config={config.data} feature="tracking" title={TRACKING_OFF()}>{TRACKING_OFF_TEXT()}</NotConfigured> : (
          <form onSubmit={submit} noValidate className="card overflow-visible p-4">
            <Tabs value={tab} onChange={(t) => { setTab(t); setError(null); }} tabs={[{ value: "flight", label: tr("Flight") }, { value: "airline", label: tr("Airline") }, { value: "airport", label: tr("Airport") }]} className="mb-3" />
            {tab === "flight" ? <input aria-label={tr("Flight number")} className="input h-12 uppercase placeholder:normal-case" value={flight} onChange={(e) => setFlight(e.target.value)} placeholder={tr("For example AI101 or 6E123")} /> : tab === "airline" ? <AirlinePicker value={airline} onChange={setAirline} /> : <AirportPicker label={tr("Airport")} value={airport} onChange={setAirport} />}
            {error && <p className="mt-2 text-sm text-red-600" role="alert">{say(error)}</p>}
            <div className="mt-3 flex flex-wrap gap-2"><Button type="submit" loading={r.loading && !!asked} icon={<Radar className="size-4" />}>{tr("Track")}</Button><Button variant="outline" disabled={!small} title={small ? undefined : tr("Zoom in first")} onClick={() => { setChosen(null); setParams({ area: view!.box.map((n, i) => Math.max(i % 2 ? -180 : -90, Math.min(i % 2 ? 180 : 90, n)).toFixed(1)).join(",") }); }}>{tr("Flights in this area")}</Button></div>
          </form>
        )}
        {r.error && <Alert kind="error">{say(r.error)}</Alert>}
        {r.data && (
          <section className="card p-4">
            <p className="text-sm font-semibold" role="status">{flying.length ? tr("{0} aircraft with a known position", flying.length) : tr("No aircraft with a known position right now")}</p>
            {"more" in r.data && r.data.more && <p className="text-xs text-muted">{tr("There are more flights than shown. Search for one airline or flight, or zoom in.")}</p>}
            {r.data.onlySurya && <p className="text-xs text-muted">{onlySuryaText()}</p>}
            <SourceLine {...r.data} now={now} />
            {!flying.length && !!r.data.flights.length && <FlightRows flights={r.data.flights.slice(0, 6)} />}
          </section>
        )}
        {pick && <AircraftPanel flight={pick} now={now} source={r.data!.source} link />}
      </div>
    </div>
  );
}

function AircraftPanel({ flight: f, now, source, link }: { flight: TrackedFlight; now: number; source: string; link?: boolean }) {
  const p = f.position;
  const type = useAsync(() => (f.aircraftType && !isSurya(f) ? api.getAircraftType(f.aircraftType).then((r) => r.type) : Promise.resolve(null)).catch(() => null), [f.aircraftType, f.airline.iata]);
  const model = type.data ? `${type.data.manufacturer ?? ""} ${type.data.model ?? ""}`.trim() : null;
  const row = (label: string, value: ReactNode) => <div className="flex justify-between gap-4 py-1.5"><dt className="text-muted">{label}</dt><dd className="text-right font-medium">{value ?? tr("Not given")}</dd></div>;
  return (
    <section className="card p-4" aria-label={f.flightNumber}>
      <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-bold">{f.flightNumber}</h2><FlightStateBadge state={f.state} />{p && !["LANDED", "ARRIVED"].includes(f.state) && <FreshnessBadge value={freshness(p, now)} />}</div>
      <p className="text-sm text-muted">{f.airline.name}</p>
      <dl className="mt-2 divide-y divide-line text-sm">
        {row(tr("From"), `${place(f.origin)} (${code(f.origin)})`)}
        {row(tr("To"), `${place(f.destination)} (${code(f.destination)})`)}
        {row(tr("Departure"), airportTime(best(f.gateOut) ?? best(f.takeOff), f.origin.timeZone, true))}
        {row(f.gateIn.actual ?? f.gateIn.estimated ?? f.landing.actual ?? f.landing.estimated ? tr("Estimated arrival") : tr("Scheduled arrival"), airportTime(best(f.gateIn) ?? best(f.landing), f.destination.timeZone, true))}
        {row(tr("Aircraft"), model ?? f.aircraftType)}
        {row(tr("Registration"), f.registration)}
        {p && <>
          {row(tr("Position"), `${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}`)}
          {row(tr("Altitude"), p.altitudeFt === null ? null : `${p.altitudeFt.toLocaleString("en-IN")} ft`)}
          {row(tr("Ground speed"), p.groundspeedKt === null ? null : `${p.groundspeedKt} kt (${Math.round(p.groundspeedKt * 1.852)} km/h)`)}
          {row(tr("Heading"), p.heading === null ? null : `${p.heading}°`)}
          {row(tr("Climb or descent"), p.verticalSpeedFpm !== null ? `${p.verticalSpeedFpm} ft/min` : p.trend === "climbing" ? tr("Climbing") : p.trend === "descending" ? tr("Descending") : p.trend === "level" ? tr("Level") : null)}
          {row(tr("Position reported"), agoText(p.at, now))}
        </>}
        {row(tr("Data source"), source)}
      </dl>
      {link && <Link to={`/flights/live/${encodeURIComponent(f.id)}`} className="mt-3 inline-block text-sm font-semibold text-royal-700">{tr("Full flight details")}</Link>}
    </section>
  );
}

export function LiveFlightPage() {
  useLang();
  const { id = "" } = useParams();
  const config = useFlightConfig();
  const ready = !!config.data?.tracking.ready;
  const r = useAsync(() => (ready ? api.trackDetail(id) : Promise.resolve(null)), [id, ready]);
  const d = r.data;
  const f = d?.flight;
  useDocumentTitle(f?.flightNumber ?? tr("Live Flight Tracker"));
  const over = !!f && ["ARRIVED", "CANCELLED"].includes(f.state);
  useLiveRefresh(r.refresh, POLL_MS, ready && !!f && !over);
  const now = useServerNow(d?.now);
  const air = !!f && !["LANDED", "ARRIVED", "CANCELLED", "SCHEDULED"].includes(f.state);
  const planes = useMemo(() => (f?.position && air ? [{ id: f.id, lat: f.position.lat, lon: f.position.lon, heading: f.position.heading, label: f.flightNumber, freshness: freshness(f.position, now), trend: f.position.trend, surya: isSurya(f) }] : []), [f, air, now]);
  const [replaying, setReplaying] = useState(false);
  const track = d?.track;
  const replay = useMemo(() => (replaying && track ? { spots: track.map((p) => ({ lat: p.lat, lon: p.lon, heading: p.heading, trend: p.trend })), onEnd: () => setReplaying(false) } : null), [replaying, track]);
  const map = useMemo(() => {
    if (!f) return null;
    const ends = [f.origin, f.destination].filter((a) => a.lat !== null && a.lon !== null).map((a) => ({ code: code(a), name: a.name ?? code(a), lat: a.lat!, lon: a.lon! }));
    const flown = d!.track.map((p) => [p.lon, p.lat] as [number, number]);
    const filed = d!.route.map((p) => [p.lon, p.lat] as [number, number]);
    const direct = ends.length === 2 && !filed.length && !flown.length ? ([[ends[0]!.lon, ends[0]!.lat], [ends[1]!.lon, ends[1]!.lat]] as [[number, number], [number, number]]) : undefined;
    return { ends, lines: { flown, filed, direct } };
  }, [f, d]);

  if (config.loading || (r.loading && ready)) return <Spinner label={tr("Loading flight")} className="py-24" />;
  if (config.data && !ready) return <div className="container-page py-8"><NotConfigured config={config.data} feature="tracking" title={TRACKING_OFF()}>{TRACKING_OFF_TEXT()}</NotConfigured></div>;
  if (!f || !d || !map) return <div className="container-page py-8"><EmptyState title={tr("Flight not found")} action={<Link to="/flights/status"><Button>{tr("Flight Status")}</Button></Link>}>{r.error && say(r.error)}</EmptyState></div>;
  const end = (title: string, a: TrackedAirport, gate: FlightTimes, runway: FlightTimes, delay: number | null, extra?: ReactNode) => (
    <div className="card p-5 text-sm">
      <div className="flex items-start justify-between gap-2"><div><p className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</p><p className="text-lg font-bold">{place(a)} ({code(a)})</p><p className="text-xs text-muted">{a.name}</p></div>{f.state !== "CANCELLED" && <Delay min={delay} />}</div>
      <dl className="mt-3 grid grid-cols-3 gap-3">{([[tr("Scheduled"), gate.scheduled ?? runway.scheduled], [tr("Expected"), gate.estimated ?? runway.estimated], [tr("Actual"), gate.actual ?? runway.actual]] as const).map(([l, t]) => <div key={l}><dt className="text-xs text-muted">{l}</dt><dd className="font-semibold tabular-nums">{airportTime(t, a.timeZone, true)}</dd></div>)}</dl>
      <p className="mt-3 text-muted">{[a.terminal && tr("Terminal {0}", a.terminal), a.gate && tr("Gate {0}", a.gate)].filter(Boolean).join(" · ") || tr("Terminal and gate not given")}{extra}</p>
    </div>
  );
  const legend = [map.lines.flown.length > 1 && ["bg-royal-700", tr("Reported path")], map.lines.filed.length > 1 && ["bg-sun-600", tr("Planned route")], map.lines.direct && ["bg-muted", tr("Straight line between airports, not the route flown")]].filter((x): x is [string, string] => !!x);
  return (
    <div className="container-page space-y-5 py-6">
      <Link to="/flights/live" className="inline-flex items-center gap-1 text-sm font-semibold text-royal-700"><ArrowLeft className="size-4" />{tr("Live Flight Tracker")}</Link>
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl font-bold">{f.flightNumber}</h1><FlightStateBadge state={f.state} /><span className="text-muted">{f.airline.name}</span><span className="sm:ml-auto"><SourceLine {...d} now={now} /></span></div>
      {air && f.position && freshness(f.position, now) !== "LIVE" && <Alert kind="warning">{freshness(f.position, now) === "ESTIMATED" ? tr("This position was worked out by the provider, not received from the aircraft.") : tr("The last report from this aircraft is {0}. It has moved since then.", agoText(f.position.at, now))}</Alert>}
      {air && !f.position && <Alert kind="info">{tr("The provider has no position for this aircraft right now.")}</Alert>}
      <Suspense fallback={<Spinner className="h-96" />}><FlightMap style={config.data!.map.style} className="h-[26rem] overflow-hidden rounded-xl border border-line" planes={planes} airports={map.ends} lines={map.lines} replay={replay} selected={f.id} focus={{ key: f.id, points: [...map.ends.map((e) => [e.lon, e.lat] as [number, number]), ...planes.map((p) => [p.lon, p.lat] as [number, number])] }} /></Suspense>
      {(legend.length > 0 || planes.length > 0) && <ul className="flex flex-wrap items-center gap-4 text-xs text-muted">{legend.map(([c, l]) => <li key={l} className="flex items-center gap-2"><span className={clsx("h-1 w-6 rounded", c)} aria-hidden />{l}</li>)}{planes.length > 0 && d.track.length > 1 && <li><Button size="sm" variant="outline" icon={replaying ? <Square className="size-4" /> : <Play className="size-4" />} onClick={() => setReplaying((v) => !v)}>{replaying ? tr("Stop") : tr("Replay the reported path")}</Button></li>}</ul>}
      {f.state !== "CANCELLED" && <Aircraft3d flight={f} now={now} />}
      <div className="grid gap-5 lg:grid-cols-[1fr_1fr_22rem]">
        {end(tr("Departure"), f.origin, f.gateOut, f.takeOff, f.departureDelayMin)}
        {end(tr("Arrival"), f.destination, f.gateIn, f.landing, f.arrivalDelayMin, f.baggageClaim && ` · ${tr("Baggage belt {0}", f.baggageClaim)}`)}
        <AircraftPanel flight={f} now={now} source={d.source} />
      </div>
      {d.track.length > 1 && <AltitudeTable track={d.track} />}
    </div>
  );
}
/** The aircraft as it stands, drives or flies according to the last report. */
function Aircraft3d({ flight: f, now }: { flight: TrackedFlight; now: number }) {
  const flying = f.state === "EN_ROUTE" || f.state === "DIVERTED";
  const [view, setView] = useState<"air" | "airport" | null>(null);
  const shown = view ?? (flying ? "air" : "airport");
  const p = flying ? f.position : null;
  const near = ["LANDED", "ARRIVED"].includes(f.state) ? f.destination : f.origin;
  const place3 = p ?? (near.lat !== null && near.lon !== null ? { lat: near.lat, lon: near.lon } : null);
  const facts = [p?.groundspeedKt != null && `${Math.round(p.groundspeedKt * 1.852)} km/h`, p?.altitudeFt != null && `${p.altitudeFt.toLocaleString("en-IN")} ft`, p?.heading != null && `${tr("Heading")} ${p.heading}°`].filter(Boolean);
  return (
    <section className="card overflow-hidden" aria-label={tr("3D view of the aircraft")}>
      <div className="flex flex-wrap items-center justify-between gap-3 p-4">
        <div><h2 className="font-semibold">{shown === "air" ? tr("Aircraft in 3D") : tr("Airport in 3D")}</h2><p className="text-sm text-muted">{shown === "air" ? (facts.length ? facts.join(" · ") : flying ? tr("In the air. No speed or height has been reported.") : tr("Not in the air now")) : f.state === "DEPARTED" ? tr("On the way to the runway") : flying ? tr("The aircraft has left the airport") : f.state === "LANDED" ? tr("On the way to the gate") : f.state === "ARRIVED" ? tr("At the gate") : f.state === "SCHEDULED" ? tr("Not left yet") : tr("Status not known")}</p></div>
        <Tabs value={shown} onChange={setView} tabs={[{ value: "air", label: tr("Aircraft") }, { value: "airport", label: tr("Airport") }]} />
      </div>
      <Suspense fallback={<Spinner className="h-[22rem] sm:h-[28rem]" />}><FlightScene className="h-[22rem] sm:h-[28rem]" view={shown} now={now} flight={{ livery: isSurya(f) ? SURYA_AIRLINE.name.toUpperCase() : null, phase: flying ? "air" : f.state === "DEPARTED" || f.state === "LANDED" ? "taxi" : "gate", speedKt: p?.groundspeedKt ?? null, altitudeFt: p?.altitudeFt ?? null, climb: p?.trend ?? null, place: place3 }} /></Suspense>
      <p className="border-t border-line p-3 text-xs text-muted">{shown === "air" ? tr("A drawing, not a camera picture. Speed, height and climb follow the last report.") : tr("A general airport, drawn by us. It does not show the layout, gates or aircraft of the real airport.")} {tr("Drag to look around.")}</p>
    </section>
  );
}
function AltitudeTable({ track }: { track: api.FlightDetail["track"] }) {
  const every = Math.max(1, Math.floor(track.length / 12));
  return (
    <details className="card p-4 text-sm"><summary className="cursor-pointer font-semibold">{tr("Flight history: {0} reported positions", track.length)}</summary>
      <div className="mt-3 overflow-x-auto"><table className="table-base"><thead><tr><th>{tr("Time (UTC)")}</th><th>{tr("Altitude")}</th><th>{tr("Ground speed")}</th><th>{tr("Position")}</th></tr></thead><tbody>{track.filter((_, i) => i % every === 0 || i === track.length - 1).map((p) => <tr key={p.at}><td className="tabular-nums">{new Date(p.at).toISOString().slice(11, 16)}</td><td>{p.altitudeFt === null ? "—" : `${p.altitudeFt.toLocaleString("en-IN")} ft`}</td><td>{p.groundspeedKt === null ? "—" : `${p.groundspeedKt} kt`}</td><td className="tabular-nums">{p.lat.toFixed(2)}, {p.lon.toFixed(2)}{!p.measured && ` (${tr("estimated")})`}</td></tr>)}</tbody></table></div>
    </details>
  );
}
