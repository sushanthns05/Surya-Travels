import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { clsx } from "clsx";
import QRCode from "qrcode";
import { CheckCircle2, Download, Home, Printer, Ticket, XCircle, Clock, Undo2 } from "lucide-react";
import { Alert, Button, DemoBadge, EmptyState, Modal, Money, Spinner, StatusBadge } from "@/components/common/ui";
import { InsuranceDetails } from "@/components/booking/InsuranceDetails";
import { FareSummary } from "@/components/booking/FareSummary";
import { canCancelSome, CancelPassengers, travelling } from "@/components/booking/CancelPassengers";
import { OtherWays } from "@/components/trains/OtherWays";
import { TicketChanges } from "@/components/booking/TicketChanges";
import { MealOrders } from "@/components/booking/MealOrders";
import { PushAlerts } from "@/components/common/PushAlerts";
import { CoachStrip } from "@/components/trains/CoachStrip";
import { LogoMark } from "@/components/common/Logo";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useAsync } from "@/hooks/useAsync";
import { customerApi, errorMessage } from "@/services/api";
import { watchBooking, type Booking } from "@/services/bookings";
import { getPublicSettings } from "@/services/content";
import { downloadTicketPdf } from "@/utils/ticketPdf";
import { useResume } from "@/app/newRelease";
import { formatPnr, idProofLine, ticketCheckUrl } from "@shared/ticketPdf";
import { GENDER_LABEL } from "@/utils/bookingText";
import { bookedAs, formatDateIST, formatDateTimeIST, formatINR, insuredNames, QUOTA_NAMES, type Quota } from "@shared";
import { sayDuration, say, tr, useLang } from "@/i18n";

export function ConfirmationPage() {
  useLang();
  const { bookingId = "" } = useParams();
  const [booking, setBooking] = useState<Booking | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [qr, setQr] = useState<string>("");
  const [pdfBusy, setPdfBusy] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const { data: settings } = useAsync(getPublicSettings, []);
  useDocumentTitle(booking ? tr("Booking {0}", booking.reference) : tr("Booking"));

  useEffect(() => watchBooking(bookingId, (b, e) => { setBooking(b); setErr(e ?? null); }), [bookingId]);
  useEffect(() => {
    const reference = booking?.reference;
    const pnr = booking?.pnr ?? null;
    if (reference) QRCode.toDataURL(ticketCheckUrl({ reference, pnr }), { margin: 1, width: 200 }).then(setQr).catch(() => setQr(""));
  }, [booking?.reference, booking?.pnr]);

  useResume(!!booking && !!settings, (what) => (what === `ticket:${booking!.id}` ? void downloadTicketPdf(booking!, { email: settings!.support.email, phone: settings!.support.phone }) : false));

  if (booking === undefined) return <Spinner label={tr("Loading booking")} className="py-24" />;
  if (!booking) return <div className="container-page py-10"><EmptyState icon={<Ticket className="size-6" />} title={tr("Booking not found")}>{err ?? tr("This booking does not exist or you do not have access to it.")}</EmptyState></div>;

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
  const berths = b.passengers.flatMap((p) => (p.allocation?.status === "CNF" && p.allocation.coach ? [`${p.allocation.coach} / ${p.allocation.berth}`] : []));
  const newBerths = berths.length > 0 && <> {tr("Your new berths: {0}.", <b>{berths.join(", ")}</b>)}</>;
  return (
    <div className="container-page max-w-4xl py-6">
      <div className="no-print">
        {confirmed ? (
          <Alert kind="success" title={tr("Booking confirmed{0}", b.isDemo ? " (demo)" : testPay ? tr(" · test payment") : "")} className="mb-4">
            {b.pnr ? <>{tr("Your PNR is {0} (booking reference {1}).", <b className="font-mono">{formatPnr(b.pnr)}</b>, <b>{b.reference}</b>)}</> : <>{tr("Your Surya Travels booking reference is {0}.", <b>{b.reference}</b>)}</>}{" "}{b.isDemo ? tr("This is a demo booking from simulated inventory — it is not valid for travel and no railway PNR or operator ticket was issued.") : tr("Keep this reference handy for support.")}
          {testPay && <>{" "}{tr("This pre-launch test booking was not charged and is not valid for travel.")}</>}
          </Alert>
        ) : b.status === "PENDING_PAYMENT" ? (
          <Alert kind="warning" title={tr("Payment pending")} className="mb-4">{tr("This booking is awaiting payment. {0}", <Link className="font-semibold underline" to={`/payment/${b.id}`}>{tr("Complete payment")}</Link>)}</Alert>
        ) : b.status === "CANCELLED" ? (
          <Alert kind="info" title={tr("Booking cancelled")} className="mb-4">
            {tr("Cancelled on {0}.", b.cancellation ? formatDateTimeIST(b.cancellation.at) : "—")}{" "}
            {b.refund ? <>{tr("Refund of {0}: {1}{2}. A refund is shown as complete once it has been sent to the account you paid from.", <b>{formatINR(b.refund.amountPaise)}</b>, <b>{say(b.refund.status.toLowerCase().replace(/_/g, " "))}</b>, b.isDemo ? tr(" (simulated)") : "")}</> : tr("No refund was applicable.")}
          </Alert>
        ) : (
          <Alert kind="error" title={tr("Booking {0}", b.status.toLowerCase())} className="mb-4">{b.failureReason ?? tr("This booking was not completed.")}</Alert>
        )}
        {confirmed && !!b.partialCancellations?.length && (
          <Alert kind="info" title={tr("Some passengers were cancelled")} className="mb-4">
            {tr("{0} can no longer travel on this ticket. The other passengers are still booked.", b.partialCancellations.flatMap((c) => c.passengers.map((i) => b.passengers[i]?.name)).filter(Boolean).join(", "))}
            {b.refund && <>{tr("Latest refund of {0}: {1}.", <b>{formatINR(b.refund.amountPaise)}</b>, <b>{say(b.refund.status.toLowerCase().replace(/_/g, " "))}</b>)}</>}
          </Alert>
        )}
        <div className="mb-4 flex flex-wrap gap-2">
          {confirmed && <Button onClick={pdf} loading={pdfBusy} icon={<Download className="size-4" />}>{tr("Download PDF")}</Button>}
          {confirmed && <Button variant="outline" onClick={() => window.print()} icon={<Printer className="size-4" />}>{tr("Print ticket")}</Button>}
          <Link to="/account/bookings"><Button variant="outline" icon={<Ticket className="size-4" />}>{tr("My bookings")}</Button></Link>
          <Link to="/"><Button variant="ghost" icon={<Home className="size-4" />}>{tr("Home")}</Button></Link>
          {confirmed && upcoming && <Button variant="danger" className="sm:ml-auto" onClick={() => setCancelOpen(true)} icon={<XCircle className="size-4" />}>{tr("Cancel booking")}</Button>}
        </div>
        {b.transfer && confirmed && (
          <Alert kind="info" title={tr("Ticket transferred")} className="mb-4">{tr("{0}. It can't be transferred again.", b.transfer.passengers.map((p) => tr("{0} travels instead of {1}", p.toName, p.fromName)).join(". "))}</Alert>
        )}
        {b.movedFrom?.reason === "TIMETABLE" && confirmed && (
          <Alert kind="warning" title={tr("Your train has changed")} className="mb-4">{tr("{0} {1} no longer runs after the new train timetable. Your ticket is now on {2}, leaving {3} on {4} at {5}, with confirmed berths. Nothing more is charged.", b.movedFrom.trainNumber, b.movedFrom.trainName, <b>{j.trainNumber} {j.trainName}</b>, j.fromName, formatDateIST(j.journeyDate), <b>{j.departure}</b>)}{newBerths}{b.freeCancel && upcoming && <> {tr("If it doesn't suit you, cancel before it leaves and get back everything you paid.")}</>}</Alert>
        )}
        {b.movedFrom && b.movedFrom.reason !== "TIMETABLE" && confirmed && (
          <Alert kind="success" title={tr("You are now on another train")} className="mb-4">{tr("{0} {1} had no berth for you when its chart was prepared. As you agreed, your ticket is now on {2}, leaving {3} on {4} at {5}, with confirmed berths. Nothing more was charged.", b.movedFrom.trainNumber, b.movedFrom.trainName, <b>{j.trainNumber} {j.trainName}</b>, j.fromName, formatDateIST(j.journeyDate), <b>{j.departure}</b>)}{newBerths}</Alert>
        )}
        {confirmed && upcoming && <PushAlerts offer className="mb-4" />}
        <TicketChanges booking={b} />
        {b.mode === "train" && confirmed && <MealOrders booking={b} />}
        {b.mode === "train" && confirmed && upcoming && !b.chartPrepared && b.passengers.some((p) => p.allocation?.status === "WL") && (
          <OtherWays className="card mb-4 p-4" from={j.from} to={j.to} date={j.journeyDate} trainId={j.trainId} classCode={j.classCode} passengers={travelling(b).length} />
        )}
      </div>

      <article className="card print-area relative overflow-hidden" aria-label={tr("E-ticket")}>
        {testPay && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
            <span className="-rotate-[30deg] select-none text-[4rem] font-black tracking-widest text-amber-600/10 sm:text-[6rem]">{tr("TEST PAYMENT")}</span>
          </div>
        )}
        {b.isDemo && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center" aria-hidden>
            <span className="-rotate-[30deg] select-none text-[4.5rem] font-black tracking-widest text-red-600/10 sm:text-[6.5rem]">{tr("DEMO BOOKING")}</span>
          </div>
        )}
        <header className="flex items-center justify-between bg-navy-900 px-5 py-4 text-white">
          <div className="flex items-center gap-3"><LogoMark className="size-9" /><div><p className="font-extrabold tracking-wide">{tr("SURYA TRAVELS")}</p><p className="text-xs text-white/70">{tr("{0} e-ticket", b.mode === "train" ? tr("Train") : tr("Bus"))}</p></div></div>
          <div className="text-right">
            {b.pnr ? <><p className="text-xs text-white/70">{tr("PNR")}</p><p className="whitespace-nowrap font-mono text-lg font-bold tracking-wider">{formatPnr(b.pnr)}</p><p className="font-mono text-[11px] text-white/60">{tr("Ref {0}", b.reference)}</p></> : <><p className="text-xs text-white/70">{tr("Booking reference")}</p><p className="font-mono text-lg font-bold">{b.reference}</p></>}
          </div>
        </header>
        <div className="relative grid gap-6 p-5 sm:grid-cols-[1fr_auto]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge status={b.status} />
              <StatusBadge status={b.paymentStatus} label={tr("Payment: {0}", say(b.paymentStatus.replace(/_/g, " ").toLowerCase()))} />
              {b.isDemo && <DemoBadge label={tr("Demo · not valid for travel")} />}
            </div>
            <div>
              <h1 className="text-lg font-bold">{b.mode === "train" ? `${j.trainNumber} · ${j.trainName}` : j.operatorName}</h1>
              <p className="text-sm text-muted">{b.mode === "train" ? `${j.classCode} — ${say(j.className)}${j.quota && j.quota !== "GN" ? tr(" · {0} quota", say(QUOTA_NAMES[j.quota as Quota] ?? j.quota)) : ""}${j.currentBooking ? tr(" · Current booking") : ""}` : `${j.busName} · ${j.fleetNo}`}</p>
              {b.mode === "train" && <Link to={`/trains/${j.trainId}/running?date=${j.startDate}`} className="mt-1 inline-flex text-sm font-semibold text-royal-700 hover:underline print:hidden">{tr("Track live running status →")}</Link>}
              {b.mode === "bus" && <Link to={`/buses/${j.busId}/running?date=${j.journeyDate}`} className="mt-1 inline-flex text-sm font-semibold text-royal-700 hover:underline print:hidden">{tr("Track your bus live →")}</Link>}
            </div>
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl bg-canvas p-4">
              <div><p className="text-xl font-bold tabular-nums">{j.departure}</p><p className="text-sm">{b.mode === "train" ? `${j.fromName} (${j.from})` : j.fromCity}</p><p className="text-xs text-muted">{formatDateIST(j.journeyDate)}</p></div>
              <div className="text-center text-xs text-muted"><Clock className="mx-auto mb-1 size-4" />{sayDuration(j.durationMin)}</div>
              <div className="text-right"><p className="text-xl font-bold tabular-nums">{j.arrival}</p><p className="text-sm">{b.mode === "train" ? `${j.toName} (${j.to})` : j.toCity}</p><p className="text-xs text-muted">{formatDateIST(new Date(j.arrivalEpoch + 330 * 60000).toISOString().slice(0, 10))}</p></div>
            </div>
            {b.mode === "train" && j.boardAt && (
              <p className="rounded-lg bg-royal-50 px-3 py-2 text-sm">{tr("Board at {0} on {1} at {2}.", <b>{j.boardAt.name} ({j.boardAt.code})</b>, formatDateIST(j.boardAt.date), <b>{j.boardAt.departure}</b>)}</p>
            )}
            {b.mode === "bus" && (
              <dl className="grid gap-2 text-sm sm:grid-cols-2">
                <div><dt className="text-muted">{tr("Boarding")}</dt><dd className="font-medium">{j.boardingPoint.time} · {j.boardingPoint.name}</dd></div>
                <div><dt className="text-muted">{tr("Dropping")}</dt><dd className="font-medium">{j.droppingPoint.time} · {j.droppingPoint.name}</dd></div>
              </dl>
            )}
          </div>
          {qr && (
            <figure className="mx-auto text-center">
              <img src={qr} alt={tr("QR code to verify booking {0}", b.reference)} className="size-36 rounded-lg border border-line" />
              <figcaption className="mt-1 text-[0.7rem] text-muted">{tr("Scan to verify booking")}</figcaption>
            </figure>
          )}
        </div>
        <div className="relative overflow-x-auto px-5">
          <table className="table-base min-w-[30rem]">
            <thead><tr><th>#</th><th>{tr("Passenger")}</th><th>{tr("Age")}</th><th>{tr("Gender")}</th>{b.mode === "train" && <th>{tr("Booking status")}</th>}<th>{b.mode === "train" ? tr("Current status / coach / berth") : tr("Seat")}</th></tr></thead>
            <tbody>
              {b.passengers.map((p, i) => (
                <tr key={i} className={clsx(p.allocation?.status === "CAN" && "text-muted line-through")}>
                  <td>{i + 1}</td>
                  <td className="font-medium">{p.name}</td>
                  <td>{p.age}</td>
                  <td>{say(GENDER_LABEL[p.gender] ?? p.gender)}</td>
                  {b.mode === "train" && <td className="text-muted">{bookedAs(p.allocation, !!b.movedFrom) ?? "—"}</td>}
                  <td className={clsx(p.allocation?.status === "WL" && "text-amber-700", p.allocation?.status === "RAC" && "text-amber-700", "font-medium")}>{b.mode === "train" ? `${p.allocation?.label ?? "—"}${b.isDemo ? tr(" (simulated)") : ""}` : p.seatId}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {confirmed && <p className="mt-3 text-xs text-muted">{say(idProofLine(b))}</p>}
          {b.mode === "train" && b.passengers.some((p) => p.allocation?.status === "RAC" || p.allocation?.status === "WL") && (
            <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {b.chartPrepared || b.status !== "CONFIRMED"
                ? tr("The chart has been prepared. RAC passengers travel sharing a berth.")
                : tr("RAC and waitlisted passengers move up automatically when others cancel, and we notify you at every step. The chart is prepared 4 hours before departure: RAC passengers travel sharing a berth, and a ticket that is still fully waitlisted is cancelled and refunded, minus ₹60 per passenger.")}
            </p>
          )}
        </div>
        {b.mode === "train" && confirmed && upcoming && (
          <CoachStrip className="relative px-5 pt-5" trainId={j.trainId} station={j.boardAt?.code ?? j.from} mine={b.passengers.flatMap((p) => (p.allocation?.status !== "CAN" && p.allocation?.coach ? [p.allocation.coach] : []))} />
        )}
        <div className="relative grid gap-6 p-5 sm:grid-cols-2">
          <div className="space-y-6">
            <FareSummary fare={b.fare} title={tr("Fare")} />
            {b.insurance && insuredNames(b).length > 0 && <InsuranceDetails insurance={b.insurance} names={insuredNames(b)} />}
          </div>
          <div className="text-sm">
            <h2 className="font-semibold">{tr("Details")}</h2>
            <dl className="mt-3 space-y-2">
              <div className="flex justify-between gap-3"><dt className="text-muted">{tr("Booked on")}</dt><dd>{b.createdAt ? formatDateTimeIST(b.createdAt.toMillis()) : "—"}</dd></div>
              <div className="flex justify-between gap-3"><dt className="text-muted">{tr("Contact")}</dt><dd className="truncate">{b.contact.email} · {b.contact.phone}</dd></div>
              {b.payment && <div className="flex justify-between gap-3"><dt className="text-muted">{tr("Payment ref")}</dt><dd className="truncate font-mono text-xs">{b.payment.paymentId}</dd></div>}
              {b.providerRef && <div className="flex justify-between gap-3"><dt className="text-muted">{tr("Provider ref")}</dt><dd className="font-mono text-xs">{b.providerRef}</dd></div>}
            </dl>
            <p className="mt-4 text-xs text-muted">{tr("Cancellation charges depend on the time left before departure; convenience fee and GST are non-refundable. See the {0}. Support: {1}.", <Link to="/policies/cancellation" className="text-royal-700">{tr("cancellation policy")}</Link>, settings?.support.email ?? tr("via Help & Support"))}</p>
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
  useLang();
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
    if (reason.trim().length < 3) return setError(tr("Please tell us briefly why you are cancelling."));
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
      title={done ? (done.whole ? tr("Booking cancelled") : tr("Passengers cancelled")) : tr("Cancel booking {0}?", booking.reference)}
      footer={done ? <Button onClick={onClose}>{tr("Close")}</Button> : <><Button variant="outline" onClick={onClose}>{tr("Keep booking")}</Button><Button variant="danger" onClick={confirm} loading={busy} disabled={!quote?.allowed} icon={<Undo2 className="size-4" />}>{whole ? tr("Confirm cancellation") : tr("Cancel {0} passenger{1}", selected.length || "", selected.length === 1 ? "" : "s")}</Button></>}
    >
      {done ? (
        <div className="text-center">
          <CheckCircle2 className="mx-auto size-10 text-green-600" />
          <p className="mt-2 text-sm">{done.whole ? tr("Your booking has been cancelled") : tr("The selected passengers have been cancelled (the others are still booked)")}{done.refundPaise > 0 ? <>{tr("and a refund of {0} is {1}. You'll be notified when it has been sent.", <b>{formatINR(done.refundPaise)}</b>, <b>{tr("pending")}</b>)}</> : tr(". No refund is applicable.")}</p>
          {booking.isDemo && <p className="mt-2 text-xs text-muted">{tr("Demo booking: the refund workflow is simulated and no real money is involved.")}</p>}
        </div>
      ) : (
        <div className="space-y-4 text-sm">
          {choose && <CancelPassengers booking={booking} selected={selected} onChange={setSelected} disabled={busy} />}
          {!selected.length ? <p className="text-muted">{tr("Select at least one passenger to cancel.")}</p> : !quote ? (
            error ? <Alert kind="error">{error}</Alert> : <Spinner label={tr("Calculating refund")} />
          ) : !quote.allowed ? (
            <Alert kind="warning">{quote.reason}</Alert>
          ) : (
            <>
          <p>{quote.refundPercent === 100 && booking.freeCancel ? tr("Surya moved this ticket to another train, so you get back everything you paid if you cancel before it leaves.") : tr("Departure is in about {0}, so {1} of the fare is refundable under the cancellation policy.", <b>{tr("{0} hours", Math.floor(quote.hoursBeforeDeparture ?? 0))}</b>, <b>{quote.refundPercent}%</b>)}</p>
          <dl className="space-y-1.5 rounded-lg bg-canvas p-3">
            <div className="flex justify-between"><dt>{whole ? tr("Total paid") : tr("Paid for these passengers")}</dt><dd><Money paise={quote.totalPaidPaise ?? booking.fare.totalPaise} /></dd></div>
            <div className="flex justify-between text-muted"><dt>{tr("Cancellation charges")}</dt><dd>− <Money paise={quote.cancellationChargePaise ?? 0} /></dd></div>
            {!!quote.nonRefundablePaise && <div className="flex justify-between gap-3 text-muted"><dt>{!whole ? tr("Non-refundable insurance") : booking.insurance ? tr("Non-refundable fee, GST and insurance") : tr("Non-refundable fee & GST")}</dt><dd className="whitespace-nowrap">− <Money paise={quote.nonRefundablePaise ?? 0} /></dd></div>}
            <div className="flex justify-between border-t border-line pt-1.5 font-semibold"><dt>{tr("Estimated refund")}</dt><dd><Money paise={quote.refundPaise} /></dd></div>
          </dl>
          <div>
            <label htmlFor="cancel-reason" className="label">{tr("Reason for cancellation")}</label>
            <textarea id="cancel-reason" className="input min-h-20" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </div>
          <p className="text-xs text-muted">{tr("This cannot be undone. Cancelled seats are released to other travellers immediately.")}</p>
          {error && <Alert kind="error">{error}</Alert>}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
