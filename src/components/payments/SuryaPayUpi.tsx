import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { AlertTriangle, CheckCircle2, Copy, ExternalLink, Smartphone } from "lucide-react";
import { Button, Money } from "@/components/common/ui";

interface SuryaPayUpiProps {
  amountPaise: number;
  reference: string;
  configured: boolean;
  upiId: string | null;
  payeeName: string;
  upiUri: string;
  submittedUtr?: string | null;
  onSubmitUtr: (utr: string) => Promise<void>;
}

export function SuryaPayUpi({
  amountPaise,
  reference,
  configured,
  upiId,
  payeeName,
  upiUri,
  submittedUtr,
  onSubmitUtr,
}: SuryaPayUpiProps) {
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [utr, setUtr] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!upiUri) return;
    let active = true;
    QRCode.toDataURL(upiUri, { width: 220, margin: 2, color: { dark: "#0f2744", light: "#ffffff" } })
      .then((url) => active && setQrUrl(url))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [upiUri]);

  const handleCopy = async () => {
    if (!upiId) return;
    await navigator.clipboard.writeText(upiId).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = utr.replace(/\D/g, "");
    if (!/^\d{12}$/.test(cleaned)) {
      setErr("Please enter the exact 12-digit UTR / UPI Transaction Reference from your payment app.");
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      await onSubmitUtr(cleaned);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : "Could not submit UTR.");
    } finally {
      setBusy(false);
    }
  };

  if (submittedUtr) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center">
        <CheckCircle2 className="mx-auto size-10 text-emerald-600" />
        <h2 className="mt-3 text-lg font-bold text-emerald-950">Payment reference submitted</h2>
        <p className="mt-1 text-sm text-emerald-900">
          UTR: <strong className="font-mono">{submittedUtr}</strong> · Amount: <strong><Money paise={amountPaise} /></strong>
        </p>
        <p className="mt-2 text-xs text-emerald-800">
          Our team is verifying your transfer. This page will automatically redirect to your confirmed ticket as soon as it is approved.
        </p>
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <div className="flex items-center justify-between bg-navy-900 px-4 py-3 text-white">
        <div>
          <p className="text-sm font-semibold">Surya Pay — Direct UPI</p>
          <p className="text-xs text-white/70">Booking {reference}</p>
        </div>
        <p className="text-lg font-bold"><Money paise={amountPaise} /></p>
      </div>

      {!configured ? (
        <div className="flex items-start gap-3 p-5 text-sm text-amber-900 bg-amber-50">
          <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
          <div>
            <p className="font-semibold">Merchant UPI ID not configured yet</p>
            <p className="mt-1 text-xs">
              Set <code className="rounded bg-amber-100 px-1 py-0.5">MERCHANT_UPI_ID</code> (and optional{" "}
              <code className="rounded bg-amber-100 px-1 py-0.5">MERCHANT_UPI_NAME</code>) in Render environment variables to display your real scannable UPI QR code.
            </p>
          </div>
        </div>
      ) : (
        <div className="grid gap-6 p-5 sm:grid-cols-[220px_1fr] sm:items-start">
          <div className="flex flex-col items-center">
            {qrUrl ? (
              <img src={qrUrl} alt="Scan to pay via UPI" className="size-[220px] rounded-xl border border-line bg-white p-2 shadow-sm" />
            ) : (
              <div className="grid size-[220px] place-items-center rounded-xl border border-line bg-canvas text-xs text-muted">
                Generating QR…
              </div>
            )}
            <p className="mt-2 text-center text-xs font-medium text-navy-900">{payeeName}</p>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="mt-1 inline-flex items-center gap-1 rounded-full bg-canvas px-2.5 py-1 text-xs font-mono text-muted hover:text-navy-900"
            >
              {upiId} <Copy className="size-3" /> {copied && <span className="text-emerald-700">Copied</span>}
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <p className="flex items-center gap-1.5 text-sm font-semibold text-navy-900">
                <Smartphone className="size-4 text-emerald-600" /> Step 1: Pay <Money paise={amountPaise} /> via any UPI app
              </p>
              <p className="mt-1 text-xs text-muted">
                Scan the QR code with GPay, PhonePe, Paytm, or BHIM — or tap below on mobile.
              </p>
              <a
                href={upiUri}
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-navy-900 bg-navy-50 px-3.5 py-2 text-xs font-semibold text-navy-900 hover:bg-navy-100"
              >
                Open in UPI App <ExternalLink className="size-3.5" />
              </a>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="border-t border-line pt-4">
              <p className="text-sm font-semibold text-navy-900">Step 2: Enter 12-digit UTR / Ref No.</p>
              <p className="mt-0.5 text-xs text-muted">
                Find the 12-digit UPI transaction reference in your payment receipt after transferring.
              </p>
              <input
                value={utr}
                onChange={(e) => setUtr(e.target.value.replace(/\D/g, "").slice(0, 12))}
                inputMode="numeric"
                maxLength={12}
                placeholder="e.g. 435412345678"
                className="mt-2 w-full rounded-lg border border-line px-3 py-2.5 font-mono text-sm tracking-wider outline-none focus:border-navy-900"
              />
              {err && <p className="mt-1.5 text-xs text-red-600">{err}</p>}
              <Button type="submit" size="lg" block className="mt-3" loading={busy} icon={<CheckCircle2 className="size-4" />}>
                Submit Payment Reference
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

