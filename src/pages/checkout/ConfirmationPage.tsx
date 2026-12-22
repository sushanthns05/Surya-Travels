import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { clsx } from "clsx";
import QRCode from "qrcode";
import { CheckCircle2, Download, Home, Printer, Ticket, XCircle, Clock, Undo2 } from "lucide-react";
import { Alert, Button, DemoBadge, EmptyState, Modal, Money, Spinner, StatusBadge } from "@/components/common/ui";
import { FareSummary } from "@/components/booking/FareSummary";
import { canCancelSome, CancelPassengers, travelling } from "@/components/booking/CancelPassengers";
import { LogoMark } from "@/components/common/Logo";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAsync } from "@/hooks/useAsync";
import { customerApi, errorMessage } from "@/services/api";
import { watchBooking, type Booking } from "@/services/bookings";
import { getPublicSettings } from "@/services/content";
import { downloadTicketPdf } from "@/utils/ticketPdf";
import { formatPnr, idProofLine, ticketCheckUrl } from "@shared/ticketPdf";
import { GENDER_LABEL } from "@/utils/bookingText";
import { formatDateIST, formatDateTimeIST, formatDuration, formatINR, QUOTA_NAMES, type Quota } from "@shared";

export function ConfirmationPage() {
  const { bookingId = "" } = useParams();
  const [booking, setBooking] = useState<Booking | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [qr, setQr] = useState<string>("");
  const [pdfBusy, setPdfBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const { data: settings } = useAsync(getPublicSettings, []);
  useDocumentTitle(booking ? `Booking ${booking.reference}` : "Booking");

  useEffect(() => watchBooking(bookingId, (b, e) => { setBooking(b); setErr(e ?? null); }), [bookingId]);
  useEffect(() => {
    const reference = booking?.reference;
    const pnr = booking?.pnr ?? null;
    if (reference) QRCode.toDataURL(ticketCheckUrl({ reference, pnr }), { margin: 1, width: 200 }).then(setQr).catch(() => setQr(""));
  }, [booking?.reference, booking?.pnr]);

  if (booking === undefined) return <Spinner label="Loading booking" className="py-24" />;
  if (!booking) return <div className="container-page py-10"><EmptyState icon={<Ticket className="size-6" />} title="Booking not found">{err ?? "This booking does not exist or you do not have access to it."}</EmptyState></div>;

  const b = booking;
  const j = b.journey;
  const confirmed = b.status === "CONFIRMED";
  const upcoming = j.departureEpoch > Date.now();

  const pdf = async () => {
    setPdfBusy(true);
    try {
      await downloadTicketPdf(b, settings ? { email: settings.support.email, phone: settings.support.phone } : null);
    } finally {
      setPdfBusy(false);
    }
  };

  const testPay = !b.isDemo && b.payment?.provider === "demo";
  return (
    <div className="container-page max-w-4xl py-6">
      <div className="no-print">
        {confirmed ? (
          <Alert kind="success" title={`Booking confirmed${b.isDemo ? " (demo)" : testPay ? " · test payment" : ""}`} className="mb-4">
            {b.pnr ? <>Your PNR is <b className="font-mono">{formatPnr(b.pnr)}</b> (booking reference <b>{b.reference}</b>). </> : <>Your Surya Travels booking reference is <b>{b.reference}</b>. </>}{b.isDemo ? "This is a demo booking from simulated inventory — it is not valid for travel and no railway PNR or operator ticket was issued." : "Keep this reference handy for support."}
          {testPay && <> This pre-launch test booking was not charged and is not valid for travel.</>}
          </Alert>
        ) : b.status === "PENDING_PAYMENT" ? (
          <Alert kind="warning" title="Payment pending" className="mb-4">This booking is awaiting payment. <Link className="font-semibold underline" to={`/payment/${b.id}`}>Complete payment</Link></Alert>
        ) : b.status === "CANCELLED" ? (
          <Alert kind="info" title="Booking cancelled" className="mb-4">
            Cancelled on {b.cancellation ? formatDateTimeIST(b.cancellation.at) : "—"}.{" "}
            {b.refund ? <>Refund of <b>{formatINR(b.refund.amountPaise)}</b>: <b>{b.refund.status.toLowerCase()}</b>{b.isDemo ? " (simulated)" : ""}. A refund is shown as complete once it has been sent to the account you paid from.</> : "No refund was applicable."}
          </Alert>
        ) : (
          <Alert kind="error" title={`Booking ${b.status.toLowerCase()}`} className="mb-4">{b.failureReason ?? "This booking was not completed."}</Alert>
        )}
        {confirmed && !!b.partialCancellations?.length && (
          <Alert kind="info" title="Some passengers were cancelled" className="mb-4">
            {b.partialCancellations.flatMap((c) => c.passengers.map((i) => b.passengers[i]?.name)).filter(Boolean).join(", ")} can no longer travel on this ticket. The other passengers are still booked.
            {b.refund && <> Latest refund of <b>{formatINR(b.refund.amountPaise)}</b>: <b>{b.refund.status.toLowerCase()}</b>.</>}
          </Alert>
        )}
        <div className="mb-4 flex flex-wrap gap-2">
          {confirmed && <Button onClick={pdf} loading={pdfBusy} icon={<Download className="size-4" />}>Download PDF</Button>}
          {confirmed && <Button variant="outline" onClick={() => window.print()} icon={<Printer className="size-4" />}>Print ticket</Button>}
          <Link to="/account/bookings"><Button variant="outline" icon={<Ticket className="size-4" />}>My bookings</Button></Link>
          <Link to="/"><Button variant="ghost" icon={<Home className="size-4" />}>Home</Button></Link>
          {confirmed && upcoming && <Button variant="danger" className="sm:ml-auto" onClick={() => setCancelOpen(true)} icon={<XCircle className="size-4" />}>Cancel booking</Button>}
        </div>
      </div>

      <article className="card print-area relative overflow-hidden" aria-label="E-ticket">
        {testPay && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
            <span className="-rotate-[30deg] select-none text-[4rem] font-black tracking-widest text-amber-600/10 sm:text-[6rem]">TEST PAYMENT</span>
          </div>
        )}
        {b.isDemo && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
            <span className="-rotate-[30deg] select-none text-[4.5rem] font-black tracking-widest text-red-600/10 sm:text-[6.5rem]">DEMO BOOKING</span>
          </div>
        )}
        <header className="flex items-center justify-between bg-navy-900 px-5 py-4 text-white">
          <div className="flex items-center gap-3"><LogoMark className="size-9" /><div><p className="font-extrabold tracking-wide">SURYA TRAVELS</p><p className="text-xs text-white/70">{b.mode === "train" ? "Train" : "Bus"} e-ticket</p></div></div>
          <div className="text-right">
            {b.pnr ? <><p className="text-xs text-white/70">PNR</p><p className="font-mono text-lg font-bold tracking-wider">{formatPnr(b.pnr)}</p><p className="font-mono text-[11px] text-white/60">Ref {b.reference}</p></> : <><p className="text-xs text-white/70">Booking reference</p><p className="font-mono text-lg font-bold">{b.reference}</p></>}
          </div>
        </header>
        <div className="relative grid gap-6 p-5 sm:grid-cols-[1fr_auto]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={b.status} />
              <StatusBadge status={b.paymentStatus} label={`Payment: ${b.paymentStatus.replace(/_/g, " ").toLowerCase()}`} />
              {b.isDemo && <DemoBadge label="Demo · not valid for travel" />}
            </div>
            <div>
              <h1 className="text-lg font-bold">{b.mode === "train" ? `${j.trainNumber} · ${j.trainName}` : j.operatorName}</h1>
              <p className="text-sm text-muted">{b.mode === "train" ? `${j.classCode} — ${j.className}${j.quota && j.quota !== "GN" ? ` · ${QUOTA_NAMES[j.quota as Quota] ?? j.quota} quota` : ""}` : `${j.busName} · ${j.fleetNo}`}</p>
              {b.mode === "train" && <Link to={`/trains/${j.trainId}/running?date=${j.startDate}`} className="mt-1 inline-flex text-sm font-semibold text-royal-700 hover:underline print:hidden">Track live running status →</Link>}
              {b.mode === "bus" && <Link to={`/buses/${j.busId}/running?date=${j.journeyDate}`} className="mt-1 inline-flex text-sm font-semibold text-royal-700 hover:underline print:hidden">Track your bus live →</Link>}
            </div>
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl bg-canvas p-4">
              <div><p className="text-xl font-bold tabular-nums">{j.departure}</p><p className="text-sm">{b.mode === "train" ? `${j.fromName} (${j.from})` : j.fromCity}</p><p className="text-xs text-muted">{formatDateIST(j.journeyDate)}</p></div>
              <div className="text-center text-xs text-muted"><Clock className="mx-auto mb-1 size-4" />{formatDuration(j.durationMin)}</div>
              <div className="text-right"><p className="text-xl font-bold tabular-nums">{j.arrival}</p><p className="text-sm">{b.mode === "train" ? `${j.toName} (${j.to})` : j.toCity}</p><p className="text-xs text-muted">{formatDateIST(new Date(j.arrivalEpoch + 330 * 60000).toISOString().slice(0, 10))}</p></div>
            </div>
            {b.mode === "bus" && (
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div><dt className="text-muted">Boarding</dt><dd className="font-medium">{j.boardingPoint.time} · {j.boardingPoint.name}</dd></div>
                <div><dt className="text-muted">Dropping</dt><dd className="font-medium">{j.droppingPoint.time} · {j.droppingPoint.name}</dd></div>
              </dl>
            )}
          </div>
          {qr && (
            <figure className="mx-auto text-center">
              <img src={qr} alt={`QR code to verify booking ${b.reference}`} className="size-36 rounded-lg border border-line" />
              <figcaption className="mt-1 text-[0.7rem] text-muted">Scan to verify booking</figcaption>
            </figure>
          )}
        </div>
        <div className="relative overflow-x-auto px-5">
          <table className="table-base min-w-[30rem]">
            <thead><tr><th>#</th><th>Passenger</th><th>Age</th><th>Gender</th>{b.mode === "train" && <th>Booking status</th>}<th>{b.mode === "train" ? "Current status / coach / berth" : "Seat"}</th></tr></thead>
            <tbody>
              {b.passengers.map((p, i) => (
                <tr key={i} className={clsx(p.allocation?.status === "CAN" && "text-muted line-through")}>
                  <td>{i + 1}</td>
                  <td className="font-medium">{p.name}</td>
                  <td>{p.age}</td>
                  <td>{GENDER_LABEL[p.gender] ?? p.gender}</td>
                  {b.mode === "train" && <td className="text-muted">{p.allocation?.bookingLabel ?? p.allocation?.label ?? "—"}</td>}
                  <td className={clsx(p.allocation?.status === "WL" && "text-amber-700", p.allocation?.status === "RAC" && "text-amber-700", "font-medium")}>{b.mode === "train" ? `${p.allocation?.label ?? "—"}${b.isDemo ? " (simulated)" : ""}` : p.seatId}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {confirmed && <p className="mt-3 text-xs text-muted">{idProofLine(b)}</p>}
          {b.mode === "train" && b.passengers.some((p) => p.allocation?.status === "RAC" || p.allocation?.status === "WL") && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {b.chartPrepared || b.status !== "CONFIRMED"
                ? "The chart has been prepared. RAC passengers travel sharing a berth."
                : "RAC and waitlisted passengers move up automatically when others cancel, and we notify you at every step. The chart is prepared 4 hours before departure: RAC passengers travel sharing a berth, and a ticket that is still fully waitlisted is cancelled and refunded, minus ₹60 per passenger."}
            </p>
          )}
        </div>
        <div className="relative grid gap-6 p-5 sm:grid-cols-2">
          <FareSummary fare={b.fare} title="Fare" />
          <div className="text-sm">
            <h2 className="font-semibold">Details</h2>
            <dl className="mt-3 space-y-2">
              <div className="flex justify-between gap-3"><dt className="text-muted">Booked on</dt><dd>{b.createdAt ? formatDateTimeIST(b.createdAt.toMillis()) : "—"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">Contact</dt><dd className="truncate">{b.contact.email} · {b.contact.phone}</dd></div>
              {b.payment && <div className="flex justify-between gap-3"><dt className="text-muted">Payment ref</dt><dd className="truncate font-mono text-xs">{b.payment.paymentId}</dd></div>}
              {b.providerRef && <div className="flex justify-between gap-3"><dt className="text-muted">Provider ref</dt><dd className="font-mono text-xs">{b.providerRef}</dd></div>}
            </dl>
            <p className="mt-4 text-xs text-muted">Cancellation charges depend on the time left before departure; convenience fee and GST are non-refundable. See the <Link to="/policies/cancellation" className="text-royal-700">cancellation policy</Link>. Support: {settings?.support.email ?? "via Help & Support"}.</p>
          </div>
        </div>
      </article>
      <CancelDialog open={cancelOpen} onClose={() => setCancelOpen(false)} booking={b} />
    </div>
  );
}

interface CancelQuote {
  allowed: boolean;
  reason?: string;
  refundPaise: number;
  refundPercent?: number;
  cancellationChargePaise?: number;
  nonRefundablePaise?: number;
  totalPaidPaise?: number;
  hoursBeforeDeparture?: number;
}

export function CancelDialog({ open, onClose, booking }: { open: boolean; onClose: () => void; booking: Booking }) {
  const [quote, setQuote] = useState<CancelQuote | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ refundPaise: number; whole: boolean } | null>(null);
  const [selected, setSelected] = useState<number[]>([]);
  const everyone = travelling(booking);
  const whole = selected.length === everyone.length;
  const choose = canCancelSome(booking);
  useEffect(() => {
    if (!open) return;
    setDone(null);
    setSelected(everyone);
    // Start from everyone each time the dialog opens; later changes come from the tick boxes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, booking.id]);
  const picked = selected.join(",");
  useEffect(() => {
    if (!open || done) return;
    setQuote(null);
    setError(null);
    if (!picked) return;
    let stale = false;
    customerApi<CancelQuote>("quoteCancellation", { bookingId: booking.id, ...(whole ? {} : { passengers: picked.split(",").map(Number) }) })
      .then((r) => !stale && setQuote(r))
      .catch((e) => !stale && setError(errorMessage(e)));
    return () => {
      stale = true;
    };
  }, [open, done, booking.id, picked, whole]);

  const confirm = async () => {
    if (reason.trim().length < 3) return setError("Please tell us briefly why you are cancelling.");
    setBusy(true);
    setError(null);
    try {
      const r = await customerApi<{ refundPaise: number }>("cancelBooking", { bookingId: booking.id, reason: reason.trim(), ...(whole ? {} : { passengers: selected }) });
      setDone({ refundPaise: r.refundPaise, whole });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={done ? (done.whole ? "Booking cancelled" : "Passengers cancelled") : `Cancel booking ${booking.reference}?`}
      footer={done ? <Button onClick={onClose}>Close</Button> : <><Button variant="outline" onClick={onClose}>Keep booking</Button><Button variant="danger" onClick={confirm} loading={busy} disabled={!quote?.allowed} icon={<Undo2 className="size-4" />}>{whole ? "Confirm cancellation" : `Cancel ${selected.length || ""} passenger${selected.length === 1 ? "" : "s"}`}</Button></>}
    >
      {done ? (
        <div className="text-center">
          <CheckCircle2 className="mx-auto size-10 text-green-600" />
          <p className="mt-2 text-sm">{done.whole ? "Your booking has been cancelled" : "The selected passengers have been cancelled (the others are still booked)"}{done.refundPaise > 0 ? <> and a refund of <b>{formatINR(done.refundPaise)}</b> is <b>pending</b>. You'll be notified when it has been sent.</> : ". No refund is applicable."}</p>
          {booking.isDemo && <p className="mt-2 text-xs text-muted">Demo booking: the refund workflow is simulated and no real money is involved.</p>}
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          {choose && <CancelPassengers booking={booking} selected={selected} onChange={setSelected} disabled={busy} />}
          {!selected.length ? <p className="text-muted">Select at least one passenger to cancel.</p> : !quote ? (
            error ? <Alert kind="error">{error}</Alert> : <Spinner label="Calculating refund" />
          ) : !quote.allowed ? (
            <Alert kind="warning">{quote.reason}</Alert>
          ) : (
            <>
          <p>Departure is in about <b>{Math.floor(quote.hoursBeforeDeparture ?? 0)} hours</b>, so <b>{quote.refundPercent}%</b> of the fare is refundable under the cancellation policy.</p>
          <dl className="space-y-1.5 rounded-lg bg-canvas p-3">
            <div className="flex justify-between"><dt>{whole ? "Total paid" : "Paid for these passengers"}</dt><dd><Money paise={quote.totalPaidPaise ?? booking.fare.totalPaise} /></dd></div>
            <div className="flex justify-between text-muted"><dt>Cancellation charges</dt><dd>− <Money paise={quote.cancellationChargePaise ?? 0} /></dd></div>
            {whole && <div className="flex justify-between text-muted"><dt>Non-refundable fee & GST</dt><dd>− <Money paise={quote.nonRefundablePaise ?? 0} /></dd></div>}
            <div className="flex justify-between border-t border-line pt-1.5 font-semibold"><dt>Estimated refund</dt><dd><Money paise={quote.refundPaise} /></dd></div>
          </dl>
          <div>
            <label htmlFor="cancel-reason" className="label">Reason for cancellation</label>
            <textarea id="cancel-reason" className="input min-h-20" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </div>
          <p className="text-xs text-muted">This cannot be undone. Cancelled seats are released to other travellers immediately.</p>
          {error && <Alert kind="error">{error}</Alert>}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
