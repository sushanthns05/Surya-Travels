import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { addDoc, collection, serverTimestamp } from "@/services/store";
import { Bus, CircleHelp, FileText, Search, Train } from "lucide-react";
import { Alert, Button, DemoBadge, EmptyState, PageHeader, Spinner, StatusBadge, Tabs, TextInput } from "@/components/common/ui";
import { SearchWidget } from "@/components/booking/SearchWidget";
import { FaqList } from "@/pages/home/HomePage";
import { useAsync } from "@/hooks/useAsync";
import { useAuth } from "@/contexts/AuthContext";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { errorMessage, publicApi } from "@/services/api";
import { getPublicSettings } from "@/services/content";
import { db } from "@/services/store";
import { formatDateIST } from "@shared";

export function ModeLandingPage({ mode }: { mode: "train" | "bus" }) {
  useDocumentTitle(mode === "train" ? "Train tickets" : "Bus tickets");
  return (
    <div className="container-page py-8">
      <PageHeader
        title={mode === "train" ? "Book train tickets" : "Book bus tickets"}
        subtitle={mode === "train" ? "Search by station name, code or city. Results list the trains that stop at the stations you choose." : "Compare AC, non-AC, sleeper and seater buses and pick your exact seat."}
      />
      <SearchWidget initialMode={mode} />
      <div className="mt-8 grid gap-4 md:grid-cols-3">
        {(mode === "train"
          ? [
              ["Classes", "1A, 2A, 3A, 3E, SL, CC, EC and 2S with fares per adult shown upfront."],
              ["Availability", "Live AVAILABLE, RAC and WAITLIST status for every class, plus Tatkal."],
              ["Up to 6 passengers", "Children under 5 travel free without a berth."],
            ]
          : [
              ["Live seat holds", "Seats you select are held for you while you pay, then released automatically."],
              ["Ladies seats", "Reserved seats are clearly marked and enforced at booking."],
              ["Boarding points", "Choose where you board and alight from the operator's stops."],
            ]
        ).map(([t, d]) => (
          <div key={t} className="card p-5"><h2 className="font-semibold">{t}</h2><p className="mt-1 text-sm text-muted">{d}</p></div>
        ))}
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
  status: "CONFIRMED" | "CANCELLED";
  chart: { prepared: boolean; at: number };
  totalFarePaise: number;
  passengers: { no: number; age: number; bookingStatus: string; currentStatus: string; coach: string | null; berth: number | null; berthType: string | null }[];
}

const formatPnr = (p: string) => `${p.slice(0, 3)}-${p.slice(3)}`;
const statusTone = (s: string) =>
  s.startsWith("CNF") || s.startsWith("CHILD") ? "bg-emerald-50 text-emerald-700 ring-emerald-200" : s.startsWith("RAC") ? "bg-amber-50 text-amber-700 ring-amber-200" : s.startsWith("WL") ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-slate-100 text-slate-600 ring-slate-200";
const timeIST = (ms: number) => new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true });

function PnrCard({ r }: { r: PnrResult }) {
  const cancelled = r.status === "CANCELLED";
  return (
    <section className="card mt-6 overflow-hidden" aria-live="polite">
      <div className="bg-[#142b4a] px-5 py-4 text-white">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs uppercase tracking-wider text-white/60">PNR</p>
            <p className="font-mono text-2xl font-bold tracking-wider">{formatPnr(r.pnr)}</p>
          </div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${cancelled ? "bg-white/15 text-white" : "bg-emerald-400/20 text-emerald-200"}`}>{cancelled ? "Ticket cancelled" : "Ticket booked"}</span>
        </div>
        <p className="mt-3 flex items-center gap-2 font-semibold"><Train className="size-4" />{r.trainNumber} · {r.trainName}</p>
      </div>
      <div className="grid gap-4 p-5 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
        <div>
          <p className="text-2xl font-bold">{r.departure}</p>
          <p className="font-medium">{r.fromName} <span className="text-xs text-muted">{r.from}</span></p>
          <p className="text-xs text-muted">{formatDateIST(r.journeyDate)}</p>
        </div>
        <div className="text-center text-xs text-muted">{r.distanceKm ? `${r.distanceKm} km` : ""}<div className="my-1 h-px w-20 bg-slate-300 sm:mx-auto" /></div>
        <div className="sm:text-right">
          <p className="text-2xl font-bold">{r.arrival}</p>
          <p className="font-medium">{r.toName} <span className="text-xs text-muted">{r.to}</span></p>
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 px-5 py-4 text-sm sm:grid-cols-4">
        <div><dt className="text-xs text-muted">Class</dt><dd className="font-medium">{r.className} ({r.classCode})</dd></div>
        <div><dt className="text-xs text-muted">Quota</dt><dd className="font-medium">{r.quotaName}</dd></div>
        <div><dt className="text-xs text-muted">Fare</dt><dd className="font-medium">₹{(r.totalFarePaise / 100).toLocaleString("en-IN")}</dd></div>
        <div><dt className="text-xs text-muted">Chart</dt><dd className={`font-medium ${r.chart.prepared ? "text-emerald-700" : ""}`}>{cancelled ? "—" : r.chart.prepared ? "Prepared" : `Not prepared · ${timeIST(r.chart.at)}`}</dd></div>
      </dl>
      <div className="overflow-x-auto border-t border-slate-100">
        <table className="w-full text-sm">
          <thead className="bg-canvas text-left text-xs text-muted">
            <tr><th className="px-5 py-2">Passenger</th><th className="px-3 py-2">Booking status</th><th className="px-3 py-2">Current status</th><th className="px-3 py-2">Coach / berth</th></tr>
          </thead>
          <tbody>
            {r.passengers.map((p) => (
              <tr key={p.no} className="border-t border-slate-100">
                <td className="px-5 py-2.5">Passenger {p.no} <span className="text-xs text-muted">· {p.age} yrs</span></td>
                <td className="px-3 py-2.5 font-mono text-xs">{p.bookingStatus}</td>
                <td className="px-3 py-2.5"><span className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold ring-1 ${statusTone(p.currentStatus)}`}>{p.currentStatus}</span></td>
                <td className="px-3 py-2.5 text-xs">{p.coach ? `${p.coach}${p.berth ? ` / ${p.berth}` : ""}${p.berthType ? ` ${p.berthType}` : ""}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 px-5 py-3 text-xs text-muted">
        <span>{cancelled ? "This ticket was cancelled." : r.chart.prepared ? "The chart is prepared: these are the final coach and berth details." : "RAC and waitlisted passengers move up automatically as berths free up. The chart is prepared 4 hours before departure."}</span>
        {!cancelled && <Link className="font-semibold text-royal-700 hover:underline" to={`/tracking/trains/${r.trainNumber}/${r.startDate}`}>Track this train →</Link>}
      </div>
    </section>
  );
}

export function PnrStatusPage() {
  useDocumentTitle("PNR status");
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
      <PageHeader title="PNR status" subtitle="Check a Surya Travels train ticket by its 10-digit PNR, or any booking by its reference." />
      <Tabs className="mb-4" value={tab} onChange={(v) => { setTab(v); setError(null); setResult(null); setPnrResult(null); }} tabs={[{ value: "pnr", label: "PNR status" }, { value: "ref", label: "Booking reference" }]} />
      <form onSubmit={lookup} className="card space-y-4 p-5" noValidate>
        {tab === "pnr" ? (
          <TextInput label="10-digit PNR" placeholder="e.g. 4821930576" inputMode="numeric" autoComplete="off" maxLength={10} value={pnr} onChange={(e) => setPnr(e.target.value.replace(/\D/g, "").slice(0, 10))} hint="Printed at the top of your e-ticket and in your booking email." />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextInput label="Booking reference" placeholder="e.g. STT-7K4M9Q2X" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} required />
            <TextInput label="Email or mobile used for booking" value={contact} onChange={(e) => setContact(e.target.value)} required />
          </div>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <Button type="submit" loading={busy} icon={<Search className="size-4" />} disabled={tab === "pnr" ? pnr.length !== 10 : !ref || !contact}>Check status</Button>
      </form>
      {tab === "pnr" && pnrResult && <PnrCard r={pnrResult} />}
      {tab === "ref" && result && (
        <section className="card mt-6 p-5" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-semibold">{result.mode === "train" ? <Train className="size-4" /> : <Bus className="size-4" />}{result.reference}</h2>
            <div className="flex gap-2"><StatusBadge status={result.status} /><StatusBadge status={result.paymentStatus} />{result.isDemo && <DemoBadge />}</div>
          </div>
          {result.pnr && <p className="mt-2 text-sm">PNR <b className="font-mono">{formatPnr(result.pnr)}</b></p>}
          <p className="mt-3 text-sm">
            {result.mode === "train"
              ? `${result.journey.trainNumber} ${result.journey.trainName} · ${result.journey.fromName} (${result.journey.from}) ${result.journey.departure} → ${result.journey.toName} (${result.journey.to}) ${result.journey.arrival} · ${result.journey.classCode}`
              : `${result.journey.operatorName} · ${result.journey.fromCity} ${result.journey.departure} → ${result.journey.toCity} ${result.journey.arrival} · ${result.journey.seatCount} seat(s)`}
          </p>
          <p className="text-sm text-muted">{formatDateIST(String(result.journey.journeyDate))}</p>
          <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
            {result.passengers.map((p) => <li key={p.index} className="rounded bg-canvas px-3 py-1.5">Passenger {p.index}: <b>{p.status}</b></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}

export function HelpPage() {
  useDocumentTitle("Help & support");
  const { user } = useAuth();
  const { data: settings } = useAsync(getPublicSettings, []);
  const [form, setForm] = useState({ subject: "", message: "", category: "booking", bookingReference: "" });
  const [state, setState] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (form.subject.trim().length < 3 || form.message.trim().length < 10) return setState({ kind: "error", text: "Please add a subject and a message of at least 10 characters." });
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
      setState({ kind: "success", text: "Your request has been submitted. Our support team will respond in your Surya Travels notifications." });
    } catch (err) {
      setState({ kind: "error", text: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container-page py-8">
      <PageHeader title="Help & support" subtitle="Answers to common questions and a way to reach our team." />
      <div className="grid gap-6 lg:grid-cols-[1fr_24rem]">
        <section>
          <h2 className="flex items-center gap-2 text-lg font-semibold"><CircleHelp className="size-5 text-muted" /> Frequently asked questions</h2>
          <FaqList />
        </section>
        <aside className="space-y-4" id="contact">
          <div className="card p-5 text-sm">
            <h2 className="font-semibold">Contact support</h2>
            <dl className="mt-3 space-y-1.5">
              <div className="flex justify-between gap-3"><dt className="text-muted">Email</dt><dd>{settings?.support.email ?? "—"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Phone</dt><dd>{settings?.support.phone ?? "—"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Hours</dt><dd className="text-right">{settings?.support.hours ?? "—"}</dd></div>
            </dl>
          </div>
          <form onSubmit={submit} className="card space-y-3 p-5" noValidate>
            <h2 className="font-semibold">Raise a support request</h2>
            {!user ? (
              <p className="text-sm text-muted"><Link to="/login" state={{ from: { pathname: "/help" } }} className="font-semibold text-royal-700">Sign in</Link> to raise a request so we can link it to your bookings.</p>
            ) : (
              <>
                <div>
                  <label htmlFor="cat" className="label">Topic</label>
                  <select id="cat" className="input" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}>
                    <option value="booking">Booking</option><option value="payment">Payment</option><option value="refund">Refund</option><option value="account">Account</option><option value="other">Other</option>
                  </select>
                </div>
                <TextInput label="Booking reference (optional)" value={form.bookingReference} onChange={(e) => setForm((f) => ({ ...f, bookingReference: e.target.value }))} />
                <TextInput label="Subject" value={form.subject} maxLength={120} onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))} required />
                <div>
                  <label htmlFor="msg" className="label">Message</label>
                  <textarea id="msg" className="input min-h-28" maxLength={2000} value={form.message} onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))} />
                </div>
                {state && <Alert kind={state.kind}>{state.text}</Alert>}
                <Button type="submit" block loading={busy}>Submit request</Button>
              </>
            )}
          </form>
        </aside>
      </div>
    </div>
  );
}

const POLICY_TITLES = { terms: "Terms & conditions", cancellation: "Cancellation & refund policy", privacy: "Privacy policy" } as const;

export function PolicyPage() {
  const { policy = "terms" } = useParams();
  const key = (policy in POLICY_TITLES ? policy : "terms") as keyof typeof POLICY_TITLES;
  useDocumentTitle(POLICY_TITLES[key]);
  const { data, loading } = useAsync(getPublicSettings, []);
  return (
    <div className="container-page max-w-3xl py-8">
      <PageHeader title={POLICY_TITLES[key]} />
      {loading ? <Spinner /> : data?.policies?.[key] ? (
        <article className="card whitespace-pre-line p-6 text-sm leading-relaxed">{data.policies[key]}</article>
      ) : (
        <EmptyState icon={<FileText className="size-6" />} title="Not published yet">The Surya Travels team has not published this policy yet.</EmptyState>
      )}
    </div>
  );
}

export function NotFoundPage() {
  useDocumentTitle("Page not found");
  return (
    <div className="container-page py-16">
      <EmptyState title="We couldn't find that page" action={<Link to="/"><Button>Go to homepage</Button></Link>}>The link may be broken or the page may have moved.</EmptyState>
    </div>
  );
}
