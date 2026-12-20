import { useState, type FormEvent } from "react";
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
  mode: "train" | "bus";
  status: string;
  paymentStatus: string;
  isDemo: boolean;
  journey: Record<string, string | number>;
  passengers: { index: number; status: string }[];
}

export function PnrStatusPage() {
  useDocumentTitle("PNR / booking status");
  const [params] = useSearchParams();
  const [tab, setTab] = useState<"surya" | "rail">("surya");
  const [ref, setRef] = useState(params.get("ref") ?? "");
  const [contact, setContact] = useState("");
  const [pnr, setPnr] = useState("");
  const [result, setResult] = useState<LookupResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const lookup = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      if (tab === "surya") setResult(await publicApi<LookupResult>("lookupBooking", { reference: ref.trim(), contact: contact.trim() }));
      else await publicApi("lookupRailPnr", { pnr: pnr.trim() });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container-page max-w-3xl py-8">
      <PageHeader title="PNR & booking status" subtitle="Check the status of a Surya Travels booking." />
      <Tabs className="mb-4" value={tab} onChange={(v) => { setTab(v); setError(null); setResult(null); }} tabs={[{ value: "surya", label: "Surya Travels booking" }, { value: "rail", label: "Railway PNR" }]} />
      <form onSubmit={lookup} className="card space-y-4 p-5" noValidate>
        {tab === "surya" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <TextInput label="Booking reference" placeholder="e.g. STB-7K4M9Q2X" value={ref} onChange={(e) => setRef(e.target.value.toUpperCase())} required />
            <TextInput label="Email or mobile used for booking" value={contact} onChange={(e) => setContact(e.target.value)} required />
          </div>
        ) : (
          <>
            <TextInput label="10-digit railway PNR" inputMode="numeric" maxLength={10} value={pnr} onChange={(e) => setPnr(e.target.value.replace(/\D/g, ""))} />
            <Alert kind="info">Railway PNR enquiry requires an authorised Indian Railways data partner, which is not yet connected. Surya Travels never shows made-up PNR results.</Alert>
          </>
        )}
        {error && <Alert kind="error">{error}</Alert>}
        <Button type="submit" loading={busy} icon={<Search className="size-4" />} disabled={tab === "surya" ? !ref || !contact : pnr.length !== 10}>Check status</Button>
      </form>
      {result && (
        <section className="card mt-6 p-5" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-semibold">{result.mode === "train" ? <Train className="size-4" /> : <Bus className="size-4" />}{result.reference}</h2>
            <div className="flex gap-2"><StatusBadge status={result.status} /><StatusBadge status={result.paymentStatus} />{result.isDemo && <DemoBadge />}</div>
          </div>
          <p className="mt-3 text-sm">
            {result.mode === "train"
              ? `${result.journey.trainNumber} ${result.journey.trainName} · ${result.journey.fromName} (${result.journey.from}) ${result.journey.departure} → ${result.journey.toName} (${result.journey.to}) ${result.journey.arrival} · ${result.journey.classCode}`
              : `${result.journey.operatorName} · ${result.journey.fromCity} ${result.journey.departure} → ${result.journey.toCity} ${result.journey.arrival} · ${result.journey.seatCount} seat(s)`}
          </p>
          <p className="text-sm text-muted">{formatDateIST(String(result.journey.journeyDate))}</p>
          <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
            {result.passengers.map((p) => <li key={p.index} className="rounded bg-canvas px-3 py-1.5">Passenger {p.index}: <b>{p.status}</b></li>)}
          </ul>
          {result.isDemo && <p className="mt-3 text-xs text-muted">Demo booking — statuses are simulated and not valid for travel.</p>}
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
