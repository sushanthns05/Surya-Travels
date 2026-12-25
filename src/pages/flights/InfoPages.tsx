import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { ExternalLink, MapPin, Search } from "lucide-react";
import { Alert, Badge, Button, EmptyState, SelectInput, Skeleton, Spinner, TextInput } from "@/components/common/ui";
import { AirportMap } from "@/components/flights/AirportMap";
import { AirportPicker } from "@/components/flights/AirportPicker";
import { useFlightConfig, useServerNow } from "@/components/flights/bits";
import { useAsync } from "@/hooks/useAsync";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { knownAirport, listAirlines, listAirports, loadAirports, type ReferenceInfo } from "@/services/flights";
import { formatDateTimeIST, zoneAt } from "@shared";
import { mark, say, tr, useLang } from "@/i18n";

function Sources({ info }: { info: ReferenceInfo }) {
  return <p className="text-xs text-muted">{tr("Source: {0}. Updated {1}. {2} airports. Public data can contain mistakes.", info.sources.join(", "), formatDateTimeIST(info.updatedAt), info.airports.toLocaleString("en-IN"))}</p>;
}
const offsetText = (zone: string, at: number) => new Intl.DateTimeFormat("en-GB", { timeZone: zoneAt(zone, at), timeZoneName: "shortOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "";
const clock = (zone: string, at: number) => new Intl.DateTimeFormat("en-GB", { timeZone: zoneAt(zone, at), weekday: "short", hour: "2-digit", minute: "2-digit" }).format(at);

export function AirportsPage() {
  useLang();
  useDocumentTitle(tr("Airports"));
  const [text, setText] = useState("");
  const [q, setQ] = useState({ text: "", country: "", page: 0 });
  useEffect(() => { const t = window.setTimeout(() => setQ((x) => (x.text === text ? x : { ...x, text, page: 0 })), 300); return () => window.clearTimeout(t); }, [text]);
  const r = useAsync(() => listAirports({ page: q.page, ...(q.text ? { text: q.text } : {}), ...(q.country ? { country: q.country } : {}) }), [q]);
  const [airlineText, setAirlineText] = useState("");
  const airlines = useAsync(() => (airlineText.trim().length > 1 ? listAirlines(airlineText) : Promise.resolve(null)), [airlineText]);
  const d = r.data;
  const pages = d ? Math.ceil(d.total / 30) : 0;
  return (
    <div className="container-page space-y-6 py-6">
      <div><h1 className="text-2xl font-bold">{tr("Airports of the world")}</h1>{d && <Sources info={d.info} />}</div>
      <div className="card grid gap-3 p-4 sm:grid-cols-[1fr_16rem]">
        <TextInput label={tr("City, airport or code")} value={text} onChange={(e) => setText(e.target.value)} />
        <SelectInput label={tr("Country")} value={q.country} onChange={(e) => setQ((x) => ({ ...x, country: e.target.value, page: 0 }))} options={[{ value: "", label: tr("All countries") }, ...(d?.countries ?? []).map((c) => ({ value: c.code, label: c.name }))]} />
      </div>
      {r.error ? <Alert kind="error">{say(r.error)}</Alert> : !d ? <Skeleton className="h-96" /> : !d.total ? <EmptyState icon={<Search className="size-6" />} title={tr("No matches")} /> : (
        <section className="card overflow-hidden">
          <div className="overflow-x-auto"><table className="table-base min-w-[40rem]"><thead><tr><th>{tr("Airport")}</th><th>IATA</th><th>ICAO</th><th>{tr("City")}</th><th>{tr("Country")}</th></tr></thead><tbody>{d.airports.map((a) => <tr key={a.iata}><td><Link className="font-semibold text-royal-700" to={`/flights/airports/${a.iata}`}>{a.name}</Link></td><td className="font-mono font-bold">{a.iata}</td><td className="font-mono">{a.icao ?? "—"}</td><td>{a.city}</td><td>{a.country}</td></tr>)}</tbody></table></div>
          <div className="flex items-center justify-between gap-3 border-t border-line p-3 text-sm"><Button size="sm" variant="outline" disabled={!q.page} onClick={() => setQ((x) => ({ ...x, page: x.page - 1 }))}>{tr("Previous")}</Button><span>{tr("Page {0} of {1}", q.page + 1, pages)}</span><Button size="sm" variant="outline" disabled={q.page + 1 >= pages} onClick={() => setQ((x) => ({ ...x, page: x.page + 1 }))}>{tr("Next")}</Button></div>
        </section>
      )}
      <section className="card p-4"><TextInput label={tr("Find an airline")} value={airlineText} onChange={(e) => setAirlineText(e.target.value)} placeholder={tr("Airline name or code")} />
        {airlines.data && <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">{airlines.data.airlines.slice(0, 30).map((a) => <li key={a.iata} className="flex justify-between gap-2 rounded-lg bg-canvas px-3 py-2"><span>{a.name}</span><span className="font-mono text-xs">{a.iata}{a.icao && ` / ${a.icao}`}</span></li>)}</ul>}
      </section>
    </div>
  );
}

export function AirportPage() {
  useLang();
  const { code = "" } = useParams();
  const r = useAsync(() => loadAirports([code.toUpperCase()]).then((a) => a[0] ?? null), [code]);
  const config = useFlightConfig();
  const now = useServerNow(undefined, 20_000);
  const a = r.data;
  useDocumentTitle(a ? `${a.name} (${a.iata})` : tr("Airports"));
  if (r.loading) return <Spinner className="py-24" />;
  if (!a) return <div className="container-page py-8"><EmptyState title={tr("Airport not found")} action={<Link to="/flights/airports"><Button>{tr("Airports")}</Button></Link>}>{r.error && say(r.error)}</EmptyState></div>;
  const facts: [string, string][] = [[tr("City"), a.city], [tr("Country"), a.country], ["IATA", a.iata], ["ICAO", a.icao ?? "—"], [tr("Position"), `${a.lat.toFixed(4)}, ${a.lon.toFixed(4)}`], [tr("Height above sea"), a.elevationFt === null ? "—" : `${a.elevationFt.toLocaleString("en-IN")} ft`], [tr("Time zone"), `${a.timeZone} (${offsetText(a.timeZone, now)})`], [tr("Local time"), clock(a.timeZone, now)]];
  return (
    <div className="container-page space-y-5 py-6">
      <h1 className="text-2xl font-bold">{a.name} <Badge tone="navy">{a.iata}</Badge></h1>
      <div className="grid gap-5 lg:grid-cols-[20rem_1fr]">
        <div className="space-y-4">
          <dl className="card divide-y divide-line px-4 text-sm">{facts.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2.5"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}</dl>
          <div className="flex flex-wrap gap-2"><Link to={`/flights/status?airport=${a.iata}&kind=departures`}><Button variant="outline" size="sm">{tr("Departures")}</Button></Link><Link to={`/flights/status?airport=${a.iata}&kind=arrivals`}><Button variant="outline" size="sm">{tr("Arrivals")}</Button></Link></div>
          <p className="flex gap-2 text-xs text-muted"><MapPin className="size-4 shrink-0" aria-hidden />{tr("Terminals and gates are shown for each flight in the boards, when the airport reports them.")}</p>
        </div>
        <div>{config.data ? <AirportMap airport={a} map={config.data.map} /> : <Skeleton className="h-96" />}</div>
      </div>
    </div>
  );
}

/** Official government pages. Links looked up on 23 December 2026; some of these sites refuse automated checks, so open them all by hand now and then. */
const HOME_LINKS: [string, string][] = [
  [mark("Passport application and renewal"), "https://www.passportindia.gov.in"],
  [mark("Travel advice for Indians abroad"), "https://www.mea.gov.in"],
  [mark("Immigration rules at Indian airports"), "https://boi.gov.in"],
  [mark("Visa for visiting India"), "https://indianvisaonline.gov.in"],
  [mark("Customs: money, gold and goods"), "https://www.cbic.gov.in"],
  [mark("Passenger rights and air rules"), "https://www.dgca.gov.in"],
];
const DESTINATIONS: { code: string; zone: string; currency: string; url: string }[] = [
  { code: "AE", zone: "Asia/Dubai", currency: "AED", url: "https://u.ae/en/information-and-services/visa-and-emirates-id" },
  { code: "SG", zone: "Asia/Singapore", currency: "SGD", url: "https://www.ica.gov.sg" },
  { code: "TH", zone: "Asia/Bangkok", currency: "THB", url: "https://www.thaievisa.go.th" },
  { code: "MY", zone: "Asia/Kuala_Lumpur", currency: "MYR", url: "https://www.imi.gov.my" },
  { code: "GB", zone: "Europe/London", currency: "GBP", url: "https://www.gov.uk/check-uk-visa" },
  { code: "US", zone: "America/New_York", currency: "USD", url: "https://travel.state.gov" },
  { code: "AU", zone: "Australia/Sydney", currency: "AUD", url: "https://immi.homeaffairs.gov.au" },
  { code: "JP", zone: "Asia/Tokyo", currency: "JPY", url: "https://www.mofa.go.jp/j_info/visit/visa/index.html" },
];
const CHECKS: { title: string; text: string }[] = [
  { title: mark("Passport validity"), text: mark("Many countries want a passport valid for some months after you arrive, with empty pages. Check the exact rule with the country you are visiting.") },
  { title: mark("Visa"), text: mark("Whether you need a visa depends on your nationality, the reason for the trip and how long you stay. Only the country's own government can tell you.") },
  { title: mark("Transit visa"), text: mark("Changing planes can also need a visa, above all if you change airport, collect your bags or stay overnight. Check every country on the way.") },
  { title: mark("Checked and cabin bags"), text: mark("Limits differ by airline, route and fare. The fare you choose shows its bags. With more than one airline, check each one's limits.") },
  { title: mark("What you may not carry"), text: mark("Power banks, liquids, sharp objects and medicines have special rules. Check with the airline and with the customs of both countries.") },
  { title: mark("Money"), text: mark("Ask your bank about using cards abroad, and check how much cash you may take out of India and into the other country.") },
];
const DOCS = [mark("Passport, and a copy kept apart from it"), mark("Visa or travel permit, if needed, for each country on the way"), mark("Return or onward ticket"), mark("Address of your stay, and money for the trip"), mark("Travel insurance"), mark("Health certificates the country asks for"), mark("For children: birth certificate, and consent of a parent who is not travelling")];

export function InternationalTravelPage() {
  useLang();
  useDocumentTitle(tr("International Travel"));
  const [here, there] = [useState("BLR"), useState("DXB")];
  const [, loaded] = useState(0);
  useEffect(() => { void loadAirports([here[0], there[0]]).then(() => loaded((n) => n + 1)).catch(() => undefined); }, [here[0], there[0]]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = useServerNow(undefined, 20_000);
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const link = (url: string, text: string) => <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-royal-700">{text}<ExternalLink className="size-3.5" aria-hidden /></a>;
  return (
    <div className="container-page space-y-6 py-6">
      <h1 className="text-2xl font-bold">{tr("International Travel")}</h1>
      <Alert kind="warning" title={tr("Rules change, so always check the official source")}>{tr("This page is a guide, not a decision. We cannot promise that you will get a visa or be let into a country. Check with the government of each country, and with the airline, before you book and again before you fly.")}</Alert>
      <section className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{CHECKS.map((c) => <article key={c.title} className="card p-5"><h2 className="font-semibold">{say(c.title)}</h2><p className="mt-1 text-sm text-muted">{say(c.text)}</p></article>)}</section>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-5"><h2 className="font-semibold">{tr("Document checklist")}</h2><ul className="mt-3 space-y-2 text-sm">{DOCS.map((d) => <li key={d}><label className="flex gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-royal-600" />{say(d)}</label></li>)}</ul></section>
        <section className="card p-5"><h2 className="font-semibold">{tr("Official Indian sources")}</h2><ul className="mt-3 space-y-2 text-sm">{HOME_LINKS.map(([t, u]) => <li key={u}>{link(u, say(t))}<span className="block text-xs text-muted">{new URL(u).host}</span></li>)}</ul></section>
      </div>
      <section className="card overflow-x-auto"><h2 className="p-5 pb-3 font-semibold">{tr("Official visa pages, currency and time")}</h2><table className="table-base min-w-[36rem]"><thead><tr><th>{tr("Country")}</th><th>{tr("Currency")}</th><th>{tr("Local time")}</th><th>{tr("Government website")}</th></tr></thead><tbody>{DESTINATIONS.map((d) => <tr key={d.code}><td className="font-medium">{names.of(d.code)}</td><td>{new Intl.DisplayNames(["en"], { type: "currency" }).of(d.currency)} ({d.currency})</td><td className="tabular-nums">{clock(d.zone, now)} <span className="text-xs text-muted">{d.zone.split("/")[1]!.replace("_", " ")}</span></td><td>{link(d.url, new URL(d.url).host)}</td></tr>)}</tbody></table></section>
      <section className="card overflow-visible p-5"><h2 className="mb-3 font-semibold">{tr("Compare time zones")}</h2><div className="grid gap-4 sm:grid-cols-2">{([[tr("From"), here], [tr("To"), there]] as const).map(([label, [v, set]]) => { const a = knownAirport(v); return <div key={label}><AirportPicker label={label} value={v} onChange={set} />{a && <p className="mt-2 text-sm"><b className="tabular-nums">{clock(a.timeZone, now)}</b> · {offsetText(a.timeZone, now)}</p>}</div>; })}</div></section>
    </div>
  );
}
