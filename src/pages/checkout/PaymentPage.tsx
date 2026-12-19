import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { CheckCircle2, Clock, CreditCard, FlaskConical, Lock, RotateCcw, XCircle } from "lucide-react";
import { Alert, Button, DemoBadge, EmptyState, Money, Spinner } from "@/components/common/ui";
import { FareSummary } from "@/components/booking/FareSummary";
import { useCountdown, formatCountdown } from "@/hooks/useCountdown";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { errorMessage, paymentApi } from "@/services/api";
import { watchBooking, type Booking } from "@/services/bookings";
import { loadRazorpay } from "@/utils/razorpay";
import { bookingTitle } from "@/utils/bookingText";

type Order =
  | { mode: "demo"; bookingId: string; reference: string; amountPaise: number; expiresAt: number; isDemo: true }
  | { mode: "razorpay"; bookingId: string; reference: string; amountPaise: number; orderId: string; keyId: string; expiresAt: number; prefill: { email: string; contact: string } }
  | { mode: "already-paid"; bookingId: string };

export function PaymentPage() {
  const { bookingId = "" } = useParams();
  const navigate = useNavigate();
  useDocumentTitle("Payment");
  const [booking, setBooking] = useState<Booking | null | undefined>(undefined);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [order, setOrder] = useState<Order | null>(null);
  const [busy, setBusy] = useState<null | "success" | "failure" | "razorpay">(null);
  const [error, setError] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const left = useCountdown(booking?.expiresAt);

  useEffect(() => watchBooking(bookingId, (b, err) => { setBooking(b); setLoadErr(err ?? null); }), [bookingId]);

  useEffect(() => {
    if (booking?.status === "CONFIRMED") navigate(`/booking/confirmation/${bookingId}`, { replace: true });
  }, [booking?.status, bookingId, navigate]);

  useEffect(() => {
    if (!booking || booking.status !== "PENDING_PAYMENT" || order) return;
    paymentApi<Order>("createPaymentOrder", { bookingId }).then(setOrder).catch((e) => setError(errorMessage(e)));
  }, [booking, bookingId, order]);

  const demoPay = async (outcome: "success" | "failure") => {
    setBusy(outcome);
    setError(null);
    try {
      const r = await paymentApi<{ status: string; paymentStatus?: string }>("completeDemoPayment", { bookingId, outcome });
      if (outcome === "failure" || r.paymentStatus === "FAILED") setFailed(true);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const razorpayPay = async () => {
    if (!order || order.mode !== "razorpay") return;
    setBusy("razorpay");
    setError(null);
    try {
      await loadRazorpay();
      const rzp = new window.Razorpay!({
        key: order.keyId,
        amount: order.amountPaise,
        currency: "INR",
        name: "Surya Travels",
        description: `Booking ${order.reference}`,
        order_id: order.orderId,
        prefill: order.prefill,
        theme: { color: "#142B4A" },
        handler: async (resp: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) => {
          try {
            // The booking is confirmed only after the server verifies the signature with Razorpay.
            await paymentApi("verifyPayment", { bookingId, razorpayOrderId: resp.razorpay_order_id, razorpayPaymentId: resp.razorpay_payment_id, razorpaySignature: resp.razorpay_signature });
          } catch (e) {
            setError(errorMessage(e));
            setFailed(true);
          } finally {
            setBusy(null);
          }
        },
        modal: { ondismiss: () => setBusy(null) },
      });
      rzp.on("payment.failed", () => {
        setFailed(true);
        setBusy(null);
      });
      rzp.open();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(null);
    }
  };

  if (booking === undefined) return <Spinner label="Loading booking" className="py-24" />;
  if (!booking) return <div className="container-page py-10"><EmptyState title="Booking not found">{loadErr}</EmptyState></div>;

  const expired = booking.status === "EXPIRED" || (booking.status === "PENDING_PAYMENT" && left === 0);
  if (booking.status !== "PENDING_PAYMENT" || expired) {
    return (
      <div className="container-page max-w-2xl py-10">
        <EmptyState
          icon={<XCircle className="size-6" />}
          title={expired ? "Payment window expired" : booking.status === "FAILED" ? "Booking could not be completed" : `Booking ${booking.status.toLowerCase().replace("_", " ")}`}
          action={<div className="flex gap-2"><Link to={booking.mode === "train" ? "/trains" : "/buses"}><Button>Start a new booking</Button></Link><Link to={`/booking/confirmation/${booking.id}`}><Button variant="outline">View booking</Button></Link></div>}
        >
          {expired ? "The time to complete payment has passed and any held seats were released. No money was taken for this booking." : booking.failureReason ?? ""}
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="container-page max-w-4xl py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Complete your payment</h1>
          <p className="text-sm text-muted">Booking reference <b className="text-ink">{booking.reference}</b> · {bookingTitle(booking)}</p>
        </div>
        <div className="rounded-lg bg-sun-50 px-3 py-2 text-sm font-semibold text-amber-900" role="timer" aria-live="polite"><Clock className="mr-1 inline size-4" />Pay within {formatCountdown(left)}</div>
      </div>

      <div className="grid gap-6 md:grid-cols-[1fr_20rem]">
        <section className="card p-5">
          {failed && (
            <Alert kind="error" className="mb-4" title="Payment failed">
              Your payment did not go through and your booking is still reserved until the timer runs out. {booking.paymentMode === "razorpay" ? "If money was debited, it will be refunded automatically by your bank or reviewed by our team." : ""} You can retry below.
            </Alert>
          )}
          {error && <Alert kind="error" className="mb-4">{error}</Alert>}
          {!order ? (
            <Spinner label="Preparing payment" />
          ) : order.mode === "demo" ? (
            <div>
              <div className="flex items-center gap-2"><FlaskConical className="size-5 text-sun-600" /><h2 className="font-semibold">Test payment</h2><DemoBadge label="Nothing is charged" /></div>
              <p className="mt-2 text-sm text-muted">
                Online payments are in test mode until Surya Travels switches on live payments. Confirm the booking with a test payment below — nothing is charged and the ticket is marked TEST PAYMENT.
              </p>
              <div className="mt-5 grid gap-3 sm:grid-cols-2">
                <Button size="lg" variant="primary" onClick={() => demoPay("success")} loading={busy === "success"} disabled={!!busy} icon={<CheckCircle2 className="size-4" />}>
                  Confirm with test payment
                </Button>
                <Button size="lg" variant="outline" onClick={() => demoPay("failure")} loading={busy === "failure"} disabled={!!busy} icon={<RotateCcw className="size-4" />}>
                  Test a failed payment
                </Button>
              </div>
            </div>
          ) : order.mode === "razorpay" ? (
            <div>
              <div className="flex items-center gap-2"><CreditCard className="size-5 text-royal-600" /><h2 className="font-semibold">Pay securely with Razorpay</h2></div>
              <p className="mt-2 text-sm text-muted">UPI, cards, net banking and wallets (as enabled on our merchant account). Your booking is confirmed only after we verify the payment with Razorpay.</p>
              <Button size="lg" className="mt-5" block onClick={razorpayPay} loading={busy === "razorpay"} icon={<Lock className="size-4" />}>
                {failed ? "Retry payment" : "Pay"} <Money paise={order.amountPaise} />
              </Button>
            </div>
          ) : (
            <Spinner label="Finalising" />
          )}
          <p className="mt-6 flex items-center gap-1.5 text-xs text-muted"><Lock className="size-3.5" /> Amounts are calculated and verified on Surya Travels servers. We never see or store your card or UPI details.</p>
        </section>
        <aside className="card h-fit p-5"><FareSummary fare={booking.fare} /></aside>
      </div>
    </div>
  );
}
