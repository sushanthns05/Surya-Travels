import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { Check, RefreshCw, X } from "lucide-react";
import { Alert, Badge, Button, Modal, Money, PageHeader, SelectInput, Spinner, StatusBadge, Tabs, TextInput } from "@/components/common/ui";
import { useAuth } from "@/contexts/AuthContext";
import { useAsync } from "@/hooks/useAsync";
import { errorMessage } from "@/services/api";
import { aviation, listAirlines, listAirports, type ReferenceInfo } from "@/services/flights";
import { formatDateTimeIST, formatINR } from "@shared";
import { FLIGHT_STATUS_LABELS, type FlightBookingStatus, type FlightBookingView, type FlightConfig } from "@shared/flights";
import { useCanEdit } from "./AdminApp";
import { AdminSection, TableWrap } from "./adminCommon";
import { AdminSuryaAirline } from "./AdminSuryaAirline";

type Tab = "surya" | "overview" | "bookings" | "passengers" | "money" | "live" | "directory" | "usage" | "reports" | "log" | "settings";
interface Settings { salesEnabled: boolean; rates: Record<string, { rate: number; setAt: number }>; rateMaxAgeHours: number; marginPercent: number; serviceFeePaise: number }
interface Usage { provider: string; date: string; calls: number; errors: number; microUsd: number; ops: Record<string, number> }
interface Overview { config: FlightConfig; settings: Settings; reference: ReferenceInfo; environment: Record<string, boolean>; channels: { email: string | null; payment: string }; counts: Record<string, number>; todayUsage: Usage[]; budgetUsd: number }
interface Row { id: string; reference: string; status: FlightBookingStatus; paymentStatus: string; airline: string; route: string; departEpoch: number; passengers: number; totalPaise: number; airlinePnr: string | null; ticketed: boolean; createdAt: number; email: string; upiUtr: string | null; fareExpiresAt: number }
const TABS: { value: Tab; label: string; ops?: boolean }[] = [{ value: "overview", label: "Overview" }, { value: "surya", label: "Surya Airlines" }, { value: "bookings", label: "Bookings" }, { value: "passengers", label: "Passengers" }, { value: "money", label: "Payments and refunds", ops: true }, { value: "live", label: "Live flights and status" }, { value: "directory", label: "Airlines and airports" }, { value: "usage", label: "API usage" }, { value: "reports", label: "Reports" }, { value: "log", label: "Notices, cases and audit" }, { value: "settings", label: "Settings" }];
const when = (t: number) => (t ? formatDateTimeIST(t) : "—");

function Load<T>({ op, data, children }: { op: string; data?: unknown; children: (v: T, reload: () => Promise<void>) => ReactNode }) {
  const r = useAsync(() => aviation<T>(op, data), [op, JSON.stringify(data)]);
  if (r.error) return <Alert kind="error">{r.error}</Alert>;
  return r.data ? <>{children(r.data, r.refresh)}</> : <Spinner />;
}
function Table({ head, rows, empty }: { head: string[]; rows: ReactNode[][]; empty: string }) {
  if (!rows.length) return <p className="p-6 text-center text-sm text-muted">{empty}</p>;
  return <TableWrap><table className="table-base min-w-[44rem]"><thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, n) => <td key={n}>{c}</td>)}</tr>)}</tbody></table></TableWrap>;
}

export function AdminAviation() {
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(params.has("booking") ? "bookings" : params.get("tab") === "surya" ? "surya" : "overview");
  const canEdit = useCanEdit();
  return (
    <div className="space-y-4">
      <PageHeader title="Aviation Management" subtitle="Surya Airlines' own flights, and flights of other airlines. A booking becomes confirmed only when the airline's order exists." />
      <Tabs value={tab} onChange={setTab} tabs={TABS.filter((t) => !t.ops || canEdit)} />
      {tab === "overview" && <Load<Overview> op="getAviationOverview">{(d) => <OverviewTab d={d} open={setTab} />}</Load>}
      {tab === "surya" && <AdminSuryaAirline />}
      {tab === "bookings" && <Bookings />}
      {tab === "passengers" && <Passengers />}
      {tab === "money" && <MoneyTab onApprove={(id) => { setParams({ booking: id }, { replace: true }); setTab("bookings"); }} />}
      {tab === "live" && <AdminSection title="Live flights and status"><div className="space-y-3 p-4 text-sm"><p>Staff use the same live pages as customers, so everyone sees the same data and no extra calls are paid for.</p><div className="flex flex-wrap gap-2"><Link to="/flights/live"><Button variant="outline">Open the live tracker</Button></Link><Link to="/flights/status"><Button variant="outline">Open flight status</Button></Link></div><p className="text-muted">Booked flights are watched automatically from 24 hours before departure. What passengers were told is in "Notices, cases and audit".</p></div></AdminSection>}
      {tab === "directory" && <Directory />}
      {tab === "usage" && <Load<{ budgetUsd: number; days: Usage[] }> op="getAviationUsage">{(d) => <AdminSection title={`API usage (daily limit for FlightAware: $${d.budgetUsd})`}><p className="px-4 pt-3 text-xs text-muted">Costs are estimates from the price list. The provider's bill is what counts.</p><Table empty="No calls yet." head={["Day", "Provider", "Calls", "Errors", "Estimated cost", "By kind"]} rows={d.days.map((u) => [u.date, u.provider, u.calls, u.errors, u.provider === "flightaware" ? `$${(u.microUsd / 1e6).toFixed(3)}` : "Billed per order", Object.entries(u.ops).map(([k, n]) => `${k}: ${n}`).join(", ")])} /></AdminSection>}</Load>}
      {tab === "reports" && <Reports />}
      {tab === "log" && <LogTab />}
      {tab === "settings" && <Load<Overview> op="getAviationOverview">{(d, reload) => <SettingsTab s={d.settings} reload={reload} />}</Load>}
    </div>
  );
}

function OverviewTab({ d, open }: { d: Overview; open: (t: Tab) => void }) {
  const yes = (on: boolean) => (on ? <Badge tone="green"><Check className="size-3" />Set</Badge> : <Badge tone="amber"><X className="size-3" />Not set</Badge>);
  return (
    <div className="space-y-4">
      {d.counts.needsReview! > 0 && <Alert kind="error" title={`${d.counts.needsReview} paid booking(s) without a clear airline answer`}><button className="font-semibold underline" onClick={() => open("bookings")}>Open bookings</button></Alert>}
      {d.counts.paymentReview! > 0 && <Alert kind="warning" title={`${d.counts.paymentReview} UPI payment(s) to check`}>Fares expire quickly, so check these first. <button className="font-semibold underline" onClick={() => open("bookings")}>Open bookings</button></Alert>}
      {d.counts.airlineCancelled! > 0 && <Alert kind="error" title={`${d.counts.airlineCancelled} booking(s) cancelled by the airline, refund not decided`}>Find what the supplier returns, then open the booking (status Cancelled) and settle it.</Alert>}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{([["All bookings", "total"], ["Confirmed", "confirmed"], ["Payments to check", "paymentReview"], ["Need review", "needsReview"], ["Cancelled", "cancelled"]] as const).map(([l, k]) => <div key={k} className="card p-4"><p className="text-xs text-muted">{l}</p><p className="text-2xl font-bold tabular-nums">{d.counts[k]}</p></div>)}</div>
      <div className="grid gap-4 lg:grid-cols-2">
        <AdminSection title="Provider configuration"><dl className="divide-y divide-line px-4 text-sm">
          {([["Flight booking", d.config.booking.provider ? `${d.config.booking.provider}${d.config.booking.testMode ? " (test mode, staff only)" : ""}` : "Not configured"], ["Customers can book", d.config.booking.canBook ? "Yes" : (d.config.booking.reason ?? "No")], ["Live tracking", d.config.tracking.provider ?? "Not configured"], ["Map", d.config.map.provider === "mapbox" ? "Mapbox (indoor maps where available)" : "OpenFreeMap"], ["Payments", d.channels.payment === "razorpay" ? "Razorpay" : "Direct UPI, checked by staff"], ["Email", d.channels.email ?? "Not configured"]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-2"><dt className="text-muted">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}
          {Object.entries(d.environment).map(([k, on]) => <div key={k} className="flex justify-between gap-4 py-2"><dt className="font-mono text-xs">{k}</dt><dd>{yes(on)}</dd></div>)}
        </dl></AdminSection>
        <AdminSection title="Still to set up" actions={<Button size="sm" onClick={() => open("surya")}>Add Surya flights</Button>}><div className="space-y-3 p-4 text-sm">{!d.config.setup.length ? <p>Everything is set up.</p> : d.config.setup.map((s) => <div key={s.feature}><p className="font-semibold">{s.feature}</p><ol className="ml-5 list-decimal space-y-1 text-muted">{s.steps.map((x) => <li key={x} className="break-words">{x}</li>)}</ol></div>)}</div></AdminSection>
      </div>
    </div>
  );
}

function Bookings() {
  const [status, setStatus] = useState("");
  const [text, setText] = useState("");
  const [page, setPage] = useState(0);
  const [params, setParams] = useSearchParams();
  const open = params.get("booking");
  const setOpen = (id: string | null) => setParams(id ? { booking: id } : {}, { replace: true });
  const [n, setN] = useState(0);
  const canEdit = useCanEdit();
  return (
    <AdminSection title="Flight bookings" actions={<Button size="sm" variant="outline" icon={<RefreshCw className="size-4" />} onClick={() => setN((x) => x + 1)}>Refresh</Button>}>
      <div className="grid gap-3 p-4 sm:grid-cols-2"><TextInput label="Reference, PNR, name or email" value={text} onChange={(e) => { setText(e.target.value); setPage(0); }} /><SelectInput label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }} options={[{ value: "", label: "All" }, ...Object.entries(FLIGHT_STATUS_LABELS).map(([value, label]) => ({ value, label }))]} /></div>
      <Load<{ total: number; bookings: Row[] }> key={n} op="listAviationBookings" data={{ page, ...(status ? { status } : {}), ...(text ? { text } : {}) }}>{(d) => <>
        <Table empty="No flight bookings." head={["Reference", "Airline and route", "Departs", "People", "Total", "PNR", "Status"]} rows={d.bookings.map((b) => [<button key="r" className="font-mono text-xs font-semibold text-royal-700" onClick={() => setOpen(b.id)}>{b.reference}</button>, <>{b.airline}<span className="block text-xs text-muted">{b.route}</span></>, when(b.departEpoch), b.passengers, <Money key="m" paise={b.totalPaise} />, b.airlinePnr ?? "—", <BookingStatus key="s" b={b} onApprove={canEdit ? () => setOpen(b.id) : undefined} />])} />
        {d.total > 25 && <div className="flex justify-between p-3"><Button size="sm" variant="outline" disabled={!page} onClick={() => setPage((p) => p - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={(page + 1) * 25 >= d.total} onClick={() => setPage((p) => p + 1)}>Next</Button></div>}
      </>}</Load>
      <Modal open={!!open} onClose={() => { setOpen(null); setN((x) => x + 1); }} title="Flight booking" size="xl">{open && <Detail id={open} />}</Modal>
    </AdminSection>
  );
}
/** A payment sent by UPI waits for staff, so the list shows its reference and the way to approve it. */
function BookingStatus({ b, onApprove }: { b: Row; onApprove?: () => void }) {
  if (b.status !== "PAYMENT_REVIEW") return <StatusBadge status={b.status} label={FLIGHT_STATUS_LABELS[b.status]} />;
  return <div className="space-y-1.5"><Badge tone="amber">Payment to approve</Badge>{b.upiUtr && <p className="text-xs text-muted">UTR <span className="font-mono">{b.upiUtr}</span></p>}{onApprove && <Button size="sm" onClick={onApprove}>Approve payment</Button>}</div>;
}
interface DetailData { booking: FlightBookingView; supplier: { orderId: string | null; live: boolean; orderAttempt: { at: number } | null; review: { code: string; requestId: string | null } | null; syncedAt: number | null }; payments: { provider: string; amountPaise: number; status: string; utr: string | null; paymentId: string }[]; refunds: { id: string; amountPaise: number; status: string; reason: string }[]; notices: { news: string; email: string; at: number }[] }
function Detail({ id }: { id: string }) {
  const canEdit = useCanEdit();
  const r = useAsync(() => aviation<DetailData>("getAviationBooking", { id }), [id]);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<{ quoteId: string; refundPaise: number } | null>(null);
  const act = async (name: string, work: () => Promise<string>) => {
    setBusy(name);
    setMsg(null);
    try { setMsg({ kind: "success", text: await work() }); await r.refresh(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(""); }
  };
  if (r.error) return <Alert kind="error">{r.error}</Alert>;
  if (!r.data) return <Spinner />;
  const { booking: b, supplier: s } = r.data;
  const label = (x: string) => FLIGHT_STATUS_LABELS[x as FlightBookingStatus] ?? x;
  const waiting = b.status === "PAYMENT_REVIEW" ? r.data.payments.find((p) => p.status === "AWAITING_VERIFICATION") : undefined;
  const review = (decision: "approve" | "reject") => act(decision, async () => {
    const x = await aviation<{ status: string }>("reviewFlightUpi", { id, decision, ...(decision === "reject" && note.trim() ? { note: note.trim() } : {}) });
    return `Payment ${decision === "approve" ? "approved" : "rejected"}. Booking: ${label(x.status)}.`;
  });
  return (
    <div className="space-y-4 text-sm">
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <div className="flex flex-wrap gap-x-8 gap-y-2"><p><b>{b.reference}</b></p><StatusBadge status={b.status} label={label(b.status)} /><p>PNR: <b>{b.airlinePnr ?? "none yet"}</b></p><p>Total: <b><Money paise={b.fare.totalPaise} /></b></p><p>{b.contact.email} · {b.contact.phone}</p></div>
      {b.status === "PAYMENT_REVIEW" && (
        <section className="rounded-lg border border-amber-300 bg-amber-50 p-4" aria-label="Approve payment">
          <h3 className="font-semibold">Has this payment arrived?</h3>
          <p className="mt-1">Look in the bank account for <b>{formatINR(b.fare.totalPaise)}</b> with UTR <b className="font-mono">{waiting?.utr ?? "not found"}</b>. Approve only if both match exactly.</p>
          {canEdit ? <>
            <p className="mb-3 mt-1 text-muted">Approving books the seats and issues the ticket at once. If the seats can no longer be booked, a full refund is opened.</p>
            <TextInput label="Note (sent to the customer if you reject)" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button loading={busy === "approve"} disabled={!!busy} onClick={() => { if (window.confirm(`Has ${formatINR(b.fare.totalPaise)} with UTR ${waiting?.utr ?? "?"} arrived in the bank account?`)) void review("approve"); }}>Approve payment</Button>
              <Button variant="outline" loading={busy === "reject"} disabled={!!busy} onClick={() => { if (window.confirm("Reject this payment? The customer is told that it was not found.")) void review("reject"); }}>Reject payment</Button>
            </div>
          </> : <p className="mt-1 text-muted">Only an operations admin or super admin can approve it.</p>}
        </section>
      )}
      <ul className="list-disc pl-5">{b.offer.slices.flatMap((x) => x.segments).map((g) => <li key={g.id}>{g.flightNumber} {g.from.iata} {g.departLocal.replace("T", " ")} to {g.to.iata} {g.arriveLocal.replace("T", " ")}</li>)}</ul>
      <Table empty="" head={["Passenger", "Type", "Passport", "E-ticket"]} rows={b.passengers.map((p) => [p.name, p.type, p.document ?? "—", p.ticketNumber ?? "—"])} />
      <p className="text-muted">Airline order: {s.orderId ?? "none"} · Sent: {s.orderAttempt ? when(s.orderAttempt.at) : "not yet"} · Last checked: {s.syncedAt ? when(s.syncedAt) : "—"}{s.review && ` · Answer: ${s.review.code}${s.review.requestId ? ` (${s.review.requestId})` : ""}`}</p>
      <Table empty="No payments." head={["Payment", "Amount", "Status", "UTR or ID"]} rows={r.data.payments.map((p) => [p.provider, <Money key="a" paise={p.amountPaise} />, p.status, p.utr ?? p.paymentId])} />
      {r.data.refunds.length > 0 && <Table empty="" head={["Refund", "Amount", "Status", ""]} rows={r.data.refunds.map((x) => [x.reason.replace(/_/g, " ").toLowerCase(), <Money key="a" paise={x.amountPaise} />, x.status, <Link key="l" className="text-royal-700" to="/admin/refunds">Open refunds</Link>])} />}
      {r.data.notices.length > 0 && <p className="text-xs text-muted">Notices: {r.data.notices.map((x) => `${x.news} (${when(x.at)}, email ${x.email.toLowerCase()})`).join("; ")}</p>}
      {b.failureReason && <Alert kind="warning">{b.failureReason}</Alert>}
      {canEdit && b.status === "CANCELLED" && s.review?.code === "cancelled_by_airline" && (
        <div className="rounded-lg border border-line p-4"><p className="mb-2">The airline cancelled this trip itself. Check what is returned (for other airlines, in the Duffel dashboard), then enter the refund for the customer (0 closes the case without one).{b.fare.insurancePaise > 0 && ` Include the travel insurance premium of ${formatINR(b.fare.insurancePaise, { decimals: true })}.`}</p><div className="grid gap-3 sm:grid-cols-2"><TextInput label="Refund (₹)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /><TextInput label="Reason" value={note} onChange={(e) => setNote(e.target.value)} /></div><Button className="mt-3" loading={busy === "settle"} disabled={!!busy || amount.trim() === "" || !(Number(amount) >= 0) || note.trim().length < 3} onClick={() => void act("settle", async () => { await aviation("resolveFlightBooking", { id, action: "settle", amountPaise: Math.round(Number(amount) * 100), note }); return "Settled."; })}>Settle</Button></div>
      )}
      {canEdit && ["NEEDS_REVIEW", "ORDERING", "CONFIRMED"].includes(b.status) && (
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          <Button variant="outline" loading={busy === "sync"} disabled={!!busy} onClick={() => void act("sync", async () => { const x = await aviation<{ status: string; found: boolean | null }>("resolveFlightBooking", { id, action: "sync" }); return x.found === null ? "The airline provider could not be checked." : x.found ? `The provider has this order. Booking: ${label(x.status)}.` : "The provider has no order for this booking yet."; })}>Check with the airline</Button>
          {b.status === "NEEDS_REVIEW" && <Button variant="danger" loading={busy === "refund"} disabled={!!busy} onClick={() => void act("refund", async () => { await aviation("resolveFlightBooking", { id, action: "refund" }); return "The provider has no order, so a full refund was opened."; })}>Not booked: refund</Button>}
          {b.status === "CONFIRMED" && !quote && <Button variant="outline" loading={busy === "quote"} disabled={!!busy} onClick={() => void act("quote", async () => { const q = await aviation<{ quoteId: string; refundPaise: number }>("quoteAviationCancellation", { id }); setQuote(q); return `The airline would refund ${formatINR(q.refundPaise)}.`; })}>Cancel for the customer</Button>}
          {quote && <Button variant="danger" loading={busy === "cancel"} disabled={!!busy} onClick={() => void act("cancel", async () => { await aviation("cancelAviationBooking", { id, quoteId: quote.quoteId }); setQuote(null); return "Cancelled with the airline."; })}>Cancel and refund {formatINR(quote.refundPaise)}</Button>}
        </div>
      )}
    </div>
  );
}
function Passengers() {
  const [text, setText] = useState("");
  return <AdminSection title="Passengers on confirmed flights"><div className="p-4"><TextInput label="Name or reference" value={text} onChange={(e) => setText(e.target.value)} /></div><Load<{ passengers: { reference: string; name: string; type: string; document: string | null; ticketNumber: string | null; route: string; departEpoch: number }[] }> op="listAviationPassengers" data={text ? { text } : {}}>{(d) => <Table empty="No passengers." head={["Name", "Type", "Reference", "Route", "Departs", "Passport", "E-ticket"]} rows={d.passengers.map((p) => [p.name, p.type, p.reference, p.route, when(p.departEpoch), p.document ?? "—", p.ticketNumber ?? "—"])} />}</Load></AdminSection>;
}
function MoneyTab({ onApprove }: { onApprove: (bookingId: string) => void }) {
  return <Load<{ payments: { reference: string; bookingId: string; provider: string; amountPaise: number; status: string; at: number }[]; refunds: { reference: string; amountPaise: number; status: string; reason: string; at: number }[] }> op="listAviationMoney">{(d) => <div className="space-y-4"><AdminSection title="Flight payments"><Table empty="No payments." head={["When", "Booking", "Provider", "Amount", "Status"]} rows={d.payments.map((p) => [when(p.at), p.reference, p.provider, <Money key="a" paise={p.amountPaise} />, p.status === "AWAITING_VERIFICATION" ? <Button key="s" size="sm" onClick={() => onApprove(p.bookingId)}>Approve payment</Button> : <StatusBadge key="s" status={p.status} />])} /></AdminSection><AdminSection title="Flight refunds" actions={<Link to="/admin/refunds"><Button size="sm" variant="outline">Send refunds</Button></Link>}><Table empty="No refunds." head={["When", "Booking", "Reason", "Amount", "Status"]} rows={d.refunds.map((p) => [when(p.at), p.reference, p.reason.replace(/_/g, " ").toLowerCase(), <Money key="a" paise={p.amountPaise} />, <StatusBadge key="s" status={p.status} />])} /></AdminSection></div>}</Load>;
}
function Directory() {
  const { role } = useAuth();
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const r = useAsync(() => Promise.all([listAirports({ page: 0, ...(text ? { text } : {}) }), listAirlines(text)]), [text]);
  const update = async () => {
    setBusy(true);
    setMsg(null);
    try { const i = await aviation<ReferenceInfo>("importFlightReference", { confirm: "IMPORT" }); setMsg({ kind: "success", text: `Updated: ${i.airports} airports and ${i.airlines} airlines.` }); await r.refresh(); } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(false); }
  };
  const [airports, airlines] = r.data ?? [];
  return (
    <div className="space-y-4">
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <AdminSection title="Airline and airport directory" actions={role === "super_admin" && <Button size="sm" loading={busy} onClick={() => { if (window.confirm("Download the current public lists and use them from now on?")) void update(); }}>Update from the public sources</Button>}><div className="space-y-2 p-4"><TextInput label="Name, city or code" value={text} onChange={(e) => setText(e.target.value)} />{airports && <p className="text-xs text-muted">{airports.info.airports} airports, {airports.info.airlines} airlines. {airports.info.sources.join(", ")}. Updated {when(airports.info.updatedAt)}.</p>}</div></AdminSection>
      {r.error && <Alert kind="error">{r.error}</Alert>}
      {airports && airlines && <div className="grid gap-4 xl:grid-cols-2"><AdminSection title={`Airports (${airports.total})`}><Table empty="No airports." head={["Name", "IATA", "ICAO", "Country", "Time zone"]} rows={airports.airports.map((a) => [a.name, a.iata, a.icao ?? "—", a.country, a.timeZone])} /></AdminSection><AdminSection title="Airlines"><Table empty="No airlines." head={["Name", "IATA", "ICAO", "Country"]} rows={airlines.airlines.slice(0, 30).map((a) => [a.name, a.iata, a.icao ?? "—", a.countryCode ?? "—"])} /></AdminSection></div>}
    </div>
  );
}
function Reports() {
  const [days, setDays] = useState(30);
  const [to] = useState(() => Date.now() + 60_000);
  return (
    <div className="space-y-4"><SelectInput label="Period" value={String(days)} onChange={(e) => setDays(Number(e.target.value))} options={[["1", "Last 24 hours"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["365", "Last year"]].map(([value, label]) => ({ value: value!, label: label! }))} />
      <Load<{ started: number; confirmed: number; soldPaise: number; refundPaise: number; byStatus: Record<string, number>; airlines: { name: string; bookings: number; paise: number }[]; routes: { name: string; bookings: number; paise: number }[] }> op="getAviationReport" data={{ from: to - days * 86_400_000, to }}>{(d) => <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{([["Bookings started", d.started], ["Confirmed by airlines", d.confirmed], ["Sold", formatINR(d.soldPaise)], ["Refunds opened", formatINR(d.refundPaise)]] as const).map(([l, v]) => <div key={l} className="card p-4"><p className="text-xs text-muted">{l}</p><p className="text-xl font-bold tabular-nums">{v}</p></div>)}</div>
        <div className="grid gap-4 lg:grid-cols-3"><AdminSection title="By status"><Table empty="Nothing yet." head={["Status", "Bookings"]} rows={Object.entries(d.byStatus).map(([s, n]) => [FLIGHT_STATUS_LABELS[s as FlightBookingStatus] ?? s, n])} /></AdminSection>{([["By airline", d.airlines], ["By route", d.routes]] as const).map(([t, l]) => <AdminSection key={t} title={t}><Table empty="Nothing yet." head={["Name", "Bookings", "Sold"]} rows={l.map((x) => [x.name, x.bookings, <Money key="m" paise={x.paise} />])} /></AdminSection>)}</div>
      </div>}</Load></div>
  );
}
function LogTab() {
  return <Load<{ audit: { action: string; entityId: string; actor: string | null; role: string | null; note: string | null; at: number }[]; notices: { reference: string; news: string; email: string; at: number }[]; events: { type: string; result: string; at: number }[]; cases: { id: string; subject: string; status: string; reference: string | null; email: string; at: number }[] }> op="getAviationLog">{(d) => <div className="space-y-4">
    <AdminSection title="Support cases about flights" actions={<Link to="/admin/support"><Button size="sm" variant="outline">Answer in Support</Button></Link>}><Table empty="No cases that mention a flight reference (STF-)." head={["When", "Subject", "Reference", "From", "Status"]} rows={d.cases.map((c) => [when(c.at), c.subject, c.reference ?? "—", c.email, <StatusBadge key="s" status={c.status} />])} /></AdminSection>
    <AdminSection title="Notices sent"><Table empty="No notices yet." head={["When", "Booking", "News", "Email"]} rows={d.notices.map((n) => [when(n.at), n.reference, n.news, n.email])} /></AdminSection>
    <AdminSection title="Messages from the airline provider"><Table empty="None yet." head={["When", "Type", "Result"]} rows={d.events.map((e) => [when(e.at), e.type, e.result])} /></AdminSection>
    <AdminSection title="Audit log"><Table empty="No entries, or your role cannot read them." head={["When", "Action", "Record", "By", "Note"]} rows={d.audit.map((a) => [when(a.at), a.action, <span key="i" className="font-mono text-xs">{a.entityId}</span>, `${a.actor ?? "customer"}${a.role ? ` (${a.role})` : ""}`, a.note ?? ""])} /></AdminSection>
  </div>}</Load>;
}
function SettingsTab({ s, reload }: { s: Settings; reload: () => Promise<void> }) {
  const { role } = useAuth();
  const [f, setF] = useState({ salesEnabled: s.salesEnabled, rateMaxAgeHours: String(s.rateMaxAgeHours), marginPercent: String(s.marginPercent), fee: String(s.serviceFeePaise / 100), rates: ["USD", "GBP", "EUR", "AUD"].concat(Object.keys(s.rates).filter((c) => !["USD", "GBP", "EUR", "AUD"].includes(c))).map((c) => ({ c, v: s.rates[c] ? String(s.rates[c].rate) : "" })) });
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const may = role === "super_admin";
  useEffect(() => setMsg(null), [f]);
  const save = async () => {
    setBusy(true);
    try {
      await aviation("updateFlightSettings", { salesEnabled: f.salesEnabled, rateMaxAgeHours: Number(f.rateMaxAgeHours), marginPercent: Number(f.marginPercent), serviceFeePaise: Math.round(Number(f.fee) * 100), rates: Object.fromEntries(f.rates.filter((r) => Number(r.v) > 0).map((r) => [r.c, Number(r.v)])) });
      await reload();
      setMsg({ kind: "success", text: "Saved. The exchange rates count as checked just now." });
    } catch (e) { setMsg({ kind: "error", text: errorMessage(e) }); } finally { setBusy(false); }
  };
  return (
    <AdminSection title="Flight settings"><fieldset disabled={!may} className="space-y-5 p-4">
      {!may && <Alert kind="info">Only a Super Admin can change these.</Alert>}
      <label className="flex gap-2 text-sm font-medium"><input type="checkbox" className="mt-0.5 size-4 accent-royal-600" checked={f.salesEnabled} onChange={(e) => setF({ ...f, salesEnabled: e.target.checked })} />Customers can book and pay for flights</label>
      <div><p className="text-sm font-semibold">Rupees for one unit of the airline's currency</p><p className="mb-2 text-xs text-muted">Type the rate you really pay, including your bank's or Duffel's conversion charge. Selling stops when a rate is older than the limit below.</p><div className="grid gap-3 sm:grid-cols-4">{f.rates.map((r, i) => <TextInput key={r.c} label={r.c} inputMode="decimal" value={r.v} hint={s.rates[r.c] ? `Set ${when(s.rates[r.c]!.setAt)}` : "Not set"} onChange={(e) => setF({ ...f, rates: f.rates.map((x, n) => (n === i ? { ...x, v: e.target.value } : x)) })} />)}</div></div>
      <div className="grid gap-3 sm:grid-cols-3"><TextInput label="Rates are good for (hours)" inputMode="numeric" value={f.rateMaxAgeHours} onChange={(e) => setF({ ...f, rateMaxAgeHours: e.target.value })} /><TextInput label="Margin on fares (%)" inputMode="decimal" value={f.marginPercent} onChange={(e) => setF({ ...f, marginPercent: e.target.value })} /><TextInput label="Service fee per passenger (₹)" inputMode="decimal" value={f.fee} onChange={(e) => setF({ ...f, fee: e.target.value })} /></div>
      {msg && <Alert kind={msg.kind}>{msg.text}</Alert>}
      <Button loading={busy} onClick={() => void save()}>Save</Button>
    </fieldset></AdminSection>
  );
}
