import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Clock, Lock, XCircle } from "lucide-react";
import { Alert, Button, EmptyState, Spinner } from "@/components/common/ui";
import { FareSummary } from "@/components/booking/FareSummary";
import { useCountdown, formatCountdown } from "@/hooks/useCountdown";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { errorMessage, paymentApi } from "@/services/api";
import { watchBooking, type Booking } from "@/services/bookings";
import { bookingTitle } from "@/utils/bookingText";
import { SuryaPayUpi } from "@/components/payments/SuryaPayUpi";
import { tr, useLang } from "@/i18n";

type Order =
  | {
      mode: "upi";
      bookingId: string;
      reference: string;
      amountPaise: number;
      expiresAt: number;
      configured: boolean;
      upiId: string | null;
      payeeName: string;
      upiUri: string;
    }
  | { mode: "already-paid"; bookingId: string };

export function PaymentPage() {
  useLang();
  const { bookingId = "" } = useParams();
  const navigate = useNavigate();
  useDocumentTitle(tr("Payment"));
  const [booking, setBooking] = useState<Booking | null | undefined>(undefined);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submittedUtr, setSubmittedUtr] = useState<string | null>(null);
  const left = useCountdown(booking?.expiresAt);

  useEffect(() => watchBooking(bookingId, (b, err) => { setBooking(b); setLoadErr(err ?? null); }), [bookingId]);

  useEffect(() => {
    if (booking?.status === "CONFIRMED") navigate(`/booking/confirmation/${bookingId}`, { replace: true });
    const maybeUtr = (booking as (Booking & { upiUtr?: string }) | null)?.upiUtr;
    if (maybeUtr && booking?.paymentStatus === "AWAITING_VERIFICATION") setSubmittedUtr(maybeUtr);
  }, [booking, bookingId, navigate]);

  useEffect(() => {
    if (!booking || booking.status !== "PENDING_PAYMENT" || order) return;
    paymentApi<Order>("createPaymentOrder", { bookingId }).then(setOrder).catch((e) => setError(errorMessage(e)));
  }, [booking, bookingId, order]);

  const handleSubmitUtr = async (utr: string) => {
    setError(null);
    const res = await paymentApi<{ ok: boolean; utr: string }>("submitUpiPayment", { bookingId, utr });
    setSubmittedUtr(res.utr);
  };

  if (booking === undefined) return <Spinner label={tr("Loading booking")} className="py-24" />;
  if (!booking) return <div className="container-page py-10"><EmptyState title={tr("Booking not found")}>{loadErr}</EmptyState></div>;

  const expired = booking.status === "EXPIRED" || (booking.status === "PENDING_PAYMENT" && left === 0 && !submittedUtr);
  if (booking.status !== "PENDING_PAYMENT" || expired) {
    return (
      <div className="container-page max-w-2xl py-10">
        <EmptyState
          icon={<XCircle className="size-6" />}
          title={expired ? tr("Payment window expired") : booking.status === "FAILED" ? tr("Booking could not be completed") : tr("Booking {0}", booking.status.toLowerCase().replace("_", " "))}
          action={<div className="flex gap-2"><Link to={booking.mode === "train" ? "/trains" : "/buses"}><Button>{tr("Start a new booking")}</Button></Link><Link to={`/booking/confirmation/${booking.id}`}><Button variant="outline">{tr("View booking")}</Button></Link></div>}
        >
          {expired ? tr("The time to complete payment has passed and any held seats were released. No money was taken for this booking.") : booking.failureReason ?? ""}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="container-page max-w-4xl py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{tr("Complete your payment")}</h1>
          <p className="text-sm text-muted">{tr("Booking reference {0} · {1}", <b className="text-ink">{booking.reference}</b>, bookingTitle(booking))}</p>
        </div>
        {!submittedUtr && (
          <div className="rounded-lg bg-sun-50 px-3 py-2 text-sm font-semibold text-amber-900" role="timer" aria-live="polite">
            <Clock className="mr-1 inline size-4" />{tr("Pay within {0}", formatCountdown(left))}
          </div>
        )}
      </div>

      <div className="grid gap-6 md:grid-cols-[1fr_20rem]">
        <section className="card p-5">
          {error && <Alert kind="error" className="mb-4">{error}</Alert>}
          {!order ? (
            <Spinner label={tr("Preparing payment")} />
          ) : order.mode === "upi" ? (
            <SuryaPayUpi
              amountPaise={order.amountPaise}
              reference={order.reference}
              configured={order.configured}
              upiId={order.upiId}
              payeeName={order.payeeName}
              upiUri={order.upiUri}
              submittedUtr={submittedUtr}
              onSubmitUtr={handleSubmitUtr}
            />
          ) : (
            <Spinner label={tr("Finalising")} />
          )}
          <p className="mt-6 flex items-center gap-1.5 text-xs text-muted">
            <Lock className="size-3.5" />{" "}{tr("Pay directly to Surya Travels via UPI. Amounts are calculated on our servers and we never ask for your card number or UPI PIN.")}
          </p>
        </section>
        <aside className="card h-fit p-5"><FareSummary fare={booking.fare} /></aside>
      </div>
    </div>
  );
}
