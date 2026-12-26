import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { addDoc, collection, serverTimestamp } from "@/services/store";
import { Activity, Armchair, Bus, CircleHelp, FileText, MapPin, Search, ShieldCheck, Timer, Train, Users } from "lucide-react";
import { Alert, Button, DemoBadge, EmptyState, PageHeader, Spinner, StatusBadge, Tabs, TextInput } from "@/components/common/ui";
import { SearchWidget, type SearchWidgetHandle } from "@/components/booking/SearchWidget";
import { SunriseHero } from "@/components/common/SunriseHero";
import { PopularRoutes } from "@/components/home/PopularRoutes";
import { CoachStrip } from "@/components/trains/CoachStrip";
import { FaqList } from "@/pages/home/HomePage";
import { useAsync } from "@/hooks/useAsync";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { errorMessage, publicApi } from "@/services/api";
import { DEFAULT_SUPPORT, getPublicSettings } from "@/services/content";
import { db } from "@/services/store";
import { formatDateIST, type BoardingPoint } from "@shared";
import { dateLocale, mark, say, tr, useLang } from "@/i18n";

export function ModeLandingPage({ mode }: { mode: "train" | "bus" }) {
  useLang();
  useDocumentTitle(mode === "train" ? tr("Train tickets") : tr("Bus tickets"));
  const search = useRef<SearchWidgetHandle>(null);
  const cards: { title: string; text: string; Icon: typeof Train; tint: string; live?: boolean }[] =
    mode === "train"
      ? [
          { title: mark("Classes"), text: mark("1A, 2A, 3A, 3E, SL, CC, EC and 2S with fares per adult shown upfront."), Icon: Armchair, tint: "bg-sun-50 text-sun-600" },
          { title: mark("Availability"), text: mark("Live AVAILABLE, RAC and WAITLIST status for every class, plus Tatkal."), Icon: Activity, tint: "bg-green-50 text-green-700", live: true },
          { title: mark("Up to 6 passengers"), text: mark("Children under 5 travel free without a berth."), Icon: Users, tint: "bg-royal-50 text-royal-700" },
        ]
      : [
          { title: mark("Live seat holds"), text: mark("Seats you select are held for you while you pay, then released automatically."), Icon: Timer, tint: "bg-green-50 text-green-700", live: true },
          { title: mark("Ladies seats"), text: mark("Reserved seats are clearly marked and enforced at booking."), Icon: ShieldCheck, tint: "bg-dusk-700/10 text-dusk-700" },
          { title: mark("Boarding points"), text: mark("Choose where you board and alight from the operator's stops."), Icon: MapPin, tint: "bg-sun-50 text-sun-600" },
        ];
  return (
    <div className="pb-8">
      <SunriseHero
        scene={mode}
        eyebrow={tr("Surya Travels runs its own trains, buses and flights")}
        title={mode === "train" ? tr("Book train tickets") : tr("Book bus tickets")}
        subtitle={mode === "train" ? tr("Search by station name, code or city. Results list the trains that stop at the stations you choose.") : tr("Compare AC, non-AC, sleeper and seater buses and pick your exact seat.")}
      >
        <SearchWidget ref={search} initialMode={mode} />
      </SunriseHero>
      <div className="container-page">
        <div className="mt-8 grid gap-4 md:grid-cols-3">
          {cards.map(({ title, text, Icon, tint, live }) => (
            <div key={title} className="card card-lift flex gap-4 rounded-2xl p-5">
              <span className={`grid size-12 shrink-0 place-items-center rounded-full ${tint}`} aria-hidden><Icon className="size-5" /></span>
              <div>
                <h2 className="flex items-center gap-2 font-semibold">
                  {say(title)}
                  {live && " "}
                  {live && <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2 py-0.5 text-[0.7rem] font-semibold uppercase tracking-wide text-green-800"><span className="live-dot" aria-hidden />{tr("Live")}</span>}
                </h2>
                <p className="mt-1 text-sm text-muted">{say(text)}</p>
              </div>
            </div>
          ))}
        </div>
        <PopularRoutes mode={mode} onPick={(from, to) => search.current?.fill(from, to)} />
      </div>
    </div>
  );
}

interface LookupResult {
  reference: string;
  pnr: string | null;
  mode: "train" | "bus";
  status: string;
  paymentStatus: string;
  isDemo: boolean;
  journey: Record<string, string | number>;
  passengers: { index: number; status: string }[];
}

interface PnrResult {
  pnr: string;
  trainId?: string;
  trainNumber: string;
  trainName: string;
  journeyDate: string;
  startDate: string;
  from: string;
  fromName: string;
  to: string;
  toName: string;
  departure: string;
  arrival: string;
  classCode: string;
  className: string;
  quota: string;
  quotaName: string;
  distanceKm: number | null;
  boardAt?: BoardingPoint | null;
  currentBooking?: boolean;
  status: "CONFIRMED" | "CANCELLED";
  chart: { prepared: boolean; at: number };
  totalFarePaise: number;
  passengers: { no: number; age: number; bookingStatus: string; currentStatus: string; coach: string | null; berth: number | null; berthType: string | null }[];
}

const formatPnr = (p: string) => `${p.slice(0, 3)}-${p.slice(3)}`;
const statusTone = (s: string) =>
  s.startsWith("CNF") || s.startsWith("CHILD") ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : s.startsWith("RAC") ? "bg-amber-50 text-amber-700 ring-amber-200" : s.startsWith("WL") ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-slate-100 text-slate-600 ring-slate-200";
const timeIST = (ms: number) => new Date(ms).toLocaleString(dateLocale(), { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });

function PnrCard({ r }: { r: PnrResult }) {
  useLang();
  const cancelled = r.status === "CANCELLED";
  return (
    <section className="card mt-6 overflow-hidden" aria-live="polite">
      <div className="bg-[#142b4a] px-5 py-4 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs uppercase tracking-wider text-white/60">{tr("PNR")}</p>
            <p className="font-mono text-2xl font-bold tracking-wider">{formatPnr(r.pnr)}</p>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${cancelled ? "bg-white/15 text-white" : "bg-emerald-400/20 text-emerald-200"}`}>{cancelled ? tr("Ticket cancelled") : tr("Ticket booked")}</span>
        </div>
        <p className="mt-3 flex items-center gap-2 font-semibold"><Train className="size-4" />{r.trainNumber} · {r.trainName}</p>
      </div>
      <div className="grid gap-4 p-5 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
        <div>
          <p className="text-2xl font-bold">{r.departure}</p>
          <p className="font-medium">{r.fromName} <span className="text-xs text-muted">{r.from}</span></p>
          <p className="text-xs text-muted">{formatDateIST(r.journeyDate)}</p>
        </div>
        <div className="text-center text-xs text-muted">{r.distanceKm ? tr("{0} km", r.distanceKm) : ""}<div className="my-1 h-px w-20 bg-slate-300 sm:mx-auto" /></div>
        <div className="sm:text-right">
          <p className="text-2xl font-bold">{r.arrival}</p>
          <p className="font-medium">{r.toName} <span className="text-xs text-muted">{r.to}</span></p>
        </div>
      </div>
      {r.boardAt && !cancelled && <p className="border-t border-slate-100 px-5 py-3 text-sm">{tr("Board at {0} on {1} at {2}.", <b>{r.boardAt.name} ({r.boardAt.code})</b>, formatDateIST(r.boardAt.date), <b>{r.boardAt.departure}</b>)}</p>}
      <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 px-5 py-4 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-muted">{tr("Class")}</dt><dd className="font-medium">{say(r.className)} ({r.classCode})</dd></div>
        <div><dt className="text-xs text-muted">{tr("Quota")}</dt><dd className="font-medium">{say(r.quotaName)}{r.currentBooking ? tr(" · Current booking") : ""}</dd></div>
        <div><dt className="text-xs text-muted">{tr("Fare")}</dt><dd className="font-medium">₹{(r.totalFarePaise / 100).toLocaleString("en-IN")}</dd></div>
        <div><dt className="text-xs text-muted">{tr("Chart")}</dt><dd className={`font-medium ${r.chart.prepared ? "text-emerald-700" : ""}`}>{cancelled ? "—" : r.chart.prepared ? tr("Prepared") : tr("Not prepared · {0}", timeIST(r.chart.at))}</dd></div>
      </dl>
      <div className="overflow-x-auto border-t border-slate-100">
        <table className="w-full text-sm">
          <thead className="bg-canvas text-left text-xs text-muted">
            <tr><th className="px-5 py-2">{tr("Passenger")}</th><th className="px-3 py-2">{tr("Booking status")}</th><th className="px-3 py-2">{tr("Current status")}</th><th className="px-3 py-2">{tr("Coach / berth")}</th></tr>
          </thead>
          <tbody>
            {r.passengers.map((p) => (
              <tr key={p.no} className="border-t border-slate-100">
                <td className="px-5 py-2.5">{tr("Passenger {0} {1}", p.no, <span className="text-xs text-muted">{tr("· {0} yrs", p.age)}</span>)}</td>
                <td className="px-3 py-2.5 font-mono text-xs">{p.bookingStatus}</td>
                <td className="px-3 py-2.5"><span className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold ring-1 ${statusTone(p.currentStatus)}`}>{p.currentStatus}</span></td>
                <td className="px-3 py-2.5 text-xs">{p.coach ? `${p.coach}${p.berth ? ` / ${p.berth}` : ""}${p.berthType ? ` ${p.berthType}` : ""}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!cancelled && r.trainId && <CoachStrip className="border-t border-slate-100 px-5 py-4" trainId={r.trainId} station={r.boardAt?.code ?? r.from} mine={r.passengers.flatMap((p) => (p.coach ? [p.coach] : []))} />}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-5 py-3 text-xs text-muted">
        <span>{cancelled ? tr("This ticket was cancelled.") : r.chart.prepared ? tr("The chart is prepared: these are the final coach and berth details.") : tr("RAC and waitlisted passengers move up automatically as berths free up. The chart is prepared 4 hours before departure.")}</span>
        {!cancelled && <Link className="font-semibold text-royal-700 hover:underline" to={`/tracking/trains/${r.trainNumber}/${r.startDate}`}>{tr("Track this train →")}</Link>}
      </div>
    </section>
  );
}

export function PnrStatusPage() {
  useLang();
  useDocumentTitle(tr("PNR status"));
  const [params] = useSearchParams();
  const [tab, setTab] = useState<"pnr" | "ref">(params.get("ref") ? "ref" : "pnr");
  const [ref, setRef] = useState(params.get("ref") ?? "");
  const [contact, setContact] = useState("");
  const [pnr, setPnr] = useState((params.get("pnr") ?? "").replace(/\D/g, "").slice(0, 10));
  const [result, setResult] = useState<LookupResult | null>(null);
  const [pnrResult, setPnrResult] = useState<PnrResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const checkPnr = async (value: string) => {
    setError(null);
    setPnrResult(null);
    setBusy(true);
    try {
      setPnrResult(await publicApi<PnrResult>("pnrStatus", { pnr: value }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // A PNR in the link (from a ticket's QR code or email) is looked up straight away.
  useEffect(() => {
    if (pnr.length === 10) void checkPnr(pnr);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lookup = async (e: FormEvent) => {
    e.preventDefault();
    if (tab === "pnr") return checkPnr(pnr);
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      setResult(await publicApi<LookupResult>("lookupBooking", { reference: ref.trim(), contact: contact.trim() }));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container-page max-w-3xl py-8">
      <PageHeader title={tr("PNR status")} subtitle={tr("Check a Surya Travels train ticket by its 10-digit PNR, or any booking by its reference.")} />
      <Tabs className="mb-4" value={tab} onChange={(v) => { setTab(v); setError(null); setResult(null); setPnrResult(null); }} tabs={[{ value: "pnr", label: tr("PNR status") }, { value: "ref", label: tr("Booking reference") }]} />
      <form onSubmit={lookup} className="card space-y-4 p-5" noValidate>
        {tab === "pnr" ? (
          <TextInput label={tr("10-digit PNR")} placeholder="e.g. 4821930576" inputMode="numeric" autoComplete="off" maxLength={10} value={pnr} onChange={(e) => setPnr(e.target.value.replace(/\D/g, "").slice(0, 10))} hint={tr("Printed at the top of your e-ticket and in your booking email.")} />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextInput label={tr("Booking reference")} placeholder={tr("e.g. STT-7K4M9Q2X")} value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} required />
            <TextInput label={tr("Email or mobile used for booking")} value={contact} onChange={(e) => setContact(e.target.value)} required />
          </div>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <Button type="submit" loading={busy} icon={<Search className="size-4" />} disabled={tab === "pnr" ? pnr.length !== 10 : !ref || !contact}>{tr("Check status")}</Button>
      </form>
      {tab === "pnr" && pnrResult && <PnrCard r={pnrResult} />}
      {tab === "ref" && result && (
        <section className="card mt-6 p-5" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-semibold">{result.mode === "train" ? <Train className="size-4" /> : <Bus className="size-4" />}{result.reference}</h2>
            <div className="flex gap-2"><StatusBadge status={result.status} /><StatusBadge status={result.paymentStatus} />{result.isDemo && <DemoBadge />}</div>
          </div>
          {result.pnr && <p className="mt-2 text-sm">{tr("PNR {0}", <b className="font-mono">{formatPnr(result.pnr)}</b>)}</p>}
          <p className="mt-3 text-sm">
            {result.mode === "train"
              ? `${result.journey.trainNumber} ${result.journey.trainName} · ${result.journey.fromName} (${result.journey.from}) ${result.journey.departure} → ${result.journey.toName} (${result.journey.to}) ${result.journey.arrival} · ${result.journey.classCode}`
              : tr("{0} · {1} {2} → {3} {4} · {5} seat(s)", result.journey.operatorName, result.journey.fromCity, result.journey.departure, result.journey.toCity, result.journey.arrival, result.journey.seatCount)}
          </p>
          <p className="text-sm text-muted">{formatDateIST(String(result.journey.journeyDate))}</p>
          <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
            {result.passengers.map((p) => <li key={p.index} className="rounded bg-canvas px-3 py-1.5">{tr("Passenger {0}: {1}", p.index, <b>{p.status}</b>)}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

export function HelpPage() {
  useLang();
  useDocumentTitle(tr("Help & support"));
  const { user } = useAuth();
  const { data: settings } = useAsync(getPublicSettings, []);
  const support = settings?.support ?? DEFAULT_SUPPORT;
  const [form, setForm] = useState({ subject: "", message: "", category: "booking", bookingReference: "" });
  const [state, setState] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (form.subject.trim().length < 3 || form.message.trim().length < 10) return setState({ kind: "error", text: mark("Please add a subject and a message of at least 10 characters.") });
    setBusy(true);
    try {
      await addDoc(collection(db, "supportTickets"), {
        uid: user.uid,
        email: user.email,
        subject: form.subject.trim(),
        message: form.message.trim(),
        category: form.category,
        bookingReference: form.bookingReference.trim().toUpperCase(),
        status: "OPEN",
        createdAt: serverTimestamp(),
      });
      setForm({ subject: "", message: "", category: "booking", bookingReference: "" });
      setState({ kind: "success", text: mark("Your request has been submitted. Our support team will respond in your Surya Travels notifications.") });
    } catch (err) {
      setState({ kind: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container-page py-8">
      <PageHeader title={tr("Help & support")} subtitle={tr("Answers to common questions and a way to reach our team.")} />
      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <section>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><CircleHelp className="size-5 text-muted" />{" "}{tr("Frequently asked questions")}</h2>
          <FaqList />
        </section>
        <aside className="space-y-4" id="contact">
          <div className="card p-5 text-sm">
            <h2 className="font-semibold">{tr("Contact support")}</h2>
            <dl className="mt-3 space-y-1.5">
              <div className="flex justify-between gap-3"><dt className="text-muted">{tr("Email")}</dt><dd>{support.email}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">{tr("Phone")}</dt><dd>{support.phone}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">{tr("Hours")}</dt><dd className="text-right">{support.hours}</dd></div>
            </dl>
          </div>
          <form onSubmit={submit} className="card space-y-3 p-5" noValidate>
            <h2 className="font-semibold">{tr("Raise a support request")}</h2>
            {!user ? (
              <p className="text-sm text-muted">{tr("{0} to raise a request so we can link it to your bookings.", <Link to="/login" state={{ from: { pathname: "/help" } }} className="font-semibold text-royal-700">{tr("Sign in")}</Link>)}</p>
            ) : (
              <>
                <div>
                  <label htmlFor="cat" className="label">{tr("Topic")}</label>
                  <select id="cat" className="input" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>
                    <option value="booking">{tr("Booking")}</option><option value="payment">{tr("Payment")}</option><option value="refund">{tr("Refund")}</option><option value="account">{tr("Account")}</option><option value="other">{tr("Other")}</option>
                  </select>
                </div>
                <TextInput label={tr("Booking reference (optional)")} value={form.bookingReference} onChange={(e) => setForm((f) => ({ ...f, bookingReference: e.target.value }))} />
                <TextInput label={tr("Subject")} value={form.subject} maxLength={120} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} required />
                <div>
                  <label htmlFor="msg" className="label">{tr("Message")}</label>
                  <textarea id="msg" className="input min-h-28" maxLength={2000} value={form.message} onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))} />
                </div>
                {state && <Alert kind={state.kind}>{state.text}</Alert>}
                <Button type="submit" block loading={busy}>{tr("Submit request")}</Button>
              </>
            )}
          </form>
        </aside>
      </div>
    </div>
  );
}

const POLICY_TITLES = { terms: mark("Terms & conditions"), cancellation: mark("Cancellation & refund policy"), privacy: mark("Privacy policy") } as const;

export function PolicyPage() {
  useLang();
  const { policy = "terms" } = useParams();
  const key = (policy in POLICY_TITLES ? policy : "terms") as keyof typeof POLICY_TITLES;
  useDocumentTitle(say(POLICY_TITLES[key]));
  const { data, loading } = useAsync(getPublicSettings, []);
  return (
    <div className="container-page max-w-3xl py-8">
      <PageHeader title={say(POLICY_TITLES[key])} />
      {loading ? <Spinner /> : data?.policies?.[key] ? (
        <article className="card whitespace-pre-line p-6 text-sm leading-relaxed">{data.policies[key]}</article>
      ) : (
        <EmptyState icon={<FileText className="size-6" />} title={tr("Not published yet")}>{tr("The Surya Travels team has not published this policy yet.")}</EmptyState>
      )}
    </div>
  );
}

export function NotFoundPage() {
  useLang();
  useDocumentTitle(tr("Page not found"));
  return (
    <div className="container-page py-16">
      <EmptyState heading="h1" title={tr("We couldn't find that page")} action={<Link to="/"><Button>{tr("Go to homepage")}</Button></Link>}>{tr("The link may be broken or the page may have moved.")}</EmptyState>
    </div>
  );
}
