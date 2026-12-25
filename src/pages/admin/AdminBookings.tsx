import { useEffect, useState } from "react";
import { canCancelSome, CancelPassengers, travelling } from "@/components/booking/CancelPassengers";
import { collection, doc, getDoc, orderBy, query, where, type QueryConstraint } from "@/services/store";
import { Download, Eye, Search } from "lucide-react";
import { Alert, Button, DemoBadge, Modal, Money, PageHeader, Spinner, StatusBadge, TextInput } from "@/components/common/ui";
import { db } from "@/services/store";
import { adminApi, errorMessage } from "@/services/api";
import type { Booking } from "@/services/bookings";
import { bookingTitle, downloadText, GENDER_LABEL, toCsv } from "@/utils/bookingText";
import { CLAIM_REASON_LABELS, FAMILY_RELATION_LABELS, formatDateIST, formatDateTimeIST, formatINR, ID_PROOF_LABELS } from "@shared";
import { useCanEdit } from "./AdminApp";
import { AdminSection, LoadMore, TableWrap, tsToMillis, usePagedQuery } from "./adminCommon";

const STATUSES = ["", "PENDING_PAYMENT", "CONFIRMED", "CANCELLED", "EXPIRED", "FAILED"];

export function AdminBookings() {
  const [mode, setMode] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [ref, setRef] = useState("");
  const [sortAsc, setSortAsc] = useState(false);
  const [viewing, setViewing] = useState<string | null>(null);

  const list = usePagedQuery<Omit<Booking, "id">>(
    () => {
      const c: QueryConstraint[] = [];
      if (ref) return query(collection(db, "bookings"), where(/^\d{10}$/.test(ref) ? "pnr" : "reference", "==", ref));
      if (mode) c.push(where("mode", "==", mode));
      if (status) c.push(where("status", "==", status));
      c.push(orderBy("createdAt", sortAsc ? "asc" : "desc"));
      return query(collection(db, "bookings"), ...c);
    },
    [mode, status, ref, sortAsc],
    25,
  );

  const exportCsv = () => {
    const rows = list.items.map((b) => ({
      reference: b.reference,
      pnr: b.pnr ?? "",
      createdAt: tsToMillis(b.createdAt) ? new Date(tsToMillis(b.createdAt)!).toISOString() : "",
      customerEmail: b.contact.email,
      mode: b.mode,
      journey: bookingTitle(b),
      journeyDate: b.journey.journeyDate,
      passengers: b.passengers.length,
      status: b.status,
      paymentStatus: b.paymentStatus,
      amountINR: (b.fare.totalPaise / 100).toFixed(2),
      demo: b.isDemo ? "yes" : "no",
    }));
    downloadText(`surya-bookings-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows));
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Bookings" subtitle="All customer bookings. Test bookings made before launch are marked and never involved real money." actions={<Button variant="outline" icon={<Download className="size-4" />} onClick={exportCsv} disabled={!list.items.length}>Export CSV ({list.items.length})</Button>} />
      <div className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[1fr_10rem_12rem_10rem]">
        <form onSubmit={(e) => { e.preventDefault(); setRef(/^\d{3}-\d{7}$/.test(search.trim()) ? search.trim().replace("-", "") : search.trim().toUpperCase()); }} className="flex items-end gap-2">
          <TextInput label="Booking reference or PNR" placeholder="STT-XXXXXXXX or 10-digit PNR" value={search} onChange={(e) => { setSearch(e.target.value); if (!e.target.value) setRef(""); }} />
          <Button type="submit" variant="outline" icon={<Search className="size-4" />} aria-label="Search by reference or PNR" />
        </form>
        <label className="text-sm"><span className="label">Transport</span><select className="input" value={mode} onChange={(e) => setMode(e.target.value)} disabled={!!ref}><option value="">All</option><option value="train">Train</option><option value="bus">Bus</option></select></label>
        <label className="text-sm"><span className="label">Status</span><select className="input" value={status} onChange={(e) => setStatus(e.target.value)} disabled={!!ref}>{STATUSES.map((s) => <option key={s} value={s}>{s ? s.replace(/_/g, " ") : "All"}</option>)}</select></label>
        <label className="text-sm"><span className="label">Sort</span><select className="input" value={sortAsc ? "asc" : "desc"} onChange={(e) => setSortAsc(e.target.value === "asc")} disabled={!!ref}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select></label>
      </div>
      <AdminSection title="Results">
        {list.error ? <div className="p-4"><Alert kind="error">{list.error}</Alert></div> : list.loading && !list.items.length ? <Spinner /> : !list.items.length ? <p className="p-6 text-center text-sm text-muted">No bookings match these filters.</p> : (
          <>
            <TableWrap>
              <table className="table-base min-w-[64rem]">
                <thead><tr><th>Reference</th><th>Customer</th><th>Type</th><th>Journey</th><th>Booked on</th><th>Payment</th><th>Status</th><th className="text-right">Amount</th><th /></tr></thead>
                <tbody>
                  {list.items.map((b) => (
                    <tr key={b.id}>
                      <td className="font-mono text-xs font-semibold">{b.reference} {b.isDemo && <DemoBadge />}{b.pnr && <div className="font-normal text-muted">PNR {b.pnr}</div>}</td>
                      <td className="max-w-[12rem] truncate text-xs">{b.contact.email}</td>
                      <td className="capitalize">{b.mode}</td>
                      <td className="max-w-[16rem] text-xs"><p className="truncate">{bookingTitle(b)}</p><p className="text-muted">{formatDateIST(b.journey.journeyDate)}</p></td>
                      <td className="whitespace-nowrap text-xs">{tsToMillis(b.createdAt) ? formatDateTimeIST(tsToMillis(b.createdAt)!) : "—"}</td>
                      <td><StatusBadge status={b.paymentStatus} /></td>
                      <td><StatusBadge status={b.status} /></td>
                      <td className="text-right"><Money paise={b.fare.totalPaise} /></td>
                      <td><Button size="sm" variant="ghost" icon={<Eye className="size-4" />} onClick={() => setViewing(b.id)}>View</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <LoadMore hasMore={list.hasMore} loading={list.loading} onClick={() => void list.loadMore()} />
          </>
        )}
      </AdminSection>
      {viewing && <BookingDetails id={viewing} onClose={() => setViewing(null)} onChanged={() => void list.reload()} />}
    </div>
  );
}

interface Quote { allowed: boolean; reason?: string; refundPaise: number; refundPercent?: number; totalPaidPaise?: number }

/** Approve or reject a customer's UPI payment (UTR) so the ticket is confirmed or released. */
export function UpiReview({ b, onDone, compact }: { b: Booking; onDone: (msg: string) => void | Promise<void>; compact?: boolean }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const utr = (b as Booking & { upiUtr?: string }).upiUtr;
  if (!utr || b.status === "CONFIRMED" || b.status === "CANCELLED" || (b.paymentStatus as string) !== "AWAITING_VERIFICATION") return null;
  const act = async (decision: "approve" | "reject") => {
    if (decision === "approve" && !confirm(`Approve ${formatINR(b.fare.totalPaise)} with UTR ${utr} for ${b.reference}? Only approve after the money shows in Surya Travels' account.`)) return;
    if (decision === "reject" && note.trim().length < 3) return setError("Enter why the payment is rejected (the customer sees this).");
    setBusy(decision);
    setError(null);
    try {
      const r = await adminApi<{ status: string }>("reviewUpiPayment", { bookingId: b.id, decision, ...(note.trim() ? { note: note.trim() } : {}) });
      await onDone(
        decision === "approve"
          ? r.status === "CONFIRMED"
            ? `Payment approved. ${b.reference} is confirmed and the customer has been notified.`
            : `Payment approved, but ${b.reference} is ${r.status}: berths were no longer available, so a full refund is pending under Refunds.`
          : `Payment rejected for ${b.reference}. The customer has 15 minutes to send a correct UTR.`,
      );
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className={compact ? "space-y-2" : "space-y-2 rounded-lg border border-sun-500/40 bg-sun-50/60 p-3"}>
      {!compact && <h3 className="font-semibold">UPI payment awaiting verification</h3>}
      <p className="text-sm">
        UTR <b className="font-mono">{utr}</b> · amount <b>{formatINR(b.fare.totalPaise)}</b>. Check Surya Travels' bank or UPI app for this credit before approving.
      </p>
      <TextInput label="Note (required to reject; shown to the customer)" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. No credit found for this UTR" />
      <div className="flex gap-2">
        <Button size="sm" loading={busy === "approve"} disabled={!!busy} onClick={() => act("approve")}>Approve and confirm ticket</Button>
        <Button size="sm" variant="outline" loading={busy === "reject"} disabled={!!busy} onClick={() => act("reject")}>Reject</Button>
      </div>
      {error && <Alert kind="error">{error}</Alert>}
    </div>
  );
}

export function BookingDetails({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const canEdit = useCanEdit();
  const [b, setB] = useState<Booking | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  /** Passengers to cancel; null means everyone still travelling. */
  const [picked, setPicked] = useState<number[] | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  const load = () =>
    getDoc(doc(db, "bookings", id))
      .then((s) => setB(s.exists() ? ({ id: s.id, ...(s.data() as Omit<Booking, "id">) }) : null))
      .catch((e) => setError(errorMessage(e)));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [id]);

  const everyone = b ? travelling(b) : [];
  const partial = picked !== null && picked.length < everyone.length;
  const some = partial ? { passengers: picked } : {};

  const review = async () => {
    setError(null);
    try { setQuote(await adminApi<Quote>("adminQuoteCancellation", { bookingId: id, ...some })); } catch (e) { setError(errorMessage(e)); }
  };
  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await adminApi<{ refundPaise: number }>("adminCancelBooking", { bookingId: id, reason, ...some });
      setDone(`${partial ? "Passengers cancelled; the others are still booked" : "Booking cancelled"}. ${r.refundPaise > 0 ? `Refund of ${formatINR(r.refundPaise)} recorded as PENDING — process it under Refunds.` : "No refund is due."}`);
      setQuote(null);
      setPicked(null);
      await load();
      onChanged();
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <Modal open size="lg" onClose={onClose} title={b ? `Booking ${b.reference}` : "Booking"}>
      {!b ? (error ? <Alert kind="error">{error}</Alert> : <Spinner />) : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap gap-2"><StatusBadge status={b.status} /><StatusBadge status={b.paymentStatus} />{b.isDemo && <DemoBadge label="Demo booking" />}{b.refund && <StatusBadge status={b.refund.status} label={`Refund ${b.refund.status}`} />}</div>
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            <div><dt className="text-xs text-muted">Journey</dt><dd>{bookingTitle(b)}</dd></div>
            <div><dt className="text-xs text-muted">Date</dt><dd>{formatDateIST(b.journey.journeyDate)} · departs {b.journey.departure}</dd></div>
            <div><dt className="text-xs text-muted">Customer contact</dt><dd>{b.contact.email} · {b.contact.phone}</dd></div>
            <div><dt className="text-xs text-muted">Customer UID</dt><dd className="truncate font-mono text-xs">{b.uid}</dd></div>
            <div><dt className="text-xs text-muted">Provider reference</dt><dd className="font-mono text-xs">{b.providerRef ?? "—"}</dd></div>
            <div><dt className="text-xs text-muted">Photo ID (checked on board)</dt><dd>{b.idProof ? `${ID_PROOF_LABELS[b.idProof.type]} ending ${b.idProof.last4} · ${b.passengers[b.idProof.passenger]?.name ?? ""}` : "—"}</dd></div>
            <div><dt className="text-xs text-muted">Payment</dt><dd>{b.payment ? `${b.payment.provider} · ${b.payment.paymentId}` : "—"}</dd></div>
          </dl>
          <table className="table-base">
            <thead><tr><th>#</th><th>Name</th><th>Age</th><th>Gender</th><th>{b.mode === "bus" ? "Seat" : "Allocation"}</th></tr></thead>
            <tbody>{b.passengers.map((p, i) => <tr key={i}><td>{i + 1}</td><td>{p.name}</td><td>{p.age}</td><td>{GENDER_LABEL[p.gender]}</td><td>{b.mode === "bus" ? p.seatId : p.allocation?.label ?? "—"}</td></tr>)}</tbody>
          </table>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-canvas p-3 text-xs sm:grid-cols-4">
            <span>Base <Money paise={b.fare.basePaise} /></span><span>Fees <Money paise={b.fare.convenienceFeePaise + b.fare.taxPaise} /></span><span>Discount −<Money paise={b.fare.discountPaise} /></span>{b.insurance && <span>Insurance ({b.insurance.company}) <Money paise={b.insurance.totalPaise} /></span>}<b>Total <Money paise={b.fare.totalPaise} /></b>
          </div>
          {canEdit && <UpiReview b={b} onDone={async (text) => { setDone(text); await load(); onChanged(); }} />}
          {b.refund && <RefundControls b={b} canEdit={canEdit} onDone={async (text, ok) => { if (ok) { setError(null); setDone(text); } else { setDone(null); setError(text); } await load(); onChanged(); }} />}
          <ResendMessages b={b} onDone={async (text, ok) => { if (ok) { setError(null); setDone(text); } else { setDone(null); setError(text); } await load(); }} />
          {b.journey.boardAt && <Alert kind="info" title="Boarding station changed">Boards at {b.journey.boardAt.name} ({b.journey.boardAt.code}) on {formatDateIST(b.journey.boardAt.date)} at {b.journey.boardAt.departure}.</Alert>}
          {b.transfer && <Alert kind="info" title="Ticket transferred">{formatDateTimeIST(b.transfer.at)}: {b.transfer.passengers.map((p) => `${p.fromName} to ${p.toName} (${FAMILY_RELATION_LABELS[p.relation].toLowerCase()})`).join(", ")}.</Alert>}
          {b.claim && <Alert kind={b.claim.status === "PENDING" ? "warning" : "info"} title={`Refund claim: ${b.claim.status.toLowerCase()}`}>{CLAIM_REASON_LABELS[b.claim.reason]}, {formatDateTimeIST(b.claim.at)}.{b.claim.note ? ` ${b.claim.note}` : ""}{b.claim.status === "PENDING" ? " Decide it in Refund claims." : ""}</Alert>}
          {b.partialCancellations?.map((c) => (
            <Alert key={c.at} kind="info" title="Passengers cancelled">{formatDateTimeIST(c.at)} by {c.byRole ?? "system"}: {c.passengers.map((i) => b.passengers[i]?.name).join(", ")}. {c.reason}. Refund {formatINR(c.refundPaise)}.</Alert>
          ))}
          {b.cancellation && <Alert kind="info" title="Cancellation">{formatDateTimeIST(b.cancellation.at)} by {b.cancellation.byRole}: {b.cancellation.reason}. Refund {formatINR(b.cancellation.refundPaise)} ({b.cancellation.refundPercent}%).</Alert>}
          {done && <Alert kind="success">{done}</Alert>}
          {error && <Alert kind="error">{error}</Alert>}
          {canEdit && (b.status === "CONFIRMED" || b.status === "PENDING_PAYMENT") && (
            <div className="rounded-lg border border-line p-3">
              <h3 className="font-semibold">Cancellation review</h3>
              {canCancelSome(b) && <div className="mt-2"><CancelPassengers booking={b} selected={picked ?? everyone} onChange={(x) => { setPicked(x); setQuote(null); }} disabled={busy} /></div>}
              {!quote ? <Button className="mt-2" size="sm" variant="outline" disabled={picked?.length === 0} onClick={review}>Review cancellation</Button> : (
                <div className="mt-2 space-y-2">
                  <p>{quote.allowed ? <>Refund per policy: <b>{formatINR(quote.refundPaise)}</b> ({quote.refundPercent}% of fare). {b.freeCancel && quote.refundPercent === 100 ? "The ticket was moved to another train by Surya, so everything paid is refunded." : "Convenience fee and taxes are non-refundable."}</> : <>Policy: {quote.reason}</>}</p>
                  <TextInput label="Reason (shared with customer and audited)" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <Button size="sm" variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={cancel}>{partial ? `Cancel ${picked!.length} passenger${picked!.length === 1 ? "" : "s"}` : "Cancel booking"}</Button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

type Delivery = { email: string; error: string | null; at?: number; attempts?: number };
const DELIVERY_TEXT: Record<string, string> = { SENT: "sent", DISABLED: "not sent: email is not set up yet (it will go automatically once it is)", FAILED: "failed" };
export const deliveryText = (r: Delivery) =>
  `Email ${DELIVERY_TEXT[r.email] ?? r.email}${r.error ? ` (${r.error})` : ""}${r.email === "FAILED" && (r.attempts ?? 0) < 8 ? ". Retrying automatically" : ""}`;

/** Shows what was emailed for a booking and lets any admin send the ticket or chart status again. */
function ResendMessages({ b, onDone }: { b: Booking; onDone: (msg: string, ok: boolean) => void | Promise<void> }) {
  type Kind = "ticket" | "chart" | "cancellation" | "refund";
  const [busy, setBusy] = useState<Kind | null>(null);
  const delivery = (b as Booking & { delivery?: Record<string, Delivery> }).delivery ?? {};
  const refund = (b as Booking & { refund?: { status?: string } | null }).refund;
  const refundDone = refund?.status === "SUCCESSFUL" || refund?.status === "FAILED";
  if (b.status !== "CONFIRMED" && b.status !== "CANCELLED" && !Object.keys(delivery).length) return null;
  const NAMES: Record<Kind, string> = { ticket: "Ticket", chart: "Chart status", cancellation: "Cancellation", refund: "Refund" };
  const send = async (kind: Kind) => {
    setBusy(kind);
    try {
      const r = await adminApi<Delivery | { skipped: string }>("resendBookingMessage", { bookingId: b.id, kind });
      if ("skipped" in r) await onDone(r.skipped, false);
      else await onDone(`${NAMES[kind]} email to ${b.contact.email}: ${deliveryText(r)}.`, r.email === "SENT");
    } catch (e) {
      await onDone(errorMessage(e), false);
    } finally {
      setBusy(null);
    }
  };
  const labels: Record<string, string> = { ticket: "Ticket", chart: "Chart status", notConfirmed: "Not confirmed", cancellation: "Cancellation", partialCancellation: "Passenger cancelled", claim: "Claim not approved", refund: "Refund" };
  return (
    <div className="rounded-lg border border-line p-3 text-sm">
      <h3 className="font-semibold">Emails</h3>
      <p className="mt-0.5 text-xs text-muted">Emails go automatically: the ticket when the booking is confirmed, the chart status 4 hours before departure, the cancellation when it is cancelled, and the refund email when the refund is sent. Use these buttons only to send again.</p>
      {Object.keys(delivery).length ? (
        <ul className="mt-1 space-y-0.5 text-xs text-muted">
          {Object.entries(delivery).map(([k, r]) => (
            <li key={k}><b className="text-ink">{labels[k] ?? k}:</b> {deliveryText(r)}{r.at ? ` · ${formatDateTimeIST(r.at)}` : ""}</li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-xs text-muted">Nothing sent yet.</p>
      )}
      {b.status === "CONFIRMED" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" loading={busy === "ticket"} onClick={() => send("ticket")}>Send ticket email</Button>
          {b.mode === "train" && <Button size="sm" variant="outline" loading={busy === "chart"} disabled={!b.chartPrepared} title={b.chartPrepared ? undefined : "Available once the chart is prepared (4 hours before departure)"} onClick={() => send("chart")}>Send chart email</Button>}
          {!!b.partialCancellations?.length && <Button size="sm" variant="outline" loading={busy === "cancellation"} onClick={() => send("cancellation")}>Send passenger cancellation email</Button>}
        </div>
      )}
      {b.status === "CANCELLED" && (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" loading={busy === "cancellation"} onClick={() => send("cancellation")}>Send cancellation email</Button>
          {refund && <Button size="sm" variant="outline" loading={busy === "refund"} disabled={!refundDone} title={refundDone ? undefined : "Available once the refund is marked sent (or failed)"} onClick={() => send("refund")}>Send refund email</Button>}
        </div>
      )}
    </div>
  );
}

/**
 * Refund of a cancelled booking, with the admin's controls: change the amount before it is sent, record a UPI or
 * counter refund with its reference, or start and check a Razorpay refund.
 */
function RefundControls({ b, canEdit, onDone }: { b: Booking; canEdit: boolean; onDone: (msg: string, ok: boolean) => void | Promise<void> }) {
  const r = b.refund!;
  const [busy, setBusy] = useState<string | null>(null);
  const [utr, setUtr] = useState("");
  const [amount, setAmount] = useState((r.amountPaise / 100).toFixed(2));
  const [why, setWhy] = useState("");
  const provider = (b as Booking & { payment?: { provider?: string; paymentId?: string } | null }).payment?.provider ?? "";
  const manual = provider === "upi_direct" || provider === "counter";
  const open = r.status === "PENDING" || r.status === "FAILED" || r.status === "PROCESSING";
  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(action);
    try {
      const res = await adminApi<{ status: string }>("updateRefund", { refundId: r.refundId, action, ...extra });
      await onDone(action === "set_amount" ? `Refund amount set to ${formatINR(Math.round(Number(amount) * 100))}.` : `Refund for ${b.reference} is now ${res.status.toLowerCase()}.`, true);
      setUtr("");
      setWhy("");
    } catch (e) {
      await onDone(errorMessage(e), false);
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="rounded-lg border border-line p-3 text-sm">
      <h3 className="font-semibold">Refund</h3>
      <p className="mt-1 text-xs text-muted">
        <b className="text-ink">{formatINR(r.amountPaise)}</b> of {formatINR(b.fare.totalPaise)} paid · {r.status.toLowerCase()}
        {manual ? ` · paid by ${provider === "counter" ? "counter" : "UPI"}${(b as Booking & { payment?: { paymentId?: string } }).payment?.paymentId ? ` (${String((b as Booking & { payment?: { paymentId?: string } }).payment?.paymentId).replace(/^upi_/, "UTR ")})` : ""}` : provider ? ` · ${provider}` : ""}
      </p>
      {canEdit && open && (
        <div className="mt-2 space-y-2">
          {(r.status === "PENDING" || r.status === "FAILED") && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs">Refund amount (₹)<input type="number" min={0} step="0.01" max={b.fare.totalPaise / 100} value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-0.5 block w-28 rounded border border-line px-2 py-1" /></label>
              <label className="flex-1 text-xs">Reason<input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. goodwill full refund" className="mt-0.5 block w-full rounded border border-line px-2 py-1" /></label>
              <Button size="sm" variant="outline" loading={busy === "set_amount"} disabled={Math.round(Number(amount) * 100) === r.amountPaise || why.trim().length < 3} onClick={() => act("set_amount", { amountPaise: Math.round(Number(amount) * 100), note: why.trim() })}>Change amount</Button>
            </div>
          )}
          {manual ? (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex-1 text-xs">{provider === "counter" ? "How it was refunded (UTR or \"cash at …\")" : "12-digit UTR of the refund you sent"}<input value={utr} onChange={(e) => setUtr(e.target.value)} className="mt-0.5 block w-full rounded border border-line px-2 py-1 font-mono" /></label>
              <Button size="sm" loading={busy === "mark_successful"} disabled={!utr.trim()} onClick={() => act("mark_successful", { note: utr.trim() })}>Mark refund sent</Button>
              {r.status !== "PROCESSING" && <Button size="sm" variant="outline" loading={busy === "mark_processing"} onClick={() => act("mark_processing")}>Mark processing</Button>}
              <Button size="sm" variant="outline" loading={busy === "mark_failed"} onClick={() => act("mark_failed")}>Mark failed</Button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {(r.status === "PENDING" || r.status === "FAILED") && <Button size="sm" loading={busy === "initiate"} onClick={() => act("initiate")}>Start refund</Button>}
              {r.status === "PROCESSING" && <Button size="sm" variant="outline" loading={busy === "sync"} onClick={() => act("sync")}>Check status</Button>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
