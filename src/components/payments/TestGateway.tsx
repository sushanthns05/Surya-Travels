import { useState } from "react";
import { Building2, CheckCircle2, CreditCard, FlaskConical, Loader2, Smartphone, XCircle } from "lucide-react";
import clsx from "clsx";
import { Button, Money } from "@/components/common/ui";

type Method = "upi" | "card" | "netbanking";

const METHODS: { id: Method; label: string; icon: typeof Smartphone; hint: string }[] = [
  { id: "upi", label: "UPI", icon: Smartphone, hint: "Pay with any UPI app" },
  { id: "card", label: "Card", icon: CreditCard, hint: "Debit or credit card" },
  { id: "netbanking", label: "Net banking", icon: Building2, hint: "All major Indian banks" },
];

/**
 * Surya Test Gateway: a checkout screen for test mode. It shows the payment methods customers will see once live
 * payments are on, but it collects no card, UPI or bank details and charges nothing. The server confirms the booking
 * through the same verified path as a real payment (completeDemoPayment → finalizeBooking).
 */
export function TestGateway({ amountPaise, reference, onPay }: { amountPaise: number; reference: string; onPay: (outcome: "success" | "failure") => Promise<void> }) {
  const [method, setMethod] = useState<Method>("upi");
  const [phase, setPhase] = useState<"choose" | "processing">("choose");

  const pay = async (outcome: "success" | "failure") => {
    setPhase("processing");
    await new Promise((r) => setTimeout(r, 1200));
    try {
      await onPay(outcome);
    } finally {
      setPhase("choose");
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div className="flex items-center justify-between bg-navy-900 px-4 py-3 text-white">
        <div>
          <p className="text-sm font-semibold">Surya Pay</p>
          <p className="text-xs text-white/70">Booking {reference}</p>
        </div>
        <p className="text-lg font-bold"><Money paise={amountPaise} /></p>
      </div>
      <div className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-800">
        <FlaskConical className="size-4 shrink-0" /> TEST MODE: nothing is charged and no payment details are collected. Your ticket will be marked TEST PAYMENT.
      </div>

      {phase === "processing" ? (
        <div className="grid place-items-center gap-2 px-4 py-12 text-center" role="status">
          <Loader2 className="size-8 animate-spin text-royal-600" />
          <p className="font-semibold">Processing test payment…</p>
          <p className="text-xs text-muted">Please don't close this page.</p>
        </div>
      ) : (
        <div className="grid sm:grid-cols-[200px_1fr]">
          <div role="tablist" aria-label="Payment method" className="flex border-b border-line sm:flex-col sm:border-b-0 sm:border-r">
            {METHODS.map((m) => (
              <button
                key={m.id}
                role="tab"
                aria-selected={method === m.id}
                onClick={() => setMethod(m.id)}
                className={clsx("flex flex-1 items-center gap-2 px-4 py-3 text-left text-sm sm:flex-none", method === m.id ? "bg-royal-50 font-semibold text-royal-700" : "text-ink hover:bg-canvas")}
              >
                <m.icon className="size-4" />
                <span>{m.label}<span className="hidden text-xs font-normal text-muted sm:block">{m.hint}</span></span>
              </button>
            ))}
          </div>
          <div className="p-4">
            <p className="text-sm text-muted">
              {method === "upi" && "In live mode you'll approve this payment in your UPI app."}
              {method === "card" && "In live mode you'll enter your card details on the secure payment page and confirm with OTP."}
              {method === "netbanking" && "In live mode you'll be sent to your bank's site to approve the payment."}
              {" "}In test mode, choose an outcome below.
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Button size="lg" onClick={() => pay("success")} icon={<CheckCircle2 className="size-4" />}>Pay <Money paise={amountPaise} /> (test)</Button>
              <Button size="lg" variant="outline" onClick={() => pay("failure")} icon={<XCircle className="size-4" />}>Simulate a failed payment</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
